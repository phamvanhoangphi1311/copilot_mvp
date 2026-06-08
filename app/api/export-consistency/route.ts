import { createReadStream } from "fs";
import { stat } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import path from "path";
import { getProjectRoot } from "@/lib/features";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const PROJECT_ROOT = getProjectRoot();
const VIDEO_FILE = "consistency_vid1_vid2p1_vid2p2_original_tsconcat.mp4";

function videoPath() {
  return path.join(PROJECT_ROOT, VIDEO_FILE);
}

function isInsideProject(filePath: string) {
  const resolved = path.resolve(filePath);
  return resolved === PROJECT_ROOT || resolved.startsWith(PROJECT_ROOT + path.sep);
}

function streamFile(
  filePath: string,
  signal: AbortSignal,
  options?: { start?: number; end?: number },
) {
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
          controller.enqueue(
            new Uint8Array(
              typeof chunk === "string" ? Buffer.from(chunk) : chunk,
            ),
          );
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

async function sendVideo(req: NextRequest) {
  const filePath = videoPath();
  if (!isInsideProject(filePath)) {
    return NextResponse.json({ error: "Path traversal detected" }, { status: 403 });
  }

  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    return NextResponse.json({ error: `Video not found: ${VIDEO_FILE}` }, { status: 404 });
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

export async function GET(req: NextRequest) {
  const type = req.nextUrl.searchParams.get("type") ?? "proxy";

  if (type === "manifest") {
    return NextResponse.json(
      {
        dataset: "consistency_vid1_vid2p1_vid2p2",
        width: 1920,
        height: 1080,
        proxyVideoFile: VIDEO_FILE,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (type === "proxy") {
    return sendVideo(req);
  }

  return NextResponse.json({ error: "Unsupported export-consistency request", type }, { status: 400 });
}
