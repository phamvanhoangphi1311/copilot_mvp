"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

interface ExportFrame {
  sequenceIndex: number;
  timeSeconds: number;
  frameNumber: number;
  frameFile: string;
  semanticFile: string;
  jsonFile: string;
}

interface ExportManifest {
  dataset: string;
  fps: number;
  width: number;
  height: number;
  frameCount: number;
  durationSeconds: number;
  firstFrameNumber: number | null;
  lastFrameNumber: number | null;
  proxyVideoFile: string;
  hasProxyVideo: boolean;
  frames: ExportFrame[];
}

interface ClassConfig {
  id: number;
  label: string;
  short: string;
  color: string;
  role: "target" | "danger" | "avoid" | "tool" | "context" | "caution";
}

const CLASS_NAMES = [
  "Background",
  "Phrenic nerve",
  "Pericardium",
  "Epicardial adipose tissue",
  "Epicardial fat on aortic",
  "Aortic root",
  "Auricles",
  "Pericardium boundary",
  "Needle holders",
  "Cardioplegia cannula",
  "Surgical pledget",
  "Electrocautery",
  "Chitwood aortic cross-clamp",
  "Left suction tube",
  "Snare tubing",
  "Right ventricle",
  "Long forceps",
  "Superior vena cava",
  "Right atrium",
  "Ascending aorta",
  "Interatrial groove",
  "Safe zone for left atriotomy",
  "Left atrium",
  "Suction cannula",
  "Surgical scissors",
  "Mitral annulus",
  "Left atrial retractor",
];

const CLASS_COLORS_BGR: Array<[number, number, number]> = [
  [0, 0, 0],
  [0, 0, 255],
  [0, 255, 0],
  [0, 128, 255],
  [44, 226, 214],
  [71, 232, 17],
  [255, 71, 206],
  [255, 158, 165],
  [255, 255, 170],
  [255, 158, 234],
  [143, 153, 0],
  [0, 139, 173],
  [255, 100, 96],
  [13, 56, 212],
  [105, 192, 255],
  [83, 91, 242],
  [96, 97, 102],
  [180, 105, 255],
  [0, 165, 255],
  [203, 192, 255],
  [147, 20, 255],
  [0, 255, 255],
  [255, 0, 127],
  [255, 191, 0],
  [50, 205, 50],
  [128, 0, 128],
  [255, 144, 30],
];

const VIDEO_WIDTH = 1920;
const VIDEO_HEIGHT = 1080;
const MIN_LABEL_PIXELS = 18;

const EDGE_TABLE: Record<number, Array<[[number, number], [number, number]]>> = {
  1: [[[0, 0.5], [0.5, 0]]],
  2: [[[0.5, 0], [1, 0.5]]],
  3: [[[0, 0.5], [1, 0.5]]],
  4: [[[1, 0.5], [0.5, 1]]],
  5: [[[0, 0.5], [0.5, 0]], [[1, 0.5], [0.5, 1]]],
  6: [[[0.5, 0], [0.5, 1]]],
  7: [[[0, 0.5], [0.5, 1]]],
  8: [[[0.5, 1], [0, 0.5]]],
  9: [[[0.5, 0], [0.5, 1]]],
  10: [[[0.5, 0], [1, 0.5]], [[0.5, 1], [0, 0.5]]],
  11: [[[1, 0.5], [0.5, 1]]],
  12: [[[1, 0.5], [0, 0.5]]],
  13: [[[0.5, 0], [1, 0.5]]],
  14: [[[0, 0.5], [0.5, 0]]],
};

function apiUrl(type: "manifest" | "frame" | "semantic" | "json" | "proxy", file?: string): string {
  const suffix = file ? `&file=${encodeURIComponent(file)}` : "";
  return `/api/export-vid2-p1?type=${type}${suffix}`;
}

function bgrToHex([b, g, r]: [number, number, number]): string {
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function classRole(id: number): ClassConfig["role"] {
  if ([5, 21, 22, 25].includes(id)) return "target";
  if ([1, 6, 15, 18].includes(id)) return "danger";
  if ([4, 7, 20].includes(id)) return "caution";
  if ([8, 9, 10, 11, 12, 13, 14, 16, 23, 24, 26].includes(id)) return "tool";
  return "context";
}

const CLASS_CONFIGS: ClassConfig[] = CLASS_NAMES.map((label, id) => ({
  id,
  label,
  short: label
    .replace(/[()]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase())
    .join("")
    .slice(0, 4) || label.slice(0, 2).toUpperCase(),
  color: bgrToHex(CLASS_COLORS_BGR[id] ?? [255, 255, 255]),
  role: classRole(id),
}));

const CLASS_BY_ID = new Map(CLASS_CONFIGS.map((item) => [item.id, item]));

function hexToRgb(hex: string) {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  };
}

function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00.0";
  const minutes = Math.floor(seconds / 60);
  const wholeSeconds = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds - Math.floor(seconds)) * 10);
  return `${minutes}:${String(wholeSeconds).padStart(2, "0")}.${tenths}`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load image ${src}`));
    image.src = src;
  });
}

function edgeKey(from: string, to: string): string {
  return from < to ? `${from}|${to}` : `${to}|${from}`;
}

function pointKey(x: number, y: number): string {
  return `${Math.round(x * 2)},${Math.round(y * 2)}`;
}

function pointFromKey(key: string): [number, number] {
  const [x, y] = key.split(",").map(Number);
  return [x / 2, y / 2];
}

function buildContourPaths(maskData: ImageData, width: number, height: number, classId: number) {
  const adjacency = new Map<string, string[]>();
  const allEdges: Array<[string, string]> = [];

  const addSegment = (fromX: number, fromY: number, toX: number, toY: number) => {
    const from = pointKey(fromX, fromY);
    const to = pointKey(toX, toY);
    if (from === to) return;
    allEdges.push([from, to]);
    adjacency.set(from, [...(adjacency.get(from) ?? []), to]);
    adjacency.set(to, [...(adjacency.get(to) ?? []), from]);
  };

  for (let y = 0; y < height - 1; y += 1) {
    for (let x = 0; x < width - 1; x += 1) {
      const tl = maskData.data[(y * width + x) * 4] === classId ? 1 : 0;
      const tr = maskData.data[(y * width + x + 1) * 4] === classId ? 1 : 0;
      const br = maskData.data[((y + 1) * width + x + 1) * 4] === classId ? 1 : 0;
      const bl = maskData.data[((y + 1) * width + x) * 4] === classId ? 1 : 0;
      const state = tl | (tr << 1) | (br << 2) | (bl << 3);
      const segments = EDGE_TABLE[state];
      if (!segments) continue;
      for (const [from, to] of segments) {
        addSegment(x + from[0], y + from[1], x + to[0], y + to[1]);
      }
    }
  }

  const visited = new Set<string>();
  const takeNext = (from: string, previous: string | null) => {
    const neighbors = adjacency.get(from) ?? [];
    return neighbors.find((candidate) => candidate !== previous && !visited.has(edgeKey(from, candidate))) ?? null;
  };

  const paths: Array<Array<[number, number]>> = [];
  for (const [start, end] of allEdges) {
    const firstEdge = edgeKey(start, end);
    if (visited.has(firstEdge)) continue;
    visited.add(firstEdge);
    const line = [pointFromKey(start), pointFromKey(end)];

    let previous = start;
    let current = end;
    while (true) {
      const next = takeNext(current, previous);
      if (!next) break;
      visited.add(edgeKey(current, next));
      line.push(pointFromKey(next));
      previous = current;
      current = next;
      if (current === start) break;
    }

    previous = end;
    current = start;
    while (true) {
      const next = takeNext(current, previous);
      if (!next) break;
      visited.add(edgeKey(current, next));
      line.unshift(pointFromKey(next));
      previous = current;
      current = next;
      if (current === end) break;
    }

    if (line.length > 3) paths.push(line);
  }

  return paths;
}

function drawContourPaths(ctx: CanvasRenderingContext2D, paths: Array<Array<[number, number]>>) {
  ctx.beginPath();
  for (const path of paths) {
    const [first, ...rest] = path;
    if (!first || rest.length < 2) continue;
    ctx.moveTo(first[0], first[1]);
    for (const point of rest) ctx.lineTo(point[0], point[1]);
  }
}

function zoneAppearance(config: ClassConfig, scale: number) {
  const strong = config.role === "danger" || config.role === "target" || config.role === "caution";
  return {
    dash: [6 * scale, 8 * scale] as [number, number],
    glowColor: hexToRgba(config.color, strong ? 0.94 : 0.72),
    coreColor: strong ? "rgba(255,255,255,0.92)" : hexToRgba(config.color, 0.78),
    glowWidth: (strong ? 4.8 : 3.4) * scale,
    coreWidth: (strong ? 1.9 : 1.35) * scale,
    shadowBlur: (strong ? 10 : 4) * scale,
  };
}

function drawMaskContour(
  ctx: CanvasRenderingContext2D,
  maskData: ImageData,
  width: number,
  height: number,
  classId: number,
  config: ClassConfig,
) {
  const scale = width / 1920;
  const appearance = zoneAppearance(config, scale);
  const paths = buildContourPaths(maskData, width, height, classId);
  if (!paths.length) return;

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash(appearance.dash);
  ctx.strokeStyle = appearance.glowColor;
  ctx.lineWidth = appearance.glowWidth;
  ctx.shadowColor = appearance.glowColor;
  ctx.shadowBlur = appearance.shadowBlur;
  drawContourPaths(ctx, paths);
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.strokeStyle = appearance.coreColor;
  ctx.lineWidth = appearance.coreWidth;
  drawContourPaths(ctx, paths);
  ctx.stroke();
  ctx.restore();
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawLabelBadge(
  ctx: CanvasRenderingContext2D,
  config: ClassConfig,
  x: number,
  y: number,
  canvasWidth: number,
  canvasHeight: number,
) {
  const label = config.role === "tool" || config.role === "context" ? config.short : config.label;
  const fontSize = 15;
  ctx.save();
  ctx.font = `800 ${fontSize}px Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const width = Math.max(38, ctx.measureText(label).width + 20);
  const height = fontSize + 12;
  const boxX = Math.max(10, Math.min(canvasWidth - width - 10, x - width / 2));
  const boxY = Math.max(10, Math.min(canvasHeight - height - 10, y - height / 2));

  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 8;
  roundedRectPath(ctx, boxX, boxY, width, height, 4);
  ctx.fillStyle = "rgba(0,0,0,0.76)";
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = hexToRgba(config.color, 0.95);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.96)";
  ctx.fillText(label, boxX + width / 2, boxY + height / 2 + 1);
  ctx.restore();
}

function classFillOpacity(config: ClassConfig, baseOpacity: number): number {
  if (config.role === "danger") return Math.min(0.62, baseOpacity + 0.08);
  if (config.role === "target") return Math.min(0.58, baseOpacity + 0.06);
  if (config.role === "tool") return Math.max(0.22, baseOpacity - 0.05);
  return baseOpacity;
}

export default function ExportVid2P1Player() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageCacheRef = useRef<Map<string, Promise<HTMLImageElement>>>(new Map());
  const lastSyncedFrameRef = useRef<number | null>(null);
  const [manifest, setManifest] = useState<ExportManifest | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [overlayOpacity, setOverlayOpacity] = useState(0.36);
  const [visibleClasses, setVisibleClasses] = useState<ClassConfig[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl("manifest"), { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("Cannot load export_vid2_p1 manifest");
        return response.json() as Promise<ExportManifest>;
      })
      .then((data) => {
        if (cancelled) return;
        setManifest(data);
        setFrameIndex(0);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load export_vid2_p1");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const currentFrame = manifest?.frames[frameIndex] ?? null;
  const currentTime = currentFrame ? frameIndex / (manifest?.fps ?? 21) : 0;
  const activeVideoSrc = manifest ? apiUrl("proxy", manifest.proxyVideoFile) : "";

  const renderOverlay = useCallback(async (targetFrameIndex: number) => {
    const canvas = overlayCanvasRef.current;
    const frame = manifest?.frames[targetFrameIndex] ?? null;
    if (!canvas || !manifest || !frame) return;

    const width = manifest.width || VIDEO_WIDTH;
    const height = manifest.height || VIDEO_HEIGHT;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    if (!showOverlay) {
      setVisibleClasses([]);
      return;
    }

    const maskSrc = apiUrl("semantic", frame.semanticFile);
    const maskPromise = imageCacheRef.current.get(maskSrc) ?? loadImage(maskSrc);
    imageCacheRef.current.set(maskSrc, maskPromise);
    const maskImage = await maskPromise;

    const maskCanvas = maskCanvasRef.current ?? document.createElement("canvas");
    maskCanvasRef.current = maskCanvas;
    if (maskCanvas.width !== width) maskCanvas.width = width;
    if (maskCanvas.height !== height) maskCanvas.height = height;
    const maskCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
    if (!maskCtx) return;
    maskCtx.clearRect(0, 0, width, height);
    maskCtx.imageSmoothingEnabled = false;
    maskCtx.drawImage(maskImage, 0, 0, width, height);

    const maskData = maskCtx.getImageData(0, 0, width, height);
    const overlayData = ctx.createImageData(width, height);
    const stats = new Map<number, { count: number; sumX: number; sumY: number }>();
    const visibleIds = new Set<number>();
    const stride = 10;

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const pixelIndex = (y * width + x) * 4;
        const classId = maskData.data[pixelIndex];
        const config = CLASS_BY_ID.get(classId);
        if (!config || classId === 0) continue;

        const rgb = hexToRgb(config.color);
        overlayData.data[pixelIndex] = rgb.r;
        overlayData.data[pixelIndex + 1] = rgb.g;
        overlayData.data[pixelIndex + 2] = rgb.b;
        overlayData.data[pixelIndex + 3] = Math.round(255 * classFillOpacity(config, overlayOpacity));
        visibleIds.add(classId);

        if (x % stride === 0 && y % stride === 0) {
          const item = stats.get(classId) ?? { count: 0, sumX: 0, sumY: 0 };
          item.count += 1;
          item.sumX += x;
          item.sumY += y;
          stats.set(classId, item);
        }
      }
    }

    ctx.putImageData(overlayData, 0, 0);
    ctx.globalCompositeOperation = "source-over";

    const visible: ClassConfig[] = [];
    for (const classId of visibleIds) {
      const config = CLASS_BY_ID.get(classId);
      if (!config) continue;
      visible.push(config);
      drawMaskContour(ctx, maskData, width, height, classId, config);
    }

    if (showLabels) {
      for (const [classId, item] of stats.entries()) {
        const config = CLASS_BY_ID.get(classId);
        if (!config || item.count < MIN_LABEL_PIXELS) continue;
        drawLabelBadge(ctx, config, item.sumX / item.count, item.sumY / item.count, width, height);
      }
    }

    setVisibleClasses(visible.sort((a, b) => a.id - b.id));
  }, [manifest, overlayOpacity, showLabels, showOverlay]);

  useEffect(() => {
    if (!manifest) return;
    void renderOverlay(frameIndex);
  }, [frameIndex, manifest, renderOverlay]);

  useEffect(() => {
    if (!manifest) return;
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let raf = 0;
    let videoFrameCallback = 0;
    const videoWithFrameCallback = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (
        callback: (_now: number, metadata: { mediaTime: number }) => void,
      ) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };

    const syncToTime = (mediaTime: number) => {
      const nextFrame = Math.min(
        Math.max(Math.round(mediaTime * manifest.fps), 0),
        manifest.frames.length - 1,
      );
      if (lastSyncedFrameRef.current === nextFrame) return;
      lastSyncedFrameRef.current = nextFrame;
      setFrameIndex((current) => (current === nextFrame ? current : nextFrame));
      void renderOverlay(nextFrame);
    };

    if (typeof videoWithFrameCallback.requestVideoFrameCallback === "function") {
      const schedule = () => {
        if (cancelled) return;
        videoFrameCallback = videoWithFrameCallback.requestVideoFrameCallback?.((_, metadata) => {
          syncToTime(metadata.mediaTime);
          schedule();
        }) ?? 0;
      };
      schedule();
      return () => {
        cancelled = true;
        videoWithFrameCallback.cancelVideoFrameCallback?.(videoFrameCallback);
      };
    }

    const tick = () => {
      if (cancelled) return;
      syncToTime(video.currentTime);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [manifest, renderOverlay]);

  const seekToFrame = useCallback((nextFrame: number) => {
    if (!manifest) return;
    const clampedFrame = Math.min(manifest.frames.length - 1, Math.max(0, nextFrame));
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.currentTime = clampedFrame / manifest.fps;
    }
    setPlaying(false);
    setFrameIndex(clampedFrame);
  }, [manifest]);

  const legendClasses = useMemo(() => visibleClasses.filter((item) => item.id !== 0), [visibleClasses]);

  if (loading) {
    return <main className="flex h-screen items-center justify-center bg-black text-zinc-500">Loading export_vid2_p1...</main>;
  }

  if (error || !manifest || !currentFrame) {
    return <main className="flex h-screen items-center justify-center bg-black text-red-300">{error ?? "export_vid2_p1 has no frames"}</main>;
  }

  if (!manifest.hasProxyVideo) {
    return <main className="flex h-screen items-center justify-center bg-black text-red-300">export_vid2_p1 proxy video is missing</main>;
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-black text-zinc-100">
      <header className="flex h-12 items-center justify-between border-b border-white/[0.06] bg-[#050b11]/95 px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded border border-cyan-300/20 bg-cyan-300/10 text-xs font-semibold text-cyan-100">
            P1
          </div>
          <div>
            <div className="text-sm font-semibold">export_vid2_p1 surgical frame player</div>
            <div className="text-[10px] uppercase tracking-[0.16em] text-zinc-500">
              {manifest.frameCount} frames · {manifest.fps} fps · {manifest.width}x{manifest.height}
            </div>
          </div>
        </div>
        <div className="text-xs tabular-nums text-zinc-400">
          {formatTime(currentTime)} / {formatTime(manifest.durationSeconds)}
        </div>
      </header>

      <section className="relative flex min-h-0 flex-1 overflow-hidden">
        <div data-testid="video-export-stage" className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-black p-2">
          <div
            className="relative aspect-video max-h-full max-w-full bg-black shadow-[0_0_0_1px_rgba(255,255,255,0.08)]"
            style={{ width: "min(100%, calc(177.777777vh - 16rem))" }}
          >
            <video
              ref={videoRef}
              src={activeVideoSrc}
              aria-label="export_vid2_p1 surgical video"
              className="absolute inset-0 h-full w-full bg-black object-contain"
              preload="auto"
              playsInline
              muted
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
            />
            <canvas ref={overlayCanvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

            {legendClasses.length > 0 && (
              <div className="pointer-events-none absolute bottom-6 right-6 z-30 max-w-[320px] rounded-md border border-white/[0.13] bg-black/70 px-3 py-2 text-xs text-zinc-100 shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur">
                <div className="mb-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-zinc-400">Legend</div>
                <div className="grid max-h-52 gap-1 overflow-hidden">
                  {legendClasses.map((item) => (
                    <div key={item.id} className="flex min-w-0 items-center gap-2">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-sm border" style={{ backgroundColor: hexToRgba(item.color, 0.55), borderColor: item.color }} />
                      <span className="truncate">{item.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const video = videoRef.current;
                if (!video) return;
                if (video.paused) void video.play();
                else video.pause();
              }}
              className="absolute inset-0 z-10 flex items-center justify-center bg-transparent opacity-0 transition-opacity hover:opacity-100"
            >
              <span className="rounded-full bg-black/55 px-5 py-3 text-sm font-semibold text-white backdrop-blur">
                {playing ? "Pause" : "Play"}
              </span>
            </button>
          </div>
        </div>

        <aside className="flex w-24 flex-col gap-2 border-l border-white/[0.08] bg-[#050910]/95 p-2 xl:w-28">
          <button
            type="button"
            onClick={() => {
              const video = videoRef.current;
              if (!video) return;
              if (video.paused) void video.play();
              else video.pause();
            }}
            className="h-10 rounded border border-cyan-300/25 bg-cyan-300/12 text-sm font-semibold text-cyan-100"
          >
            {playing ? "II" : "Play"}
          </button>
          <RailToggle label="OV" title="Overlay" active={showOverlay} onClick={() => setShowOverlay((value) => !value)} />
          <RailToggle label="LB" title="Labels" active={showLabels} onClick={() => setShowLabels((value) => !value)} />

          <label className="mt-2 flex flex-col items-center gap-1 text-center text-[9px] uppercase tracking-[0.10em] text-zinc-500">
            Alpha
            <input
              title="Overlay alpha"
              type="range"
              min={0.08}
              max={0.62}
              step={0.01}
              value={overlayOpacity}
              onChange={(event) => setOverlayOpacity(Number(event.target.value))}
              className="h-28 w-full accent-cyan-300 [writing-mode:vertical-rl]"
            />
            <span className="text-[8px] tabular-nums text-zinc-600">{overlayOpacity.toFixed(2)}</span>
          </label>

          <div className="mt-auto space-y-2 text-center">
            <div className="rounded border border-white/[0.08] bg-white/[0.035] px-2 py-2">
              <div className="text-[9px] uppercase tracking-[0.12em] text-zinc-500">Seq</div>
              <div className="text-xs font-semibold tabular-nums">{frameIndex + 1}/{manifest.frameCount}</div>
            </div>
            <div className="rounded border border-white/[0.08] bg-white/[0.035] px-2 py-2">
              <div className="text-[9px] uppercase tracking-[0.12em] text-zinc-500">Frame</div>
              <div className="text-xs font-semibold tabular-nums">{currentFrame.frameNumber}</div>
            </div>
          </div>
        </aside>
      </section>

      <footer className="flex h-24 flex-col justify-center gap-3 border-t border-white/[0.06] bg-[#050b11]/95 px-4 py-2">
        <div className="flex w-full items-center gap-4">
          <input
            type="range"
            min={0}
            max={manifest.frames.length - 1}
            value={frameIndex}
            onChange={(event) => {
              seekToFrame(Number(event.target.value));
            }}
            className="h-1 flex-1 accent-cyan-300"
          />
          <div className="hidden min-w-[260px] items-center justify-end gap-2 text-xs text-zinc-400 md:flex">
            <StatusPill label="Classes" value={legendClasses.length} color="#67E8F9" />
          </div>
        </div>
        <div className="flex w-full items-center justify-center">
          <button
            type="button"
            onClick={() => {
              const video = videoRef.current;
              if (!video) return;
              if (video.paused) void video.play();
              else video.pause();
            }}
            className="inline-flex min-w-[112px] items-center justify-center gap-2 rounded-full border border-cyan-300/25 bg-cyan-300/12 px-5 py-2 text-sm font-semibold text-cyan-50 shadow-[0_8px_24px_rgba(34,211,238,0.12)] transition hover:bg-cyan-300/18"
            aria-label={playing ? "Pause sequence" : "Play sequence"}
          >
            <span className="text-base leading-none">{playing ? "Ⅱ" : "▶"}</span>
            <span>{playing ? "Pause" : "Play"}</span>
          </button>
        </div>
      </footer>
    </main>
  );
}

function RailToggle({
  label,
  title,
  active,
  onClick,
}: {
  label: string;
  title: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={`${active ? "Hide" : "Show"} ${title}`}
      onClick={onClick}
      className={`h-9 rounded border text-[10px] font-semibold transition-colors ${
        active
          ? "border-emerald-300/30 bg-emerald-300/12 text-emerald-100"
          : "border-white/[0.08] bg-white/[0.035] text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"
      }`}
    >
      {label}
    </button>
  );
}

function StatusPill({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.035] px-3 py-1">
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
      {label}: {value}
    </span>
  );
}
