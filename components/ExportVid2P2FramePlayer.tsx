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

interface OverlayPoint {
  x: number;
  y: number;
}

interface VectorZone {
  classId?: number;
  label: string;
  short?: string;
  role?: ClassConfig["role"];
  color?: string;
  points: OverlayPoint[][] | OverlayPoint[];
}

interface VectorRecord {
  id: number;
  frameNum: number;
  image: string;
  sourceJson?: string;
  zones: VectorZone[];
  lines?: { label: string; points: OverlayPoint[] }[];
}

interface ClassConfig {
  id: number;
  label: string;
  short: string;
  color: string;
  role: "target" | "danger" | "avoid" | "tool" | "context" | "caution";
}

type LabelPositionMap = Record<string, Record<string, [number, number]>>;

type LabelRect = { x: number; y: number; w: number; h: number };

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

const VIDEO_WIDTH = 1920;
const VIDEO_HEIGHT = 1080;
const OVERLAY_SYNC_LEAD_SECONDS = 0.035;
const SAFE_ZONE_LEFT_ATRIOTOMY_CLASS_ID = 21;
const SAFE_ZONE_GUIDE_SEQ_START = 440;
const SAFE_ZONE_GUIDE_SEQ_END = 3150;
const SAFE_ZONE_GUIDE_MIN_WIDTH = 170;
const SAFE_ZONE_GUIDE_MIN_HEIGHT = 34;
const SAFE_ZONE_GUIDE_MIN_LENGTH = 190;

function bgrToHex([b, g, r]: [number, number, number]): string {
  return `#${[r, g, b]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}

function roleForClass(id: number): ClassConfig["role"] {
  if ([5, 21, 22, 25].includes(id)) return "target";
  if ([1, 6, 15, 18].includes(id)) return "danger";
  if ([4, 7, 20].includes(id)) return "caution";
  if ([8, 9, 10, 11, 12, 13, 14, 16, 23, 24, 26].includes(id)) return "tool";
  return "context";
}

const CLASS_CONFIGS: ClassConfig[] = CLASS_NAMES.map((label, id) => ({
  id,
  label,
  short:
    SHORT_LABELS[id] ??
    (label
      .replace(/[()]/g, "")
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0]?.toUpperCase())
      .join("")
      .slice(0, 4) ||
      label.slice(0, 2).toUpperCase()),
  color: bgrToHex(CLASS_COLORS_BGR[id] ?? [255, 255, 255]),
  role: roleForClass(id),
})).filter((item) => item.id > 0);

const CLASS_BY_ID = new Map(CLASS_CONFIGS.map((item) => [item.id, item]));
const CLASS_BY_LABEL = new Map(
  CLASS_CONFIGS.map((item) => [normalizeLabelName(item.label), item]),
);

function apiUrl(
  type:
    | "manifest"
    | "frame"
    | "semantic"
    | "json"
    | "proxy"
    | "points"
    | "label-positions",
  file?: string,
): string {
  const suffix = file ? `&file=${encodeURIComponent(file)}` : "";
  return `/api/export-vid2-p2?type=${type}${suffix}`;
}

function normalizeLabelName(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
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

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00.0";
  const minutes = Math.floor(seconds / 60);
  const wholeSeconds = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds - Math.floor(seconds)) * 10);
  return `${minutes}:${String(wholeSeconds).padStart(2, "0")}.${tenths}`;
}

function normalizedPolygons(points: VectorZone["points"]): OverlayPoint[][] {
  if (!Array.isArray(points) || points.length === 0) return [];
  return "x" in points[0]
    ? [points as OverlayPoint[]]
    : (points as OverlayPoint[][]);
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

function buildVectorPath(
  ctx: CanvasRenderingContext2D,
  zone: VectorZone,
  width: number,
  height: number,
) {
  const polygons = normalizedPolygons(zone.points);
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
  zone: VectorZone,
  width: number,
  height: number,
): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  centerX: number;
  centerY: number;
} | null {
  const polygons = normalizedPolygons(zone.points);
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

  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY)
  ) {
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

function getConfigForZone(zone: VectorZone): ClassConfig | null {
  if (typeof zone.classId === "number" && CLASS_BY_ID.has(zone.classId)) {
    return CLASS_BY_ID.get(zone.classId) ?? null;
  }
  return CLASS_BY_LABEL.get(normalizeLabelName(zone.label)) ?? null;
}

function midpointPathForPolygon(
  polygon: OverlayPoint[],
  width: number,
  height: number,
): OverlayPoint[] {
  if (polygon.length < 3) return [];

  const w = width - 1;
  const h = height - 1;
  const scaled = polygon.map((point) => ({
    x: point.x * w,
    y: point.y * h,
  }));
  const minX = Math.min(...scaled.map((point) => point.x));
  const maxX = Math.max(...scaled.map((point) => point.x));
  const span = maxX - minX;
  if (!Number.isFinite(span) || span <= 0) return [];

  const sampleCount = Math.max(36, Math.min(92, Math.round(span / 18)));
  const midpoints: OverlayPoint[] = [];

  for (let i = 0; i <= sampleCount; i += 1) {
    const x = minX + (span * i) / sampleCount;
    const intersections: number[] = [];

    for (let j = 0; j < scaled.length; j += 1) {
      const a = scaled[j];
      const b = scaled[(j + 1) % scaled.length];
      if (!a || !b || a.x === b.x) continue;
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      if (x < left || x >= right) continue;
      const t = (x - a.x) / (b.x - a.x);
      intersections.push(a.y + t * (b.y - a.y));
    }

    intersections.sort((a, b) => a - b);
    if (intersections.length >= 2) {
      midpoints.push({
        x,
        y: (intersections[0] + intersections[intersections.length - 1]) / 2,
      });
    }
  }

  return midpoints;
}

function guidePathLength(points: OverlayPoint[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return length;
}

function shouldDrawSafeZoneGuide(
  polygon: OverlayPoint[],
  guidePoints: OverlayPoint[],
  width: number,
  height: number,
): boolean {
  const bounds = getZoneBounds(
    { label: "Safe zone for left atriotomy", points: polygon },
    width,
    height,
  );
  if (!bounds || guidePoints.length < 2) return false;

  return (
    bounds.maxX - bounds.minX >= SAFE_ZONE_GUIDE_MIN_WIDTH &&
    bounds.maxY - bounds.minY >= SAFE_ZONE_GUIDE_MIN_HEIGHT &&
    guidePathLength(guidePoints) >= SAFE_ZONE_GUIDE_MIN_LENGTH
  );
}

function drawSafeZoneGuide(
  ctx: CanvasRenderingContext2D,
  zone: VectorZone,
  width: number,
  height: number,
): boolean {
  const scale = width / 1920;
  const polygons = normalizedPolygons(zone.points);
  let drewGuide = false;

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash([7 * scale, 8 * scale]);
  ctx.strokeStyle = "rgba(0,255,132,0.98)";
  ctx.lineWidth = 4.8 * scale;
  ctx.shadowColor = "rgba(0,255,132,0.66)";
  ctx.shadowBlur = 8 * scale;

  for (const polygon of polygons) {
    const guidePoints = midpointPathForPolygon(polygon, width, height);
    if (!shouldDrawSafeZoneGuide(polygon, guidePoints, width, height)) continue;

    ctx.beginPath();
    ctx.moveTo(guidePoints[0].x, guidePoints[0].y);
    for (let i = 1; i < guidePoints.length; i += 1) {
      ctx.lineTo(guidePoints[i].x, guidePoints[i].y);
    }
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255,255,255,0.86)";
    ctx.lineWidth = 1.35 * scale;
    ctx.stroke();

    ctx.strokeStyle = "rgba(0,255,132,0.98)";
    ctx.lineWidth = 4.8 * scale;
    ctx.shadowBlur = 8 * scale;
    drewGuide = true;
  }

  ctx.restore();
  return drewGuide;
}

function getPrecomputedAnchor(
  labelPositions: LabelPositionMap,
  frameNumber: number,
  classId: number,
  width: number,
  height: number,
): { x: number; y: number } | null {
  const byFrame =
    labelPositions[String(frameNumber)] ??
    labelPositions[String(Math.round(frameNumber))];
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
  const next =
    distance > 260
      ? { x, y }
      : {
          x: prev.x * 0.72 + x * 0.28,
          y: prev.y * 0.72 + y * 0.28,
        };

  anchors.set(classId, next);
  return next;
}

function rectsOverlap(a: LabelRect, b: LabelRect, pad = 5): boolean {
  return !(
    a.x + a.w + pad < b.x ||
    b.x + b.w + pad < a.x ||
    a.y + a.h + pad < b.y ||
    b.y + b.h + pad < a.y
  );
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
    const x = Math.max(
      8 * scale,
      Math.min(canvasWidth - width - 8 * scale, anchorX - width / 2 + dx),
    );
    const y = Math.max(
      8 * scale,
      Math.min(canvasHeight - height - 8 * scale, anchorY - height / 2 + dy),
    );
    const rect = { x, y, w: width, h: height };
    if (!fallback) fallback = rect;
    if (!drawnRects.some((other) => rectsOverlap(rect, other, 4 * scale)))
      return rect;
  }

  return (
    fallback ?? {
      x: Math.max(
        8 * scale,
        Math.min(canvasWidth - width - 8 * scale, anchorX - width / 2),
      ),
      y: Math.max(
        8 * scale,
        Math.min(canvasHeight - height - 8 * scale, anchorY - height / 2),
      ),
      w: width,
      h: height,
    }
  );
}

function drawLabelBadge(
  ctx: CanvasRenderingContext2D,
  config: ClassConfig,
  x: number,
  y: number,
  canvasWidth: number,
  canvasHeight: number,
  drawnRects: LabelRect[],
  useFullLabel: boolean,
) {
  const scale = canvasWidth / 1920;
  const label = useFullLabel ? config.label : config.short;
  const rect = placeLabelRect(
    ctx,
    label,
    x,
    y,
    canvasWidth,
    canvasHeight,
    drawnRects,
    scale,
  );
  const fontSize = 15 * scale;

  ctx.save();

  // Draw a tiny leader only when the collision solver moves the label far away.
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
  zone: VectorZone,
  config: ClassConfig,
  width: number,
  height: number,
  overlayOpacity: number,
) {
  const scale = width / 1920;
  const isCritical =
    config.role === "danger" ||
    config.role === "target" ||
    config.role === "caution";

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
  ctx.strokeStyle = isCritical
    ? "rgba(255,255,255,0.86)"
    : hexToRgba(config.color, 0.86);
  ctx.lineWidth = (isCritical ? 1.55 : 1.25) * scale;
  ctx.stroke();

  ctx.restore();
}

function uniqueConfigsFromRecord(record: VectorRecord | null): ClassConfig[] {
  if (!record) return [];
  const byId = new Map<number, ClassConfig>();
  for (const zone of record.zones) {
    const config = getConfigForZone(zone);
    if (config && !byId.has(config.id)) byId.set(config.id, config);
  }
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

function StatusPill({
  label,
  value,
  color,
}: {
  label: string;
  value: number;
  color: string;
}) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.035] px-3 py-1">
      <span
        className="h-2 w-2 rounded-full"
        style={{ backgroundColor: color }}
      />
      {label}: {value}
    </span>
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

export default function ExportVid2P2FramePlayer() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const labelAnchorRef = useRef<Map<number, { x: number; y: number }>>(
    new Map(),
  );
  const lastSyncedFrameRef = useRef<number | null>(null);

  const [manifest, setManifest] = useState<ExportManifest | null>(null);
  const [vectorRecords, setVectorRecords] = useState<VectorRecord[]>([]);
  const [labelPositions, setLabelPositions] = useState<LabelPositionMap>({});
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showLegend, setShowLegend] = useState(true);
  const [useFullLabels, setUseFullLabels] = useState(true);
  const [overlayOpacity, setOverlayOpacity] = useState(0.4);

  useEffect(() => {
    let cancelled = false;

    fetch(apiUrl("manifest"), { cache: "no-store" })
      .then((response) => {
        if (!response.ok)
          throw new Error("Cannot load export_vid2_p2 manifest");
        return response.json() as Promise<ExportManifest>;
      })
      .then((data) => {
        if (cancelled) return;
        setManifest(data);
        setFrameIndex(0);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load export_vid2_p2",
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    fetch(apiUrl("points"), { cache: "no-store" })
      .then((response) =>
        response.ok ? (response.json() as Promise<VectorRecord[]>) : [],
      )
      .then((records) => {
        if (!cancelled && Array.isArray(records)) setVectorRecords(records);
      })
      .catch(() => {
        if (!cancelled) setVectorRecords([]);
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

  const vectorRecordMap = useMemo(() => {
    const byImage = new Map<string, VectorRecord>();
    for (const record of vectorRecords) byImage.set(record.image, record);
    return byImage;
  }, [vectorRecords]);

  const currentFrame = manifest?.frames[frameIndex] ?? null;
  const currentRecord = currentFrame
    ? (vectorRecordMap.get(currentFrame.frameFile) ?? null)
    : null;
  const currentTime = currentFrame ? frameIndex / (manifest?.fps ?? 21) : 0;
  const activeVideoSrc = manifest
    ? apiUrl("proxy", manifest.proxyVideoFile)
    : "";
  const legendClasses = useMemo(
    () => uniqueConfigsFromRecord(currentRecord),
    [currentRecord],
  );
  const counts = useMemo(() => {
    return {
      target: legendClasses.filter((item) => item.role === "target").length,
      danger: legendClasses.filter(
        (item) =>
          item.role === "danger" ||
          item.role === "caution" ||
          item.role === "avoid",
      ).length,
      tool: legendClasses.filter((item) => item.role === "tool").length,
      context: legendClasses.filter((item) => item.role === "context").length,
    };
  }, [legendClasses]);

  const renderOverlay = useCallback(
    (targetFrameIndex: number) => {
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
      if (!showOverlay) return;

      const record = vectorRecordMap.get(frame.frameFile);
      if (!record) return;

      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      const configs: Array<{ zone: VectorZone; config: ClassConfig }> = [];
      for (const zone of record.zones) {
        const config = getConfigForZone(zone);
        if (!config) continue;
        configs.push({ zone, config });
      }

      // Draw fill first for all classes, then labels last.
      for (const item of configs) {
        drawZone(ctx, item.zone, item.config, width, height, overlayOpacity);
      }

      const displaySeq = frame.sequenceIndex || targetFrameIndex + 1;
      let hideSafeZoneLabel = false;
      if (
        displaySeq >= SAFE_ZONE_GUIDE_SEQ_START &&
        displaySeq <= SAFE_ZONE_GUIDE_SEQ_END
      ) {
        for (const { zone, config } of configs) {
          if (config.id !== SAFE_ZONE_LEFT_ATRIOTOMY_CLASS_ID) continue;
          hideSafeZoneLabel =
            drawSafeZoneGuide(ctx, zone, width, height) || hideSafeZoneLabel;
        }
      }

      if (showLabels) {
        const drawnRects: LabelRect[] = [];
        // Draw smaller/less important labels first, danger/target/tools last so key classes stay readable.
        const sorted = [...configs].sort((a, b) => {
          const priority = (config: ClassConfig) => {
            if (config.role === "target") return 4;
            if (
              config.role === "danger" ||
              config.role === "caution" ||
              config.role === "avoid"
            )
              return 3;
            if (config.role === "tool") return 2;
            return 1;
          };
          return priority(a.config) - priority(b.config);
        });

        for (const { zone, config } of sorted) {
          if (
            hideSafeZoneLabel &&
            config.id === SAFE_ZONE_LEFT_ATRIOTOMY_CLASS_ID
          ) {
            continue;
          }

          const precomputed = getPrecomputedAnchor(
            labelPositions,
            frame.frameNumber,
            config.id,
            width,
            height,
          );
          const bounds = getZoneBounds(zone, width, height);
          const anchor =
            precomputed ??
            (bounds ? { x: bounds.centerX, y: bounds.centerY } : null);
          if (!anchor) continue;

          const stable = getStableAnchor(
            labelAnchorRef.current,
            config.id,
            anchor.x,
            anchor.y,
          );
          drawLabelBadge(
            ctx,
            config,
            stable.x,
            stable.y,
            width,
            height,
            drawnRects,
            useFullLabels,
          );
        }
      }
    },
    [
      labelPositions,
      manifest,
      overlayOpacity,
      showLabels,
      showOverlay,
      useFullLabels,
      vectorRecordMap,
    ],
  );

  useEffect(() => {
    if (!manifest) return;
    renderOverlay(frameIndex);
  }, [frameIndex, manifest, renderOverlay, vectorRecords]);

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
        Math.max(
          Math.round((mediaTime + OVERLAY_SYNC_LEAD_SECONDS) * manifest.fps),
          0,
        ),
        manifest.frames.length - 1,
      );
      if (lastSyncedFrameRef.current === nextFrame) return;
      lastSyncedFrameRef.current = nextFrame;
      setFrameIndex((current) => (current === nextFrame ? current : nextFrame));
    };

    if (
      typeof videoWithFrameCallback.requestVideoFrameCallback === "function"
    ) {
      const schedule = () => {
        if (cancelled) return;
        videoFrameCallback =
          videoWithFrameCallback.requestVideoFrameCallback?.((_, metadata) => {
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
  }, [manifest]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !manifest || playing) return;
    const nextTime = frameIndex / manifest.fps;
    if (Math.abs(video.currentTime - nextTime) > 0.075) {
      video.currentTime = nextTime;
    }
  }, [frameIndex, manifest, playing]);

  const seekToFrame = useCallback(
    (nextFrame: number) => {
      if (!manifest) return;
      const clampedFrame = Math.min(
        manifest.frames.length - 1,
        Math.max(0, nextFrame),
      );
      const video = videoRef.current;
      if (video) {
        video.pause();
        video.currentTime = clampedFrame / manifest.fps;
      }
      lastSyncedFrameRef.current = clampedFrame;
      setPlaying(false);
      setFrameIndex(clampedFrame);
      renderOverlay(clampedFrame);
    },
    [manifest, renderOverlay],
  );

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play();
    else video.pause();
  }, []);

  if (loading) {
    return (
      <main className="flex h-screen items-center justify-center bg-black text-zinc-500">
        Loading export_vid2_p2...
      </main>
    );
  }

  if (error || !manifest || !currentFrame) {
    return (
      <main className="flex h-screen items-center justify-center bg-black text-red-300">
        {error ?? "export_vid2_p2 has no frames"}
      </main>
    );
  }

  if (!manifest.hasProxyVideo) {
    return (
      <main className="flex h-screen flex-col items-center justify-center gap-2 bg-black text-red-300">
        <div>export_vid2_p2 proxy video is missing.</div>
        <code className="rounded bg-white/10 px-2 py-1 text-xs text-zinc-200">
          node scripts/build_export_vid2_p2_proxy.js --fps=21
        </code>
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-black text-zinc-100">
      <header className="flex h-12 items-center justify-between border-b border-white/[0.06] bg-[#050b11]/95 px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded border border-cyan-300/20 bg-cyan-300/10 text-xs font-semibold text-cyan-100">
            P2
          </div>
          <div>
            <div className="text-sm font-semibold">
              export_vid2_p2 surgical frame player
            </div>
            <div className="text-[10px] uppercase tracking-[0.16em] text-zinc-500">
              {manifest.frameCount} frames · {manifest.fps} fps ·{" "}
              {manifest.width}x{manifest.height}
            </div>
          </div>
        </div>
        <div className="text-xs tabular-nums text-zinc-400">
          {formatTime(currentTime)} / {formatTime(manifest.durationSeconds)}
        </div>
      </header>

      <section className="relative flex min-h-0 flex-1 overflow-hidden">
        <div
          data-testid="video-export2-stage"
          className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-black p-2"
        >
          <div
            className="relative aspect-video max-h-full max-w-full bg-black shadow-[0_0_0_1px_rgba(255,255,255,0.08)]"
            style={{ width: "min(100%, calc(177.777777vh - 16rem))" }}
          >
            <video
              ref={videoRef}
              src={activeVideoSrc}
              aria-label="export_vid2_p2 surgical video"
              className="absolute inset-0 h-full w-full bg-black object-contain"
              preload="auto"
              playsInline
              muted
              controls={false}
              disablePictureInPicture
              controlsList="nodownload noplaybackrate noremoteplayback"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
            />

            <canvas
              ref={overlayCanvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />

            {showLegend && legendClasses.length > 0 && (
              <div className="pointer-events-none absolute bottom-4 right-4 z-30 w-[230px] rounded-md border border-white/[0.13] bg-black/62 px-2.5 py-2 text-[10px] text-zinc-100 shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur">
                <div className="mb-1.5 flex items-center justify-between gap-3">
                  <span className="text-[9px] font-semibold uppercase tracking-[0.16em] text-zinc-400">
                    Legend
                  </span>
                  <span className="text-[9px] tabular-nums text-zinc-500">
                    {legendClasses.length}
                  </span>
                </div>
                <div className="grid max-h-40 grid-cols-1 gap-y-0.5 overflow-y-auto pr-1">
                  {legendClasses.map((item) => (
                    <div
                      key={item.id}
                      className="flex min-w-0 items-center gap-1.5 rounded-sm px-0.5 py-0.5"
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-sm border"
                        style={{
                          backgroundColor: hexToRgba(
                            item.color,
                            overlayOpacity,
                          ),
                          borderColor: item.color,
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate font-medium text-zinc-200">
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {vectorRecords.length === 0 && (
              <div className="pointer-events-none absolute left-4 top-4 rounded border border-amber-300/25 bg-black/65 px-3 py-2 text-xs text-amber-100">
                points.json chưa có hoặc chưa load được. Chạy node
                scripts/build_export_vid2_p2_points.js
              </div>
            )}
          </div>
        </div>

        <aside className="flex w-24 flex-col gap-2 border-l border-white/[0.08] bg-[#050910]/95 p-2 xl:w-28">
          <RailToggle
            label="OV"
            title="Overlay"
            active={showOverlay}
            onClick={() => setShowOverlay((value) => !value)}
          />
          <RailToggle
            label="LB"
            title="Labels"
            active={showLabels}
            onClick={() => setShowLabels((value) => !value)}
          />
          <RailToggle
            label="LG"
            title="Legend"
            active={showLegend}
            onClick={() => setShowLegend((value) => !value)}
          />
          <RailToggle
            label="FL"
            title="Full labels"
            active={useFullLabels}
            onClick={() => setUseFullLabels((value) => !value)}
          />

          <label className="mt-2 flex flex-col items-center gap-1 text-center text-[9px] uppercase tracking-[0.10em] text-zinc-500">
            Alpha
            <input
              title="Overlay alpha"
              type="range"
              min={0.06}
              max={0.55}
              step={0.01}
              value={overlayOpacity}
              onChange={(event) =>
                setOverlayOpacity(Number(event.target.value))
              }
              className="h-28 w-full accent-cyan-300 [writing-mode:vertical-rl]"
            />
            <span className="text-[8px] tabular-nums text-zinc-600">
              {overlayOpacity.toFixed(2)}
            </span>
          </label>

          <div className="mt-auto space-y-2 text-center">
            <div className="rounded border border-white/[0.08] bg-white/[0.035] px-2 py-2">
              <div className="text-[9px] uppercase tracking-[0.12em] text-zinc-500">
                Seq
              </div>
              <div className="text-xs font-semibold tabular-nums">
                {frameIndex + 1}/{manifest.frameCount}
              </div>
            </div>
            <div className="rounded border border-white/[0.08] bg-white/[0.035] px-2 py-2">
              <div className="text-[9px] uppercase tracking-[0.12em] text-zinc-500">
                Frame
              </div>
              <div className="text-xs font-semibold tabular-nums">
                {currentFrame.frameNumber}
              </div>
            </div>
          </div>
        </aside>
      </section>

      <footer className="flex h-20 flex-col justify-center gap-3 border-t border-white/[0.06] bg-[#050b11]/95 px-4 py-2">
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
            onChange={(event) => {
              seekToFrame(Number(event.target.value));
            }}
            className="h-1 flex-1 accent-cyan-300"
          />
          <div className="hidden min-w-[420px] items-center justify-end gap-2 text-xs text-zinc-400 md:flex">
            <StatusPill label="Target" value={counts.target} color="#22c55e" />
            <StatusPill label="Danger" value={counts.danger} color="#ef4444" />
            <StatusPill label="Tools" value={counts.tool} color="#67e8f9" />
            <StatusPill
              label="Context"
              value={counts.context}
              color="#fb923c"
            />
          </div>
        </div>
      </footer>
    </main>
  );
}
