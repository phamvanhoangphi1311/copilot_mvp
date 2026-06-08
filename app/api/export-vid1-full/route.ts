import { createReadStream, existsSync } from "fs";
import { readFile, readdir, stat } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import path from "path";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const ROOT = process.cwd();
const DATASET_FOLDER = "export_vid1_full";
const DATASET_ROOT = path.join(ROOT, DATASET_FOLDER);

const DEFAULT_FPS = 10;
const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;
const DEFAULT_PROXY_VIDEO_FILE = "export_vid1_full_fps10_proxy.mp4";

function datasetPath(...segments: string[]) {
  return path.join(DATASET_ROOT, ...segments);
}

function isInsideDataset(filePath: string) {
  const resolved = path.resolve(filePath);
  return resolved === DATASET_ROOT || resolved.startsWith(DATASET_ROOT + path.sep);
}

function frameNumberFromName(file: string) {
  const match = file.match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

async function readManifestFile() {
  try {
    const raw = await readFile(datasetPath("manifest.json"), "utf8");
    return JSON.parse(raw) as {
      fps?: number;
      width?: number;
      height?: number;
      proxyVideoFile?: string;
    };
  } catch {
    return {};
  }
}

async function buildManifest() {
  const manifestFile = await readManifestFile();
  const fps = Number(manifestFile.fps || DEFAULT_FPS);
  const width = Number(manifestFile.width || DEFAULT_WIDTH);
  const height = Number(manifestFile.height || DEFAULT_HEIGHT);
  const proxyVideoFile = String(manifestFile.proxyVideoFile || DEFAULT_PROXY_VIDEO_FILE);

  const framesDir = datasetPath("frames");
  const files = await readdir(framesDir);

  const frames = files
    .filter((file) => /^frame_\d+\.(png|jpg|jpeg)$/i.test(file))
    .sort((a, b) => frameNumberFromName(a) - frameNumberFromName(b))
    .map((file, sequenceIndex) => {
      const frameNumber = frameNumberFromName(file);
      const padded = String(frameNumber).padStart(6, "0");

      return {
        sequenceIndex,
        timeSeconds: sequenceIndex / fps,
        frameNumber,
        frameFile: file,
        semanticFile: `pred_${padded}.png`,
        jsonFile: `ann_${padded}.json`,
      };
    });

  return {
    dataset: DATASET_FOLDER,
    fps,
    width,
    height,
    frameCount: frames.length,
    durationSeconds: frames.length / fps,
    firstFrameNumber: frames[0]?.frameNumber ?? null,
    lastFrameNumber: frames.at(-1)?.frameNumber ?? null,
    proxyVideoFile,
    hasProxyVideo: existsSync(datasetPath(proxyVideoFile)),
    frames,
  };
}

function streamFile(filePath: string, signal: AbortSignal, options?: { start?: number; end?: number }) {
  const nodeStream = createReadStream(filePath, options);

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {}
      };

      const fail = (error: unknown) => {
        if (closed) return;
        closed = true;
        try {
          controller.error(error);
        } catch {}
      };

      nodeStream.on("data", (chunk: Buffer | string) => {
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
    return NextResponse.json({ error: `Video not found: ${filePath}` }, { status: 404 });
  }

  const range = req.headers.get("range");
  const baseHeaders = {
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600",
  };

  if (!range) {
    return new NextResponse(streamFile(filePath, req.signal), {
      headers: { ...baseHeaders, "Content-Length": String(fileStat.size) },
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

  return new NextResponse(streamFile(filePath, req.signal, { start, end }), {
    status: 206,
    headers: {
      ...baseHeaders,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${fileStat.size}`,
    },
  });
}

async function sendJson(filePath: string, fallback: unknown) {
  if (!isInsideDataset(filePath)) {
    return NextResponse.json({ error: "Path traversal detected" }, { status: 403 });
  }

  try {
    const data = await readFile(filePath, "utf8");
    return NextResponse.json(JSON.parse(data), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(fallback, { headers: { "Cache-Control": "no-store" } });
  }
}

export async function GET(req: NextRequest) {
  const type = req.nextUrl.searchParams.get("type") ?? "manifest";
  const file = req.nextUrl.searchParams.get("file");

  if (type === "exists") {
    const manifestFile = await readManifestFile();
    const proxyVideoFile = String(manifestFile.proxyVideoFile || DEFAULT_PROXY_VIDEO_FILE);

    return NextResponse.json({
      root: ROOT,
      datasetRoot: DATASET_ROOT,
      datasetExists: existsSync(DATASET_ROOT),
      framesExists: existsSync(datasetPath("frames")),
      proxyExists: existsSync(datasetPath(proxyVideoFile)),
      manifestExists: existsSync(datasetPath("manifest.json")),
      pointsExists: existsSync(datasetPath("points.json")),
      labelPositionsExists: existsSync(datasetPath("label_positions.json")),
    });
  }

  if (type === "manifest") {
    try {
      return NextResponse.json(await buildManifest(), { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return NextResponse.json(
        {
          error: "Cannot build export_vid1_full manifest",
          datasetRoot: DATASET_ROOT,
          detail: error instanceof Error ? error.message : String(error),
        },
        { status: 404 },
      );
    }
  }

  if (type === "points") {
    return sendJson(datasetPath("points.json"), []);
  }

  if (type === "label-positions") {
    return sendJson(datasetPath("label_positions.json"), {});
  }

  if (type === "proxy") {
    const manifestFile = await readManifestFile();
    const proxyVideoFile = file || String(manifestFile.proxyVideoFile || DEFAULT_PROXY_VIDEO_FILE);
    return sendVideo(req, datasetPath(proxyVideoFile));
  }

  return NextResponse.json({ error: "Unsupported export_vid1_full request", type }, { status: 400 });
}
