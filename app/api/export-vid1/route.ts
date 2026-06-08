import { createReadStream, existsSync } from "fs";
import { readFile, readdir, stat } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import path from "path";
import { getProjectRoot } from "@/lib/features";

const DATASET_ROOT = path.join(getProjectRoot(), "export_vid1");
const FPS = 10;

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".json": "application/json",
  ".mp4": "video/mp4",
};

function fsExists(filePath: string): boolean {
  return existsSync(filePath);
}

function datasetPath(...segments: string[]): string {
  return path.join(DATASET_ROOT, ...segments);
}

function isInsideDataset(filePath: string): boolean {
  const resolved = path.resolve(filePath);
  return resolved === DATASET_ROOT || resolved.startsWith(DATASET_ROOT + path.sep);
}

async function buildManifest() {
  const framesDir = datasetPath("frames");
  const files = await readdir(framesDir);
  const frames = files
    .filter((file) => /^frame_\d+\.png$/i.test(file))
    .sort()
    .map((file, sequenceIndex) => {
      const frameNumber = Number(file.match(/(\d+)/)?.[1] ?? sequenceIndex);
      const padded = String(frameNumber).padStart(6, "0");
      return {
        sequenceIndex,
        timeSeconds: sequenceIndex / FPS,
        frameNumber,
        frameFile: file,
        semanticFile: `pred_${padded}.png`,
        jsonFile: `ann_${padded}.json`,
      };
    });

  return {
    dataset: "export_vid1",
    fps: FPS,
    width: 1920,
    height: 1080,
    frameCount: frames.length,
    durationSeconds: frames.length / FPS,
    firstFrameNumber: frames[0]?.frameNumber ?? null,
    lastFrameNumber: frames.at(-1)?.frameNumber ?? null,
    proxyVideoFile: "export_vid1_fps10_proxy.mp4",
    compositeVideoFile: "export_vid1_fps10_overlay_composite.mp4",
    hasCompositeVideo: await stat(datasetPath("export_vid1_fps10_overlay_composite.mp4"))
      .then(() => true)
      .catch(() => false),
    frames,
  };
}

function createAbortSafeStream(
  filePath: string,
  signal: AbortSignal,
  options?: { start?: number; end?: number },
): ReadableStream<Uint8Array> {
  const nodeStream = createReadStream(filePath, options);

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // Browser may abort video range requests while closing.
        }
      };
      const fail = (error: unknown) => {
        if (closed) return;
        closed = true;
        try {
          controller.error(error);
        } catch {
          // Ignore controller state races after abort/cancel.
        }
      };

      nodeStream.on("data", (chunk: string | Buffer) => {
        if (closed) return;
        try {
          controller.enqueue(new Uint8Array(typeof chunk === "string" ? Buffer.from(chunk) : chunk));
        } catch {
          closed = true;
          nodeStream.destroy();
        }
      });
      nodeStream.once("end", close);
      nodeStream.once("close", close);
      nodeStream.once("error", fail);

      signal.addEventListener(
        "abort",
        () => {
          if (closed) return;
          closed = true;
          nodeStream.destroy();
        },
        { once: true },
      );
    },
    cancel() {
      nodeStream.destroy();
    },
  });
}

async function sendVideo(req: NextRequest, filePath: string) {
  if (!isInsideDataset(filePath)) {
    return NextResponse.json({ error: "Path traversal detected" }, { status: 403 });
  }

  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  const range = req.headers.get("range");
  const baseHeaders = {
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600",
  };

  if (!range) {
    return new NextResponse(createAbortSafeStream(filePath, req.signal), {
      headers: {
        ...baseHeaders,
        "Content-Length": fileStat.size.toString(),
      },
    });
  }

  const match = range.match(/bytes=(\d*)-(\d*)/);
  if (!match) {
    return new NextResponse(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${fileStat.size}` },
    });
  }

  const start = match[1] ? Number.parseInt(match[1], 10) : 0;
  const requestedEnd = match[2] ? Number.parseInt(match[2], 10) : fileStat.size - 1;
  const end = Math.min(requestedEnd, fileStat.size - 1);

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end) {
    return new NextResponse(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${fileStat.size}` },
    });
  }

  return new NextResponse(createAbortSafeStream(filePath, req.signal, { start, end }), {
    status: 206,
    headers: {
      ...baseHeaders,
      "Content-Length": (end - start + 1).toString(),
      "Content-Range": `bytes ${start}-${end}/${fileStat.size}`,
    },
  });
}

async function sendFile(filePath: string) {
  if (!isInsideDataset(filePath)) {
    return NextResponse.json({ error: "Path traversal detected" }, { status: 403 });
  }

  try {
    await stat(filePath);
  } catch {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  const data = await readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mimeType = MIME_TYPES[ext] ?? "application/octet-stream";

  if (ext === ".json") {
    try {
      return NextResponse.json(JSON.parse(data.toString("utf8")), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch {
      return NextResponse.json({}, { status: 200 });
    }
  }

  return new NextResponse(data, {
    headers: {
      "Content-Type": mimeType,
      "Cache-Control": "public, max-age=3600",
    },
  });
}

export async function GET(req: NextRequest) {
  const type = req.nextUrl.searchParams.get("type") ?? "manifest";
  const file = req.nextUrl.searchParams.get("file");

  if (type === "manifest") {
    try {
      return NextResponse.json(await buildManifest(), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch {
      return NextResponse.json({ error: "Cannot read export_vid1" }, { status: 404 });
    }
  }

  if (!file || file !== path.basename(file)) {
    if (type === "points") {
      const preferred = datasetPath("points.json");
      const preview = datasetPath("points_preview_30.json");
      return sendFile(fsExists(preferred) ? preferred : preview);
    }
    if (type === "label-positions") {
      const target = datasetPath("label_positions.json");
      if (fsExists(target)) return sendFile(target);
      return NextResponse.json({}, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "Invalid file" }, { status: 400 });
  }

  if (type === "frame" && /^frame_\d+\.png$/i.test(file)) {
    return sendFile(datasetPath("frames", file));
  }

  if (type === "proxy" && file === "export_vid1_fps10_proxy.mp4") {
    return sendVideo(req, datasetPath(file));
  }

  if (type === "proxy" && file === "export_vid1_fps10_overlay_composite.mp4") {
    return sendVideo(req, datasetPath(file));
  }

  if (type === "semantic" && /^pred_\d+\.png$/i.test(file)) {
    return sendFile(datasetPath("masks", "semantic", file));
  }

  if (type === "json" && /^ann_\d+\.json$/i.test(file)) {
    return sendFile(datasetPath("json", file));
  }

  return NextResponse.json({ error: "Unsupported export_vid1 request" }, { status: 400 });
}