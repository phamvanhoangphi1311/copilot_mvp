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
  compositeVideoFile: string;
  hasCompositeVideo: boolean;
  frames: ExportFrame[];
}

interface ClassConfig {
  id: number;
  label: string;
  short: string;
  color: string;
  role: "target" | "danger" | "avoid" | "tool" | "context" | "caution";
}

interface OverlayPoint {
  x: number;
  y: number;
}

interface VectorZone {
  label: string;
  role?: ClassConfig["role"] | "caution";
  color?: string;
  points: OverlayPoint[][] | OverlayPoint[];
}

interface VectorLine {
  label: string;
  points: OverlayPoint[];
}

interface VectorRecord {
  image: string;
  zones: VectorZone[];
  lines?: VectorLine[];
}

type LabelPositionMap = Record<string, Record<string, [number, number]>>;

const CLASS_CONFIGS: ClassConfig[] = [
  { id: 1, label: "Phrenic nerve", short: "PN", color: "#38BDF8", role: "danger" },
  { id: 2, label: "Pericardium", short: "PC", color: "#22C55E", role: "context" },
  { id: 3, label: "Epicardial adipose tissue", short: "EAT", color: "#F97316", role: "context" },
  { id: 4, label: "Epicardial fat on aortic", short: "EF", color: "#F59E0B", role: "avoid" },
  { id: 5, label: "Aortic root", short: "AR", color: "#16A34A", role: "target" },
  { id: 6, label: "Auricles", short: "RA", color: "#EF4444", role: "danger" },
  { id: 7, label: "Pericardium boundary", short: "PB", color: "#A3E635", role: "avoid" },
  { id: 8, label: "Needle holders", short: "NH", color: "#88EEFF", role: "tool" },
  { id: 9, label: "Cardioplegia cannula", short: "CC", color: "#60A5FA", role: "tool" },
  { id: 10, label: "Surgical pledget", short: "SP", color: "#FDE047", role: "tool" },
  { id: 11, label: "Electrocautery", short: "EC", color: "#FB7185", role: "tool" },
  { id: 12, label: "Chitwood aortic cross clamp", short: "CA", color: "#C084FC", role: "tool" },
  { id: 13, label: "Left suction tube", short: "LS", color: "#67E8F9", role: "tool" },
  { id: 14, label: "Snare tubing", short: "ST", color: "#F0ABFC", role: "tool" },
  { id: 15, label: "Right ventricle", short: "RV", color: "#F43F5E", role: "danger" },
  { id: 16, label: "Long forceps", short: "LF", color: "#93C5FD", role: "tool" },
];

const CLASS_BY_ID = new Map(CLASS_CONFIGS.map((item) => [item.id, item]));
const OVERLAY_SCALE = 1;
const MIN_LABEL_PIXELS = 8;
const OVERLAY_SYNC_LEAD_SECONDS = 0.055;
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

function apiUrl(type: "frame" | "semantic" | "json" | "proxy", file: string): string {
  return `/api/export-vid1?type=${type}&file=${encodeURIComponent(file)}`;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00.0";
  const minutes = Math.floor(seconds / 60);
  const wholeSeconds = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds - Math.floor(seconds)) * 10);
  return `${minutes}:${String(wholeSeconds).padStart(2, "0")}.${tenths}`;
}

function timeToFrameIndex(seconds: number, fps: number, count: number): number {
  return Math.min(Math.max(Math.round(seconds * fps), 0), count - 1);
}

function hexToRgb(hex: string) {
  const clean = hex.replace("#", "");
  const value = Number.parseInt(clean, 16);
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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load image ${src}`));
    image.src = src;
  });
}

function roleFillOpacity(role: ClassConfig["role"], baseOpacity: number): number {
  if (role === "target") return Math.max(baseOpacity, 0.22);
  if (role === "danger") return Math.max(baseOpacity * 0.78, 0.15);
  if (role === "avoid") return Math.max(baseOpacity * 0.68, 0.13);
  if (role === "caution") return Math.max(baseOpacity * 0.6, 0.12);
  if (role === "tool") return Math.max(baseOpacity * 0.5, 0.09);
  return Math.max(baseOpacity * 0.42, 0.07);
}

function zoneAppearance(config: ClassConfig, scale: number) {
  const isTarget = config.role === "target";
  const isAvoid = config.role === "avoid" || config.role === "danger";
  const isCaution = config.role === "caution";
  const isTool = config.role === "tool";

  return {
    dash: [6 * scale, 8 * scale] as [number, number],
    glowColor: hexToRgba(config.color, isTarget ? 1 : isAvoid ? 0.98 : isCaution ? 0.9 : 0.85),
    coreColor: isTarget
      ? "rgba(220,252,231,0.98)"
      : isAvoid
        ? "rgba(254,226,226,0.95)"
        : "rgba(255,255,255,0.92)",
    glowWidth: (isTarget ? 5.5 : isAvoid ? 4.2 : isCaution ? 3.4 : isTool ? 3.2 : 2.7) * scale,
    coreWidth: (isTarget ? 2.35 : isAvoid ? 1.45 : 1.1) * scale,
    shadowBlur: (isTarget ? 17 : isAvoid ? 12 : isCaution ? 10 : 9) * scale,
  };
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

function buildContourPaths(
  maskData: ImageData,
  width: number,
  height: number,
  classId: number,
): Array<Array<[number, number]>> {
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
  const takeNext = (from: string, previous: string | null): string | null => {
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
    for (const point of rest) {
      ctx.lineTo(point[0], point[1]);
    }
    const last = path[path.length - 1];
    if (Math.abs(last[0] - first[0]) <= 0.5 && Math.abs(last[1] - first[1]) <= 0.5) {
      ctx.closePath();
    }
  }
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
  ctx.setLineDash(appearance.dash);
  ctx.strokeStyle = appearance.coreColor;
  ctx.lineWidth = appearance.coreWidth;
  drawContourPaths(ctx, paths);
  ctx.stroke();
  ctx.restore();
}

function drawTargetReticle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  color: string,
  frameIndex: number,
) {
  void frameIndex;
  const outerRadius = 22 * scale;
  const innerRadius = 12 * scale;
  const centerRadius = 5.2 * scale;
  const long = 36 * scale;
  const short = 16 * scale;

  ctx.save();
  ctx.translate(x, y);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = hexToRgba(color, 0.9);
  ctx.shadowBlur = 10 * scale;

  ctx.fillStyle = hexToRgba(color, 0.18);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4 * scale;
  ctx.beginPath();
  ctx.arc(0, 0, outerRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(220,252,231,0.96)";
  ctx.lineWidth = 1.6 * scale;
  ctx.beginPath();
  ctx.arc(0, 0, innerRadius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = 3 * scale;
  ctx.beginPath();
  ctx.moveTo(-long, 0);
  ctx.lineTo(-short, 0);
  ctx.moveTo(short, 0);
  ctx.lineTo(long, 0);
  ctx.moveTo(0, -long);
  ctx.lineTo(0, -short);
  ctx.moveTo(0, short);
  ctx.lineTo(0, long);
  ctx.stroke();

  ctx.fillStyle = "rgba(220,252,231,0.98)";
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2 * scale;
  ctx.beginPath();
  ctx.arc(0, 0, centerRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#052e16";
  ctx.beginPath();
  ctx.arc(0, 0, 1.8 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function displayLabel(config: ClassConfig): string {
  if (config.id === 6) return "Right atrium";
  if (config.role === "tool" || config.role === "context") return config.short;
  return config.label;
}

function getStableLabelAnchor(
  anchors: Map<number, { x: number; y: number }>,
  classId: number,
  x: number,
  y: number,
) {
  const previous = anchors.get(classId);
  if (!previous) {
    const next = { x, y };
    anchors.set(classId, next);
    return next;
  }

  const distance = Math.hypot(previous.x - x, previous.y - y);
  const next = distance > 220
    ? { x, y }
    : {
        x: previous.x * 0.78 + x * 0.22,
        y: previous.y * 0.78 + y * 0.22,
      };
  anchors.set(classId, next);
  return next;
}

function drawLabelBadge(
  ctx: CanvasRenderingContext2D,
  config: ClassConfig,
  x: number,
  y: number,
  canvasWidth: number,
  canvasHeight: number,
) {
  const label = displayLabel(config);
  const fontSize = config.role === "target" ? 18 : 16;
  ctx.save();
  ctx.font = `700 ${fontSize}px Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const metrics = ctx.measureText(label);
  const boxWidth = Math.max(42, metrics.width + 22);
  const boxHeight = fontSize + 13;
  const boxX = Math.max(10, Math.min(canvasWidth - boxWidth - 10, x - boxWidth / 2));
  const boxY = Math.max(10, Math.min(canvasHeight - boxHeight - 10, y - boxHeight / 2));

  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 8;
  ctx.fillStyle = "rgba(0,0,0,0.76)";
  ctx.fillRect(boxX, boxY, boxWidth, boxHeight);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = hexToRgba(config.color, 0.95);
  ctx.lineWidth = config.role === "target" ? 2 : 1.4;
  ctx.strokeRect(boxX, boxY, boxWidth, boxHeight);

  ctx.fillStyle = config.role === "target" ? "rgba(220,252,231,0.98)" : "white";
  ctx.fillText(label, boxX + boxWidth / 2, boxY + boxHeight / 2 + 1);
  ctx.restore();
}

function vectorRole(zone: VectorZone): ClassConfig["role"] | "caution" {
  // Giữ nguyên role từ build script (caution ≠ avoid → màu cam thay vì đỏ,
  // khớp với overlayConfig.ts của feature 3).
  if (zone.role === "target") return "target";
  if (zone.role === "tool") return "tool";
  if (zone.role === "context") return "context";
  if (zone.role === "caution") return "caution";
  if (zone.role === "danger" || zone.role === "avoid") return "avoid";
  // Fallback dựa trên label khi role bị thiếu.
  if (zone.label === "Aortic root") return "target";
  if (zone.label === "Epicardial fat on aortic" || zone.label === "Pericardium boundary") return "caution";
  if (zone.label.includes("forceps") || zone.label.includes("Needle") || zone.label.includes("cannula")) return "tool";
  if (zone.label === "Pericardium" || zone.label.includes("adipose")) return "context";
  if (zone.label === "Auricles" || zone.label === "Right atrium" || zone.label === "Right ventricle" || zone.label === "Phrenic nerve") return "avoid";
  return "context";
}

function normalizeVectorPolygons(points: VectorZone["points"]): OverlayPoint[][] {
  if (!Array.isArray(points) || points.length === 0) return [];
  if ("x" in points[0]) return [points as OverlayPoint[]];
  return points as OverlayPoint[][];
}

// NOTE: points.json đã được smooth offline bằng scripts/build_export_vid1_points.js
// (cùng kernel 0.76/0.12/0.12). Smooth thêm ở runtime sẽ co polygon lại và
// bo tròn các góc cạnh sắc → render lệch khỏi mô. Pass-through ở đây.
function smoothVectorPolygon(points: OverlayPoint[]): OverlayPoint[] {
  return points;
}

function buildVectorPath(
  ctx: CanvasRenderingContext2D,
  zone: VectorZone,
  width: number,
  height: number,
) {
  const polygons = normalizeVectorPolygons(zone.points);
  // Mỗi polygon là một sub-path riêng → fill nonzero không bị "even-odd-trừ"
  // giữa các polygon cùng class. Đồng thời dùng (width-1)/(height-1) khớp với
  // feature 3 (lib/boundaryOverlay.ts) tránh điểm cuối bị đẩy ra ngoài canvas 1px.
  ctx.beginPath();
  const w = width - 1;
  const h = height - 1;
  for (const polygon of polygons) {
    const smoothed = smoothVectorPolygon(polygon);
    if (smoothed.length < 3) continue;
    ctx.moveTo(smoothed[0].x * w, smoothed[0].y * h);
    for (let index = 1; index < smoothed.length; index += 1) {
      ctx.lineTo(smoothed[index].x * w, smoothed[index].y * h);
    }
    ctx.closePath();
  }
}

function getPrecomputedAnchor(
  labelPositions: LabelPositionMap,
  frameNumber: number | null | undefined,
  classId: number,
  width: number,
  height: number,
): { x: number; y: number } | null {
  if (frameNumber == null || classId < 0) return null;

  const framePositions = labelPositions[String(frameNumber)];
  const point = framePositions?.[String(classId)];
  if (!point) return null;

  const [xNorm, yNorm] = point;
  if (!Number.isFinite(xNorm) || !Number.isFinite(yNorm)) return null;

  return {
    x: xNorm * width,
    y: yNorm * height,
  };
}

// Hash label thành số dương ổn định để dùng làm key cho labelAnchorRef
// (khi zone không có numeric class id, vd zones không match CLASS_CONFIGS).
function hashLabel(label: string): number {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = ((hash << 5) - hash + label.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) + 1000; // offset tránh đụng với class id thật
}

function vectorConfig(zone: VectorZone): ClassConfig {
  const existing = CLASS_CONFIGS.find((item) => item.label === zone.label || (zone.label === "Right atrium" && item.label === "Auricles"));
  if (existing) return { ...existing, color: zone.color ?? existing.color, role: vectorRole(zone) };
  return {
    id: -1,
    label: zone.label,
    short: zone.label.slice(0, 2).toUpperCase(),
    color: zone.color ?? "#F97316",
    role: vectorRole(zone),
  };
}

export default function ExportVidFramePlayer() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastRenderedMaskRef = useRef<string>("");
  const overlayRenderInFlightRef = useRef(false);
  const pendingOverlayFrameRef = useRef<number | null>(null);
  const lastSyncedFrameRef = useRef<number | null>(null);
  const maskImageCacheRef = useRef<Map<string, Promise<HTMLImageElement>>>(new Map());
  const labelAnchorRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const [manifest, setManifest] = useState<ExportManifest | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showTarget, setShowTarget] = useState(true);
  const [showDanger, setShowDanger] = useState(true);
  const [showTools, setShowTools] = useState(true);
  const [showContext, setShowContext] = useState(true);
  const [overlayOpacity, setOverlayOpacity] = useState(0.16);
  const [visibleClasses, setVisibleClasses] = useState<ClassConfig[]>([]);
  const [vectorRecords, setVectorRecords] = useState<VectorRecord[]>([]);
  // Pre-computed label positions: { [frameNumber]: { [classId]: [x_norm, y_norm] } }
  // Sinh ra offline bởi scripts/precompute_label_positions.js. Mỗi class trong
  // mỗi frame có 1 điểm "pole of inaccessibility" — pixel xa biên zone nhất.
  // Đảm bảo: (1) label/target-reticle luôn nằm trên pixel thật của class,
  // (2) 2 class luôn ở 2 vị trí khác nhau (mask không cho phép pixel chung).
  // Runtime KHÔNG fallback về centroid nữa để tránh anchor trôi/lệch khỏi vùng.
  const [labelPositions, setLabelPositions] = useState<LabelPositionMap>({});

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch("/api/export-vid1?type=manifest", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("Cannot load export_vid1 manifest");
        return response.json() as Promise<ExportManifest>;
      })
      .then((data) => {
        if (cancelled) return;
        setManifest(data);
        setFrameIndex(0);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load export_vid1");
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
    fetch("/api/export-vid1?type=points", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() as Promise<VectorRecord[]> : []))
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

  // Load pre-computed label positions (pole of inaccessibility per class per
  // frame). File generated offline bởi scripts/precompute_label_positions.js.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/export-vid1?type=label-positions", { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<LabelPositionMap> : Promise.resolve({} as LabelPositionMap))
      .then((data) => {
        if (!cancelled && data && typeof data === "object") setLabelPositions(data);
      })
      .catch(() => {
        if (!cancelled) setLabelPositions({});
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const currentFrame = manifest?.frames[frameIndex] ?? null;
  const currentTime = currentFrame ? frameIndex / (manifest?.fps ?? 10) : 0;
  const vectorRecordMap = useMemo(() => {
    return new Map(vectorRecords.map((record) => [record.image, record]));
  }, [vectorRecords]);
  const useVectorOverlay = vectorRecords.length > 0;
  const useCompositeOverlay = false;
  const activeVideoSrc = manifest
    ? apiUrl("proxy", useCompositeOverlay ? manifest.compositeVideoFile : manifest.proxyVideoFile)
    : "";

  useEffect(() => {
    if (!manifest) return;
    const preloadFrames = manifest.frames.slice(frameIndex, Math.min(frameIndex + 10, manifest.frames.length));
    for (const frame of preloadFrames) {
      const src = apiUrl("semantic", frame.semanticFile);
      if (!maskImageCacheRef.current.has(src)) {
        maskImageCacheRef.current.set(src, loadImage(src));
      }
    }
  }, [frameIndex, manifest]);

  const shouldShowClass = useCallback(
    (config: ClassConfig) => {
      if (config.role === "target") return showTarget;
      if (config.role === "danger" || config.role === "avoid" || config.role === "caution") return showDanger;
      if (config.role === "tool") return showTools;
      return showContext;
    },
    [showContext, showDanger, showTarget, showTools],
  );

  const shouldShowVectorZone = useCallback(
    (zone: VectorZone) => {
      const role = vectorRole(zone);
      if (role === "target") return showTarget;
      if (role === "avoid" || role === "danger" || role === "caution") return showDanger;
      if (role === "tool") return showTools;
      return showContext;
    },
    [showContext, showDanger, showTarget, showTools],
  );

  const renderVectorOverlay = useCallback(
    (targetFrameIndex: number) => {
      const canvas = overlayCanvasRef.current;
      const frame = manifest?.frames[targetFrameIndex] ?? null;
      if (!canvas || !manifest || !frame) return false;
      const record = vectorRecordMap.get(frame.frameFile);
      if (!record) return false;

      const width = manifest.width;
      const height = manifest.height;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return true;
      ctx.clearRect(0, 0, width, height);

      if (!showOverlay) {
        setVisibleClasses([]);
        return true;
      }

      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      const scale = width / 1920;
      const visible: ClassConfig[] = [];
      const zones = record.zones
        .filter(shouldShowVectorZone)
        .sort((a, b) => (vectorRole(a) === "target" ? 1 : vectorRole(b) === "target" ? -1 : 0));

      for (const zone of zones) {
        const config = vectorConfig(zone);
        const appearance = zoneAppearance(config, scale);
        const isTarget = config.role === "target";
        const isAvoid = config.role === "avoid" || config.role === "danger";
        const isCaution = config.role === "caution";
        const rgb = hexToRgb(config.color);
        visible.push(config);

        // ── FILL với blend mode "overlay" (giống feature 3) ──
        // Nhuộm màu lên mô nhưng vẫn giữ được highlight/bóng của tissue.
        // Alpha cao hơn source-over vì overlay làm màu nhạt hơn cảm quan.
        buildVectorPath(ctx, zone, width, height);
        ctx.save();
        ctx.globalCompositeOperation = "overlay";
        // Feature-3-style subtle fill: keep tissue visible and avoid heavy colored blobs.
        const fillAlpha = isTarget ? 0.092 : isAvoid ? 0.092 : isCaution ? 0.08 : 0.068;
        ctx.fillStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${fillAlpha})`;
        ctx.fill("nonzero");
        ctx.restore();

        // ── OUTER GLOW (nét đứt + shadow) ──
        buildVectorPath(ctx, zone, width, height);
        ctx.save();
        ctx.setLineDash(appearance.dash);
        ctx.strokeStyle = appearance.glowColor;
        ctx.lineWidth = appearance.glowWidth;
        ctx.shadowColor = appearance.glowColor;
        ctx.shadowBlur = appearance.shadowBlur;
        ctx.stroke();
        ctx.restore();

        // ── CORE SHARP LINE (nét đứt trắng sáng) ──
        buildVectorPath(ctx, zone, width, height);
        ctx.save();
        ctx.setLineDash(appearance.dash);
        ctx.strokeStyle = appearance.coreColor;
        ctx.lineWidth = appearance.coreWidth;
        ctx.stroke();
        ctx.restore();
      }

      const targetZone = zones.find((zone) => vectorRole(zone) === "target");
      const targetConfig = targetZone ? vectorConfig(targetZone) : null;
      const targetAnchor = targetConfig
        ? getPrecomputedAnchor(labelPositions, frame.frameNumber, targetConfig.id, width, height)
          ?? labelAnchorRef.current.get(targetConfig.id)
          ?? null
        : null;
      if (targetAnchor && targetConfig) {
        const stableTarget = getStableLabelAnchor(labelAnchorRef.current, targetConfig.id, targetAnchor.x, targetAnchor.y);
        drawTargetReticle(ctx, stableTarget.x, stableTarget.y, scale, targetConfig.color, targetFrameIndex);
      }

      if (showLabels) {
        for (const zone of zones) {
          const config = vectorConfig(zone);
          const labelKey = config.id >= 0 ? config.id : -hashLabel(zone.label);
          const anchor = getPrecomputedAnchor(labelPositions, frame.frameNumber, config.id, width, height)
            ?? labelAnchorRef.current.get(labelKey)
            ?? null;
          if (!anchor) continue;

          // Anti-flicker: nếu frame hiện tại thiếu label_position nhưng zone vẫn tồn tại,
          // giữ anchor ổn định gần nhất thay vì hide label 1 frame rồi hiện lại.
          // Không dùng centroid nữa.
          const stable = getStableLabelAnchor(labelAnchorRef.current, labelKey, anchor.x, anchor.y);
          drawLabelBadge(ctx, config, stable.x, stable.y, width, height);
        }
      }

      setVisibleClasses(visible);
      return true;
    },
    [labelPositions, manifest, shouldShowVectorZone, showLabels, showOverlay, vectorRecordMap],
  );

  const renderOverlay = useCallback(async (targetFrameIndex: number) => {
    const canvas = overlayCanvasRef.current;
    const frame = manifest?.frames[targetFrameIndex] ?? null;
    if (!canvas || !manifest || !frame) return;
    if (useVectorOverlay && renderVectorOverlay(targetFrameIndex)) return;
    if (useCompositeOverlay) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    if (overlayRenderInFlightRef.current) {
      pendingOverlayFrameRef.current = targetFrameIndex;
      return;
    }
    overlayRenderInFlightRef.current = true;

    const renderWidth = Math.round(manifest.width * OVERLAY_SCALE);
    const renderHeight = Math.round(manifest.height * OVERLAY_SCALE);
    if (canvas.width !== renderWidth) canvas.width = renderWidth;
    if (canvas.height !== renderHeight) canvas.height = renderHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      overlayRenderInFlightRef.current = false;
      return;
    }

    if (!showOverlay) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setVisibleClasses([]);
      lastRenderedMaskRef.current = frame.semanticFile;
      overlayRenderInFlightRef.current = false;
      return;
    }

    try {
      const maskSrc = apiUrl("semantic", frame.semanticFile);
      const maskPromise = maskImageCacheRef.current.get(maskSrc) ?? loadImage(maskSrc);
      maskImageCacheRef.current.set(maskSrc, maskPromise);
      const maskImage = await maskPromise;

      const maskCanvas = maskCanvasRef.current ?? document.createElement("canvas");
      maskCanvasRef.current = maskCanvas;
      if (maskCanvas.width !== renderWidth) maskCanvas.width = renderWidth;
      if (maskCanvas.height !== renderHeight) maskCanvas.height = renderHeight;
      const maskCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
      if (!maskCtx) return;
      maskCtx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
      maskCtx.imageSmoothingEnabled = false;
      maskCtx.drawImage(maskImage, 0, 0, renderWidth, renderHeight);

      const maskData = maskCtx.getImageData(0, 0, renderWidth, renderHeight);
      const overlayData = ctx.createImageData(renderWidth, renderHeight);
      const stats = new Map<number, { count: number }>();
      const visibleIds = new Set<number>();
      const stride = 9;

      for (let y = 0; y < renderHeight; y += 1) {
        for (let x = 0; x < renderWidth; x += 1) {
          const pixelIndex = (y * renderWidth + x) * 4;
          const classId = maskData.data[pixelIndex];
          const config = CLASS_BY_ID.get(classId);
          if (!config || !shouldShowClass(config)) continue;

          const rgb = hexToRgb(config.color);
          overlayData.data[pixelIndex] = rgb.r;
          overlayData.data[pixelIndex + 1] = rgb.g;
          overlayData.data[pixelIndex + 2] = rgb.b;
          overlayData.data[pixelIndex + 3] = Math.round(255 * roleFillOpacity(config.role, overlayOpacity));
          visibleIds.add(classId);

          if (x % stride === 0 && y % stride === 0) {
            const item = stats.get(classId) ?? { count: 0 };
            item.count += 1;
            stats.set(classId, item);
          }
        }
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.putImageData(overlayData, 0, 0);
      ctx.globalCompositeOperation = "source-over";

      for (const classId of visibleIds) {
        const config = CLASS_BY_ID.get(classId);
        if (!config) continue;
        drawMaskContour(ctx, maskData, renderWidth, renderHeight, classId, config);
      }

      const targetConfig = CLASS_BY_ID.get(5);
      const targetAnchor = getPrecomputedAnchor(labelPositions, frame.frameNumber, 5, renderWidth, renderHeight)
        ?? labelAnchorRef.current.get(5)
        ?? null;
      if (targetAnchor && targetConfig && shouldShowClass(targetConfig) && visibleIds.has(5)) {
        const stableTarget = getStableLabelAnchor(labelAnchorRef.current, 5, targetAnchor.x, targetAnchor.y);
        drawTargetReticle(
          ctx,
          stableTarget.x,
          stableTarget.y,
          renderWidth / 1920,
          targetConfig.color,
          targetFrameIndex,
        );
      }

      ctx.save();
      ctx.globalCompositeOperation = "source-over";

      const visible: ClassConfig[] = [];
      for (const [classId, item] of stats.entries()) {
        const config = CLASS_BY_ID.get(classId);
        if (!config || item.count < MIN_LABEL_PIXELS) continue;
        visible.push(config);

        if (showLabels) {
          const anchor = getPrecomputedAnchor(labelPositions, frame.frameNumber, classId, renderWidth, renderHeight)
            ?? labelAnchorRef.current.get(classId)
            ?? null;
          if (!anchor) continue;
          const stable = getStableLabelAnchor(labelAnchorRef.current, classId, anchor.x, anchor.y);
          drawLabelBadge(ctx, config, stable.x, stable.y, renderWidth, renderHeight);
        }
      }
      ctx.restore();
      setVisibleClasses(visible.sort((a, b) => a.id - b.id));
      lastRenderedMaskRef.current = frame.semanticFile;
    } catch (err) {
      console.warn(err);
    } finally {
      overlayRenderInFlightRef.current = false;
      const pendingFrame = pendingOverlayFrameRef.current;
      pendingOverlayFrameRef.current = null;
      if (pendingFrame !== null && pendingFrame !== targetFrameIndex) {
        void renderOverlay(pendingFrame);
      }
    }
  }, [labelPositions, manifest, overlayOpacity, renderVectorOverlay, shouldShowClass, showLabels, showOverlay, useCompositeOverlay, useVectorOverlay]);

  useEffect(() => {
    const video = videoRef.current;
    if (playing || !video) return;
    renderOverlay(frameIndex);
  }, [frameIndex, playing, renderOverlay]);

  useEffect(() => {
    if (!manifest) return;
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let fallbackFrame = 0;
    let videoFrameCallback = 0;
    const videoWithFrameCallback = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (
        callback: (
          now: number,
          metadata: { mediaTime: number },
        ) => void,
      ) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };

    const syncToTime = (mediaTime: number) => {
      const nextFrame = timeToFrameIndex(
        mediaTime + OVERLAY_SYNC_LEAD_SECONDS,
        manifest.fps,
        manifest.frames.length,
      );
      if (lastSyncedFrameRef.current === nextFrame) return;
      lastSyncedFrameRef.current = nextFrame;
      setFrameIndex((current) => (current === nextFrame ? current : nextFrame));
      if (!useCompositeOverlay) {
        void renderOverlay(nextFrame);
      }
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

    const syncFallback = () => {
      syncToTime(video.currentTime);
      fallbackFrame = window.requestAnimationFrame(syncFallback);
    };

    fallbackFrame = window.requestAnimationFrame(syncFallback);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(fallbackFrame);
    };
  }, [manifest, renderOverlay, useCompositeOverlay]);

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused) {
      void video.play();
    } else {
      video.pause();
    }
  }, []);

  const seekToFrame = useCallback(
    (nextFrame: number) => {
      if (!manifest) return;
      const clampedFrame = Math.min(manifest.frames.length - 1, Math.max(0, nextFrame));
      const video = videoRef.current;
      if (video) {
        video.pause();
        video.currentTime = clampedFrame / manifest.fps;
      }
      setPlaying(false);
      setFrameIndex(clampedFrame);
    },
    [manifest],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !manifest) return;
    const targetTime = frameIndex / manifest.fps;
    const applyTime = () => {
      if (Math.abs(video.currentTime - targetTime) > 0.2) {
        video.currentTime = targetTime;
      }
    };
    if (video.readyState >= 1) {
      applyTime();
      return;
    }
    video.addEventListener("loadedmetadata", applyTime, { once: true });
    return () => video.removeEventListener("loadedmetadata", applyTime);
  }, [activeVideoSrc, frameIndex, manifest]);
  const roleCounts = useMemo(() => {
    return {
      target: visibleClasses.filter((item) => item.role === "target").length,
      danger: visibleClasses.filter((item) => item.role === "danger" || item.role === "avoid" || item.role === "caution").length,
      tools: visibleClasses.filter((item) => item.role === "tool").length,
      context: visibleClasses.filter((item) => item.role === "context").length,
    };
  }, [visibleClasses]);

  if (loading) {
    return (
      <main className="flex h-screen items-center justify-center bg-black text-zinc-500">
        Loading export_vid1...
      </main>
    );
  }

  if (error || !manifest || !currentFrame) {
    return (
      <main className="flex h-screen items-center justify-center bg-black text-red-300">
        {error ?? "export_vid1 has no frames"}
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-black text-zinc-100">
      <header className="flex h-12 items-center justify-between border-b border-white/[0.06] bg-[#050b11]/95 px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded border border-cyan-300/20 bg-cyan-300/10 text-xs font-semibold text-cyan-100">
            CV
          </div>
          <div>
            <div className="text-sm font-semibold">export_vid1 surgical frame player</div>
            <div className="text-[10px] uppercase tracking-[0.16em] text-zinc-500">
              {manifest.frameCount} frames · {manifest.fps} fps · {manifest.width}x{manifest.height}
            </div>
          </div>
        </div>
        <div className="text-xs tabular-nums text-zinc-400">
          {formatTime(currentTime)} / {formatTime(manifest.durationSeconds)}
        </div>
      </header>

      <section className="relative flex flex-1 overflow-hidden">
        <div data-testid="video-export-stage" className="relative flex-1 overflow-hidden bg-black">
          <video
            ref={videoRef}
            src={activeVideoSrc}
            className="absolute inset-0 h-full w-full bg-black object-contain"
            preload="auto"
            playsInline
            muted
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            aria-label="export_vid1 surgical video"
          />
          <canvas
            ref={overlayCanvasRef}
            className="pointer-events-none absolute inset-0 h-full w-full object-contain"
          />
          <button
            type="button"
            onClick={togglePlayback}
            className="absolute inset-0 z-10 flex items-center justify-center bg-transparent opacity-0 transition-opacity hover:opacity-100"
          >
            <span className="rounded-full bg-black/55 px-5 py-3 text-sm font-semibold text-white backdrop-blur">
              {playing ? "Pause" : "Play"}
            </span>
          </button>
        </div>

        <aside className="flex w-24 flex-col gap-2 border-l border-white/[0.08] bg-[#050910]/95 p-2 xl:w-28">
          <button
            type="button"
            onClick={togglePlayback}
            className="h-10 rounded border border-cyan-300/25 bg-cyan-300/12 text-sm font-semibold text-cyan-100"
          >
            {playing ? "II" : "Play"}
          </button>
          <RailToggle label="OV" title="Overlay" active={showOverlay} onClick={() => setShowOverlay((value) => !value)} />
          <RailToggle label="TG" title="Target" active={showTarget} onClick={() => setShowTarget((value) => !value)} />
          <RailToggle label="DZ" title="Danger" active={showDanger} onClick={() => setShowDanger((value) => !value)} />
          <RailToggle label="TL" title="Tools" active={showTools} onClick={() => setShowTools((value) => !value)} />
          <RailToggle label="CT" title="Context" active={showContext} onClick={() => setShowContext((value) => !value)} />
          <RailToggle label="LB" title="Labels" active={showLabels} onClick={() => setShowLabels((value) => !value)} />

          <label className="mt-2 text-center text-[10px] uppercase tracking-[0.12em] text-zinc-500">
            Alpha
            <input
              type="range"
              min={0.08}
              max={0.35}
              step={0.01}
              value={overlayOpacity}
              onChange={(event) => setOverlayOpacity(Number(event.target.value))}
              className="mt-2 h-24 w-full accent-cyan-300 [writing-mode:vertical-rl]"
            />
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

      <footer className="flex h-14 items-center gap-4 border-t border-white/[0.06] bg-[#050b11]/95 px-4">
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
        <div className="hidden min-w-[360px] items-center justify-end gap-2 text-xs text-zinc-400 md:flex">
          <StatusPill label="Target" value={roleCounts.target} color="#16A34A" />
          <StatusPill label="Danger" value={roleCounts.danger} color="#EF4444" />
          <StatusPill label="Tools" value={roleCounts.tools} color="#88EEFF" />
          <StatusPill label="Context" value={roleCounts.context} color="#F97316" />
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