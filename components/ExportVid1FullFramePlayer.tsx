"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Point = { x: number; y: number };
type Zone = {
  classId: number;
  label: string;
  role?: string;
  color?: string;
  points: Point[] | Point[][];
};

type VectorRecord = {
  sequenceIndex: number;
  timeSeconds: number;
  frameNumber: number;
  image: string;
  zones: Zone[];
};

type ExportFrame = {
  sequenceIndex: number;
  timeSeconds: number;
  frameNumber: number;
  frameFile: string;
  semanticFile?: string;
  jsonFile?: string;
};

type ExportManifest = {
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
};

type LabelPositionMap = Record<string, Record<string, [number, number]>>;

type LabelRect = { x: number; y: number; w: number; h: number };

type ClassConfig = {
  id: number;
  label: string;
  short: string;
  color: string;
  role: "target" | "danger" | "tool" | "context" | "caution" | "avoid";
};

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

// Same BGR palette as ExportVid2FramePlayer. Converted to HEX for canvas rendering.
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

const SHORT_LABELS: Record<number, string> = {
  1: "PN",
  2: "PC",
  3: "EAT",
  4: "EFA",
  5: "AR",
  6: "AU",
  7: "PB",
  8: "NH",
  9: "CC",
  10: "SP",
  11: "EC",
  12: "CA",
  13: "LS",
  14: "ST",
  15: "RV",
  16: "LF",
  17: "SVC",
  18: "RA",
  19: "AA",
  20: "IG",
  21: "SZ",
  22: "LA",
  23: "SC",
  24: "SS",
  25: "MA",
  26: "LAR",
};

function bgrToHex([b, g, r]: [number, number, number]): string {
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function roleForClass(id: number): ClassConfig["role"] {
  if ([5, 21, 22, 25].includes(id)) return "target";
  if ([1, 6, 15, 18].includes(id)) return "danger";
  if ([4, 7, 20].includes(id)) return "caution";
  if ([8, 9, 10, 11, 12, 13, 14, 16, 23, 24, 26].includes(id)) return "tool";
  return "context";
}

function normalizeLabelName(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const CLASS_CONFIGS: ClassConfig[] = CLASS_NAMES.map((label, id) => ({
  id,
  label,
  short: SHORT_LABELS[id] ?? (
    label
      .replace(/[()]/g, "")
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0]?.toUpperCase())
      .join("")
      .slice(0, 4) || label.slice(0, 2).toUpperCase()
  ),
  color: bgrToHex(CLASS_COLORS_BGR[id] ?? [255, 255, 255]),
  role: roleForClass(id),
})).filter((item) => item.id > 0);

const CLASS_BY_ID = new Map(CLASS_CONFIGS.map((item) => [item.id, item]));
const CLASS_BY_LABEL = new Map(CLASS_CONFIGS.map((item) => [normalizeLabelName(item.label), item]));

// Compatibility aliases for older points.json labels.
CLASS_BY_LABEL.set(normalizeLabelName("Right atrium/Auricles"), CLASS_BY_ID.get(6)!);
CLASS_BY_LABEL.set(normalizeLabelName("Right atrium"), CLASS_BY_ID.get(18)!);
CLASS_BY_LABEL.set(normalizeLabelName("Pericardial boundary"), CLASS_BY_ID.get(7)!);

function apiUrl(type: "manifest" | "proxy" | "points" | "label-positions", file?: string) {
  const suffix = file ? `&file=${encodeURIComponent(file)}` : "";
  return `/api/export-vid1-full?type=${type}${suffix}`;
}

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

function normalizePolygons(points: Zone["points"]): Point[][] {
  if (!Array.isArray(points) || points.length === 0) return [];
  return "x" in points[0] ? [points as Point[]] : points as Point[][];
}

function getConfigForZone(zone: Zone): ClassConfig | null {
  if (typeof zone.classId === "number" && CLASS_BY_ID.has(zone.classId)) {
    return CLASS_BY_ID.get(zone.classId) ?? null;
  }
  return CLASS_BY_LABEL.get(normalizeLabelName(zone.label)) ?? null;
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

function buildVectorPath(ctx: CanvasRenderingContext2D, zone: Zone, width: number, height: number) {
  const polygons = normalizePolygons(zone.points);
  const w = width - 1;
  const h = height - 1;

  ctx.beginPath();
  for (const polygon of polygons) {
    if (polygon.length < 3) continue;
    ctx.moveTo(polygon[0].x * w, polygon[0].y * h);
    for (let i = 1; i < polygon.length; i += 1) {
      ctx.lineTo(polygon[i].x * w, polygon[i].y * h);
    }
    ctx.closePath();
  }
}

function getZoneBounds(
  zone: Zone,
  width: number,
  height: number,
): { minX: number; minY: number; maxX: number; maxY: number; centerX: number; centerY: number } | null {
  const polygons = normalizePolygons(zone.points);
  const w = width - 1;
  const h = height - 1;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const polygon of polygons) {
    for (const point of polygon) {
      const x = point.x * w;
      const y = point.y * h;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return null;
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
  };
}

function getPrecomputedAnchor(
  labelPositions: LabelPositionMap,
  frameNumber: number,
  classId: number,
  width: number,
  height: number,
): { x: number; y: number } | null {
  const byFrame = labelPositions[String(frameNumber)] ?? labelPositions[String(Math.round(frameNumber))];
  const raw = byFrame?.[String(classId)];
  if (!raw) return null;
  return { x: raw[0] * width, y: raw[1] * height };
}

function getStableAnchor(
  anchors: Map<number, { x: number; y: number }>,
  classId: number,
  x: number,
  y: number,
) {
  const prev = anchors.get(classId);
  if (!prev) {
    const next = { x, y };
    anchors.set(classId, next);
    return next;
  }

  const distance = Math.hypot(prev.x - x, prev.y - y);
  const next = distance > 260
    ? { x, y }
    : {
        x: prev.x * 0.72 + x * 0.28,
        y: prev.y * 0.72 + y * 0.28,
      };

  anchors.set(classId, next);
  return next;
}

function rectsOverlap(a: LabelRect, b: LabelRect, pad = 5): boolean {
  return !(a.x + a.w + pad < b.x || b.x + b.w + pad < a.x || a.y + a.h + pad < b.y || b.y + b.h + pad < a.y);
}

function placeLabelRect(
  ctx: CanvasRenderingContext2D,
  label: string,
  anchorX: number,
  anchorY: number,
  canvasWidth: number,
  canvasHeight: number,
  drawnRects: LabelRect[],
  scale: number,
): LabelRect {
  const fontSize = 15 * scale;
  ctx.font = `700 ${fontSize}px Arial, sans-serif`;
  const width = Math.max(38 * scale, ctx.measureText(label).width + 20 * scale);
  const height = fontSize + 13 * scale;

  const candidates: Array<[number, number]> = [
    [0, 0],
    [0, -34],
    [0, 34],
    [52, 0],
    [-52, 0],
    [52, -34],
    [-52, -34],
    [52, 34],
    [-52, 34],
    [0, -68],
    [0, 68],
  ].map(([dx, dy]) => [dx * scale, dy * scale]);

  let fallback: LabelRect | null = null;

  for (const [dx, dy] of candidates) {
    const x = Math.max(8 * scale, Math.min(canvasWidth - width - 8 * scale, anchorX - width / 2 + dx));
    const y = Math.max(8 * scale, Math.min(canvasHeight - height - 8 * scale, anchorY - height / 2 + dy));
    const rect = { x, y, w: width, h: height };
    if (!fallback) fallback = rect;
    if (!drawnRects.some((other) => rectsOverlap(rect, other, 4 * scale))) return rect;
  }

  return fallback ?? {
    x: Math.max(8 * scale, Math.min(canvasWidth - width - 8 * scale, anchorX - width / 2)),
    y: Math.max(8 * scale, Math.min(canvasHeight - height - 8 * scale, anchorY - height / 2)),
    w: width,
    h: height,
  };
}

function drawLabelBadge(
  ctx: CanvasRenderingContext2D,
  config: ClassConfig,
  x: number,
  y: number,
  canvasWidth: number,
  canvasHeight: number,
  drawnRects: LabelRect[],
  useFullLabel = true,
) {
  const scale = canvasWidth / 1920;
  const label = useFullLabel ? config.label : config.short;
  const rect = placeLabelRect(ctx, label, x, y, canvasWidth, canvasHeight, drawnRects, scale);
  const fontSize = 15 * scale;

  ctx.save();

  const centerX = rect.x + rect.w / 2;
  const centerY = rect.y + rect.h / 2;
  const moved = Math.hypot(centerX - x, centerY - y);
  if (moved > 28 * scale) {
    ctx.strokeStyle = hexToRgba(config.color, 0.64);
    ctx.lineWidth = 1.1 * scale;
    ctx.setLineDash([3 * scale, 5 * scale]);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(centerX, centerY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.shadowColor = "rgba(0,0,0,0.56)";
  ctx.shadowBlur = 8 * scale;
  roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 3.5 * scale);
  ctx.fillStyle = "rgba(0,0,0,0.78)";
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = hexToRgba(config.color, 0.95);
  ctx.lineWidth = 1.35 * scale;
  ctx.stroke();

  ctx.font = `700 ${fontSize}px Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(255,255,255,0.97)";
  ctx.fillText(label, centerX, centerY + 0.8 * scale);
  ctx.restore();

  drawnRects.push(rect);
}

function drawZone(
  ctx: CanvasRenderingContext2D,
  zone: Zone,
  config: ClassConfig,
  width: number,
  height: number,
  overlayOpacity: number,
) {
  const scale = width / 1920;
  const isCritical = config.role === "danger" || config.role === "target" || config.role === "caution";

  ctx.save();
  ctx.globalCompositeOperation = "source-over";

  buildVectorPath(ctx, zone, width, height);
  ctx.fillStyle = hexToRgba(config.color, overlayOpacity);
  ctx.fill("nonzero");

  buildVectorPath(ctx, zone, width, height);
  ctx.setLineDash([6 * scale, 8 * scale]);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = hexToRgba(config.color, isCritical ? 0.94 : 0.78);
  ctx.lineWidth = (isCritical ? 4.8 : 3.6) * scale;
  ctx.shadowColor = hexToRgba(config.color, isCritical ? 0.65 : 0.35);
  ctx.shadowBlur = (isCritical ? 10 : 6) * scale;
  ctx.stroke();

  ctx.shadowBlur = 0;
  buildVectorPath(ctx, zone, width, height);
  ctx.strokeStyle = isCritical ? "rgba(255,255,255,0.86)" : hexToRgba(config.color, 0.86);
  ctx.lineWidth = (isCritical ? 1.55 : 1.25) * scale;
  ctx.stroke();

  ctx.restore();
}

function drawTargetReticle(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  const scale = ctx.canvas.width / 1920;
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, 0.95);
  ctx.fillStyle = hexToRgba(color, 0.12);
  ctx.lineWidth = 2 * scale;
  ctx.shadowColor = hexToRgba(color, 0.65);
  ctx.shadowBlur = 12 * scale;
  ctx.beginPath();
  ctx.arc(x, y, 20 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.arc(x, y, 10 * scale, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255,255,255,0.82)";
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(color, 0.95);
  ctx.beginPath();
  ctx.moveTo(x - 34 * scale, y);
  ctx.lineTo(x - 14 * scale, y);
  ctx.moveTo(x + 14 * scale, y);
  ctx.lineTo(x + 34 * scale, y);
  ctx.moveTo(x, y - 34 * scale);
  ctx.lineTo(x, y - 14 * scale);
  ctx.moveTo(x, y + 14 * scale);
  ctx.lineTo(x, y + 34 * scale);
  ctx.stroke();
  ctx.restore();
}

function uniqueConfigsFromRecord(record: VectorRecord | null): ClassConfig[] {
  if (!record) return [];
  const byId = new Map<number, ClassConfig>();
  for (const zone of record.zones ?? []) {
    const config = getConfigForZone(zone);
    if (config && !byId.has(config.id)) byId.set(config.id, config);
  }
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds)) return "0:00.0";
  const mm = Math.floor(seconds / 60);
  const ss = seconds - mm * 60;
  return `${mm}:${ss.toFixed(1).padStart(4, "0")}`;
}

export default function ExportVid1FullFramePlayer() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const labelAnchorRef = useRef<Map<number, { x: number; y: number }>>(new Map());

  const [manifest, setManifest] = useState<ExportManifest | null>(null);
  const [records, setRecords] = useState<VectorRecord[]>([]);
  const [labelPositions, setLabelPositions] = useState<LabelPositionMap>({});
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [alpha, setAlpha] = useState(0.37);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    fetch(apiUrl("manifest"), { cache: "no-store" })
      .then((response): Promise<ExportManifest> => {
        if (!response.ok) throw new Error("Cannot load export_vid1_full manifest");
        return response.json() as Promise<ExportManifest>;
      })
      .then((data) => {
        if (!cancelled) setManifest(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    fetch(apiUrl("points"), { cache: "no-store" })
      .then((response): Promise<VectorRecord[]> => {
        if (!response.ok) return Promise.resolve([]);
        return response.json() as Promise<VectorRecord[]>;
      })
      .then((data) => {
        if (!cancelled) setRecords(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setRecords([]);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    fetch(apiUrl("label-positions"), { cache: "no-store" })
      .then((response): Promise<LabelPositionMap> => {
        if (!response.ok) return Promise.resolve({} as LabelPositionMap);
        return response.json() as Promise<LabelPositionMap>;
      })
      .then((data) => {
        if (!cancelled) setLabelPositions(data);
      })
      .catch(() => {
        if (!cancelled) setLabelPositions({} as LabelPositionMap);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const byImage = useMemo(() => {
    const map = new Map<string, VectorRecord>();
    for (const record of records) map.set(record.image, record);
    return map;
  }, [records]);

  const currentFrame = manifest?.frames[Math.min(frameIndex, Math.max(0, manifest.frames.length - 1))] ?? null;
  const currentRecord = currentFrame ? byImage.get(currentFrame.frameFile) ?? records[frameIndex] : null;

  const legendItems = useMemo(() => uniqueConfigsFromRecord(currentRecord), [currentRecord]);

  const seekToFrame = useCallback(
    (index: number) => {
      if (!manifest || !videoRef.current) return;
      const clamped = Math.max(0, Math.min(manifest.frames.length - 1, Math.round(index)));
      videoRef.current.currentTime = clamped / manifest.fps;
      setFrameIndex(clamped);
    },
    [manifest],
  );

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused) {
      void video.play();
      setPlaying(true);
    } else {
      video.pause();
      setPlaying(false);
    }
  }, []);

  useEffect(() => {
    if (!manifest) return;
    let raf = 0;

    const tick = () => {
      const video = videoRef.current;
      if (video) {
        const next = Math.max(0, Math.min(manifest.frames.length - 1, Math.round(video.currentTime * manifest.fps)));
        setFrameIndex(next);
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [manifest]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !manifest) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = manifest.width || 1920;
    const height = manifest.height || 1080;
    const dpr = window.devicePixelRatio || 1;

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = "100%";
    canvas.style.height = "100%";

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!currentRecord) {
      labelAnchorRef.current.clear();
      return;
    }

    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const configs: Array<{ zone: Zone; config: ClassConfig }> = [];
    for (const zone of currentRecord.zones ?? []) {
      const config = getConfigForZone(zone);
      if (!config) continue;
      configs.push({ zone, config });
    }

    // Draw all class overlays first. No per-frame class hiding here.
    for (const { zone, config } of configs) {
      drawZone(ctx, zone, config, width, height, alpha);
    }

    // Draw labels last, with stable anchors + collision avoidance, same logic as file 2.
    const drawnRects: LabelRect[] = [];
    const sorted = [...configs].sort((a, b) => {
      const priority = (config: ClassConfig) => {
        if (config.role === "target") return 4;
        if (config.role === "danger" || config.role === "caution" || config.role === "avoid") return 3;
        if (config.role === "tool") return 2;
        return 1;
      };
      return priority(a.config) - priority(b.config);
    });

    for (const { zone, config } of sorted) {
      const precomputed = getPrecomputedAnchor(labelPositions, currentRecord.frameNumber, config.id, width, height);
      const bounds = getZoneBounds(zone, width, height);
      const anchor = precomputed ?? (bounds ? { x: bounds.centerX, y: bounds.centerY } : null);
      if (!anchor) continue;

      const stable = getStableAnchor(labelAnchorRef.current, config.id, anchor.x, anchor.y);
      if (config.role === "target") drawTargetReticle(ctx, stable.x, stable.y, config.color);
      drawLabelBadge(ctx, config, stable.x, stable.y, width, height, drawnRects, true);
    }
  }, [manifest, currentRecord, labelPositions, alpha]);

  if (error) {
    return <main className="flex min-h-screen items-center justify-center bg-black text-red-300">{error}</main>;
  }

  if (!manifest) {
    return <main className="flex min-h-screen items-center justify-center bg-black text-cyan-100">Loading export_vid1_full...</main>;
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-black text-zinc-100">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#050b11] px-4">
        <div className="flex items-center gap-3">
          <div className="rounded border border-cyan-300/40 px-2 py-1 text-xs font-bold text-cyan-200">CV</div>
          <div>
            <div className="text-sm font-semibold">export_vid1_full surgical frame player</div>
            <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">
              {manifest.frameCount} frames · {manifest.fps} FPS · {manifest.width}x{manifest.height}
            </div>
          </div>
        </div>
        <div className="text-sm tabular-nums text-zinc-300">
          {formatTime(frameIndex / manifest.fps)} / {formatTime(manifest.durationSeconds)}
        </div>
      </header>

      <section className="grid min-h-0 flex-1 grid-cols-[1fr_120px] bg-black">
        <div className="flex min-w-0 items-center justify-center bg-black p-3">
          <div
            className="relative w-full max-w-[calc((100vh-9rem)*16/9)] overflow-hidden border border-white/[0.08] bg-black shadow-2xl"
            style={{ aspectRatio: `${manifest.width || 1920} / ${manifest.height || 1080}` }}
          >
            <video
              ref={videoRef}
              className="absolute inset-0 h-full w-full object-contain"
              src={apiUrl("proxy", manifest.proxyVideoFile)}
              playsInline
              preload="auto"
              controls={false}
              disablePictureInPicture
              controlsList="nodownload noplaybackrate noremoteplayback"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
            />
            <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

            {legendItems.length > 0 && (
              <div className="pointer-events-none absolute bottom-4 right-4 z-20 w-[220px] rounded-lg border border-white/10 bg-black/55 px-3 py-2 text-[10px] text-zinc-100 shadow-[0_8px_22px_rgba(0,0,0,0.35)] backdrop-blur-sm">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[8px] font-semibold uppercase tracking-[0.16em] text-zinc-400">Legend</span>
                  <span className="text-[8px] tabular-nums text-zinc-500">{legendItems.length}</span>
                </div>
                <div className="grid max-h-36 grid-cols-1 gap-1 overflow-hidden">
                  {legendItems.map((item) => (
                    <div key={item.id} className="flex min-w-0 items-center gap-1.5 leading-none">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full border"
                        style={{ backgroundColor: hexToRgba(item.color, 0.18), borderColor: item.color }}
                      />
                      <span className="truncate text-[10px] font-medium text-zinc-200">{item.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="flex flex-col gap-2 border-l border-white/[0.06] bg-[#050b11] p-3">
          <button className="rounded border border-cyan-300/30 bg-cyan-300/10 px-2 py-2 text-xs font-bold text-cyan-100">
            OV
          </button>
          <button className="rounded border border-cyan-300/30 bg-cyan-300/10 px-2 py-2 text-xs font-bold text-cyan-100">
            LB
          </button>

          <div className="mt-3 text-center text-[10px] uppercase tracking-[0.16em] text-zinc-500">Alpha</div>
          <input
            className="mx-auto h-28"
            type="range"
            min={0.06}
            max={0.55}
            step={0.01}
            value={alpha}
            onChange={(event) => setAlpha(Number(event.target.value))}
            style={{ writingMode: "vertical-lr" }}
          />

          <div className="mt-auto space-y-2">
            <div className="rounded border border-white/[0.06] bg-black/30 px-2 py-3 text-center">
              <div className="text-[10px] uppercase tracking-[0.16em] text-zinc-500">Seq</div>
              <div className="text-xs font-bold tabular-nums">
                {frameIndex + 1}/{manifest.frameCount}
              </div>
            </div>
            <div className="rounded border border-white/[0.06] bg-black/30 px-2 py-3 text-center">
              <div className="text-[10px] uppercase tracking-[0.16em] text-zinc-500">Frame</div>
              <div className="text-xs font-bold tabular-nums">{currentFrame?.frameNumber ?? "-"}</div>
            </div>
          </div>
        </aside>
      </section>

      <footer className="flex h-20 shrink-0 flex-col justify-center gap-3 border-t border-white/[0.06] bg-[#050b11]/95 px-4 py-2">
        <div className="flex w-full items-center gap-4">
          <button
            type="button"
            onClick={togglePlayback}
            className="h-9 min-w-[86px] rounded-md border border-cyan-300/25 bg-cyan-300/10 px-4 text-sm font-semibold text-cyan-100 transition hover:bg-cyan-300/18"
          >
            {playing ? "Pause" : "Play"}
          </button>

          <input
            type="range"
            min={0}
            max={manifest.frames.length - 1}
            value={frameIndex}
            onChange={(event) => seekToFrame(Number(event.target.value))}
            className="h-2 flex-1 accent-cyan-300"
          />

          <div className="w-24 text-right text-xs tabular-nums text-zinc-400">
            {currentFrame?.frameNumber ?? "-"}
          </div>
        </div>
      </footer>
    </main>
  );
}