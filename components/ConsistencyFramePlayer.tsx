"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ConsistencyGuidanceLayer from "@/components/ConsistencyGuidanceLayer";
import NextPhasePredictionHUD, { ALL_TRANSITIONS } from "@/components/NextPhasePredictionHUD";

interface ExportFrame {
  sequenceIndex: number;
  timeSeconds: number;
  frameNumber: number;
  frameFile: string;
  semanticFile?: string;
  jsonFile?: string;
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
  id?: number;
  sequenceIndex?: number;
  timeSeconds?: number;
  frameNum?: number;
  frameNumber?: number;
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
type SegmentId = "export_vid1_full" | "export_vid2_p1" | "export_vid2_p2";

type TimelineRule = {
  start: number;
  end: number;
  interestClassIds: Set<number>;
  excludeClassIds?: Set<number>;
  allInterest?: boolean;
};

type WarningCue = {
  start?: number;
  end?: number;
  globalStartSeq?: number;
  segmentId?: SegmentId;
  startFrameNumber?: number;
  duration: number;
  blinkDuration?: number;
  classIds: number[];
  label?: string;
  offsetYByClassId?: Record<number, number>;
  radiusScale?: number;
  steadyAfterBlink?: boolean;
  triangle?: boolean;
};

interface SegmentDefinition {
  id: SegmentId;
  label: string;
  apiBase: string;
}

interface LoadedSegment extends SegmentDefinition {
  manifest: ExportManifest;
  points: VectorRecord[];
  labelPositions: LabelPositionMap;
  recordMap: Map<string, VectorRecord>;
  startTime: number;
  endTime: number;
  startFrame: number;
}

interface ActiveFrame {
  segment: LoadedSegment;
  frame: ExportFrame;
  localFrameIndex: number;
  globalFrameIndex: number;
  timeSeconds: number;
}

const SEGMENT_DEFINITIONS: SegmentDefinition[] = [
  {
    id: "export_vid1_full",
    label: "VID1 FULL",
    apiBase: "/api/export-vid1-full",
  },
  {
    id: "export_vid2_p1",
    label: "VID2 P1",
    apiBase: "/api/export-vid2-p1",
  },
  {
    id: "export_vid2_p2",
    label: "VID2 P2",
    apiBase: "/api/export-vid2-p2",
  },
];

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
const DEFAULT_INTEREST_OVERLAY_OPACITY = 0.37;
const DEFAULT_NON_INTEREST_OVERLAY_OPACITY = 0.17;
const SAFE_ZONE_LINE_COLOR = "#00FF84";
const SAFE_ZONE_PHASE_FILL = "#8FEF9A";
const PHASE_DANGER_START = 790.3;
const PHASE_DANGER_END = 939;
const SAFE_ZONE_WIPE_START = 938;
const SAFE_ZONE_WIPE_END = 939;
const LEFT_ATRIUM_BLEED_BLINK_START = 939;
const LEFT_ATRIUM_BLEED_BLINK_END = 942;
const SAFE_ZONE_LEFT_ATRIOTOMY_CLASS_ID = 21;
const SAFE_ZONE_GUIDE_MIN_WIDTH = 170;
const SAFE_ZONE_GUIDE_MIN_HEIGHT = 34;
const SAFE_ZONE_GUIDE_MIN_LENGTH = 190;
const VID1_OLD_RULE_OFFSET_SECONDS = 218.1;
const VID1_AURICLES_AS_PERICARDIUM_END_SEQ = 911;
const INITIAL_GUIDANCE_END_SEQ = 913;
const AORTIC_ROOT_TARGET_START_FRAME = 3784;
const AORTIC_ROOT_TARGET_END_FRAME = 8075;

const TOOL_CLASS_IDS = [8, 9, 10, 11, 12, 13, 14, 16, 23, 24, 26];
const ALL_INTEREST = new Set<number>();
const VID1_OLD_PHASE_RULES: TimelineRule[] = [
  {
    start: VID1_OLD_RULE_OFFSET_SECONDS,
    end: VID1_OLD_RULE_OFFSET_SECONDS + 5.1,
    interestClassIds: new Set([1, 2, 7, ...TOOL_CLASS_IDS]),
  },
  {
    start: VID1_OLD_RULE_OFFSET_SECONDS + 5.1,
    end: VID1_OLD_RULE_OFFSET_SECONDS + 20.1,
    interestClassIds: new Set([1, 7, 11, 16]),
  },
  {
    start: VID1_OLD_RULE_OFFSET_SECONDS + 20.1,
    end: VID1_OLD_RULE_OFFSET_SECONDS + 24.5,
    interestClassIds: new Set([1, 7, 16]),
  },
  {
    start: VID1_OLD_RULE_OFFSET_SECONDS + 27.9,
    end: VID1_OLD_RULE_OFFSET_SECONDS + 133.4,
    interestClassIds: new Set([1, 7, 8, 16]),
  },
  {
    start: VID1_OLD_RULE_OFFSET_SECONDS + 132.4,
    end: 425.1,
    interestClassIds: new Set([4, 5, 6, 8, 15, 16]),
  },
];

const TIMELINE_RULES: TimelineRule[] = [
  { start: 0, end: 179, interestClassIds: ALL_INTEREST, allInterest: true },
  { start: 179, end: 218.1, interestClassIds: new Set([1, 7, 11, 16]) },
  ...VID1_OLD_PHASE_RULES,
  { start: 425, end: 476, interestClassIds: new Set([4, 5, 6, 8, 10, 15, 16]) },
  { start: 476, end: 525, interestClassIds: new Set([1, 4, 5, 8, 10, 13, 16]) },
  { start: 525, end: 573, interestClassIds: new Set([1, 4, 5, 8, 9, 10, 13, 16]) },
  { start: 573, end: 612, interestClassIds: new Set([1, 4, 5, 8, 9, 10, 13, 14, 16]) },
  { start: 612, end: 664, interestClassIds: new Set([9, 12, 14]) },
  { start: 664, end: 790, interestClassIds: ALL_INTEREST, excludeClassIds: new Set([7]), allInterest: true },
  { start: 790, end: 939, interestClassIds: new Set([11, 17, 20, 21, 22]) },
  { start: 939, end: 950, interestClassIds: new Set([20, 21, 22, 23]) },
  { start: 950, end: 1001, interestClassIds: new Set([13, 22, 23, 24]) },
  { start: 1001, end: Number.POSITIVE_INFINITY, interestClassIds: new Set([13, 22, 23, 24, 26]) },
];

const WARNING_CUES: WarningCue[] = [
  {
    globalStartSeq: 310,
    duration: 5,
    classIds: [1],
    label: "AVOID PHRENIC NERVE",
  },
  {
    globalStartSeq: 2453,
    duration: 5,
    classIds: [1],
    label: "AVOID PHRENIC NERVE",
  },
  {
    start: PHASE_DANGER_START,
    end: SAFE_ZONE_WIPE_START,
    duration: SAFE_ZONE_WIPE_START - PHASE_DANGER_START,
    blinkDuration: 4,
    classIds: [17, 20, 22],
    label: "DANGER ZONE",
    offsetYByClassId: { 17: -18, 20: -18, 22: -18 },
    radiusScale: 0.74,
    steadyAfterBlink: true,
  },
  {
    start: LEFT_ATRIUM_BLEED_BLINK_START,
    end: LEFT_ATRIUM_BLEED_BLINK_END,
    duration: LEFT_ATRIUM_BLEED_BLINK_END - LEFT_ATRIUM_BLEED_BLINK_START,
    classIds: [22],
    triangle: false,
  },
];

function apiUrl(base: string, type: string, file?: string): string {
  const suffix = file ? `&file=${encodeURIComponent(file)}` : "";
  return `${base}?type=${type}${suffix}`;
}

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
  if ([8, 9, 10, 11, 12, 13, 14, 16, 23, 24, 26].includes(id)) {
    return "tool";
  }
  return "context";
}

function normalizeLabelName(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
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

CLASS_BY_LABEL.set(
  normalizeLabelName("Right atrium/Auricles"),
  CLASS_BY_ID.get(6)!,
);
CLASS_BY_LABEL.set(normalizeLabelName("Pericardial boundary"), CLASS_BY_ID.get(7)!);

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

function clampAlpha(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(0.8, value));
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
    const first = polygon[0];
    if (!first) continue;
    ctx.moveTo(first.x * w, first.y * h);
    for (let i = 1; i < polygon.length; i += 1) {
      const point = polygon[i];
      if (!point) continue;
      ctx.lineTo(point.x * w, point.y * h);
    }
    ctx.closePath();
  }
}

function getZoneBounds(
  zone: VectorZone,
  width: number,
  height: number,
) {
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
  anchors: Map<string, { x: number; y: number }>,
  key: string,
  x: number,
  y: number,
) {
  const prev = anchors.get(key);
  if (!prev) {
    const next = { x, y };
    anchors.set(key, next);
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

  anchors.set(key, next);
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
    if (!drawnRects.some((other) => rectsOverlap(rect, other, 4 * scale))) {
      return rect;
    }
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
  options?: {
    stroke?: boolean;
    color?: string;
    strokeBoost?: boolean;
    clipLeftProgress?: number;
  },
) {
  const scale = width / 1920;
  const color = options?.color ?? config.color;
  const shouldStroke = options?.stroke ?? true;
  const strokeBoost = options?.strokeBoost ?? false;
  const isCritical =
    config.role === "danger" ||
    config.role === "target" ||
    config.role === "caution";

  ctx.save();
  ctx.globalCompositeOperation = "source-over";

  if (typeof options?.clipLeftProgress === "number") {
    const bounds = getZoneBounds(zone, width, height);
    if (!bounds || options.clipLeftProgress >= 1) {
      ctx.restore();
      return;
    }
    const progress = Math.max(0, Math.min(1, options.clipLeftProgress));
    const startX = bounds.minX + (bounds.maxX - bounds.minX) * progress;
    ctx.beginPath();
    ctx.rect(startX, 0, width - startX, height);
    ctx.clip();
  }

  buildVectorPath(ctx, zone, width, height);
  ctx.fillStyle = hexToRgba(color, overlayOpacity);
  ctx.fill("nonzero");

  if (!shouldStroke) {
    ctx.restore();
    return;
  }

  buildVectorPath(ctx, zone, width, height);
  ctx.setLineDash([6 * scale, 8 * scale]);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = hexToRgba(color, isCritical ? 0.94 : 0.78);
  ctx.lineWidth = (strokeBoost ? 7.2 : isCritical ? 4.8 : 3.6) * scale;
  ctx.shadowColor = hexToRgba(color, strokeBoost ? 0.9 : isCritical ? 0.65 : 0.35);
  ctx.shadowBlur = (strokeBoost ? 18 : isCritical ? 10 : 6) * scale;
  ctx.stroke();

  ctx.shadowBlur = 0;
  buildVectorPath(ctx, zone, width, height);
  ctx.strokeStyle = strokeBoost
    ? "rgba(255,255,255,0.95)"
    : isCritical
      ? "rgba(255,255,255,0.86)"
      : hexToRgba(color, 0.86);
  ctx.lineWidth = (strokeBoost ? 2.35 : isCritical ? 1.55 : 1.25) * scale;
  ctx.stroke();

  ctx.restore();
}

function midpointPathForPolygon(
  polygon: OverlayPoint[],
  width: number,
  height: number,
): OverlayPoint[] {
  if (polygon.length < 3) return [];

  const w = width - 1;
  const h = height - 1;
  const scaled = polygon.map((point) => ({ x: point.x * w, y: point.y * h }));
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
    const current = points[i];
    const prev = points[i - 1];
    if (!current || !prev) continue;
    length += Math.hypot(current.x - prev.x, current.y - prev.y);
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
  ctx.strokeStyle = hexToRgba(SAFE_ZONE_LINE_COLOR, 0.98);
  ctx.lineWidth = 4.8 * scale;
  ctx.shadowColor = hexToRgba(SAFE_ZONE_LINE_COLOR, 0.66);
  ctx.shadowBlur = 8 * scale;

  for (const polygon of polygons) {
    const guidePoints = midpointPathForPolygon(polygon, width, height);
    if (!shouldDrawSafeZoneGuide(polygon, guidePoints, width, height)) continue;
    const first = guidePoints[0];
    if (!first) continue;

    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < guidePoints.length; i += 1) {
      const point = guidePoints[i];
      if (!point) continue;
      ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255,255,255,0.86)";
    ctx.lineWidth = 1.35 * scale;
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(SAFE_ZONE_LINE_COLOR, 0.98);
    ctx.lineWidth = 4.8 * scale;
    ctx.shadowBlur = 8 * scale;
    drewGuide = true;
  }

  ctx.restore();
  return drewGuide;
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

function findActiveFrame(
  segments: LoadedSegment[],
  timeSeconds: number,
): ActiveFrame | null {
  if (segments.length === 0) return null;
  const clampedTime = Math.max(0, Math.min(timeSeconds, segments.at(-1)?.endTime ?? 0));
  const segment =
    segments.find(
      (item, index) =>
        clampedTime < item.endTime || index === segments.length - 1,
    ) ?? segments[0];
  if (!segment) return null;

  const localTime = Math.max(0, clampedTime - segment.startTime);
  const localFrameIndex = Math.min(
    segment.manifest.frames.length - 1,
    Math.max(
      0,
      Math.round((localTime + OVERLAY_SYNC_LEAD_SECONDS) * segment.manifest.fps),
    ),
  );
  const frame = segment.manifest.frames[localFrameIndex];
  if (!frame) return null;

  return {
    segment,
    frame,
    localFrameIndex,
    globalFrameIndex: segment.startFrame + localFrameIndex,
    timeSeconds: clampedTime,
  };
}

function activeTimelineRule(timeSeconds: number): TimelineRule | null {
  return (
    TIMELINE_RULES.find(
      (rule) => timeSeconds >= rule.start && timeSeconds < rule.end,
    ) ?? null
  );
}

function isInterestClass(config: ClassConfig, rule: TimelineRule | null): boolean {
  if (!rule) return true;
  if (rule.excludeClassIds?.has(config.id)) return false;
  return rule.allInterest || rule.interestClassIds.has(config.id);
}

function warningCueStartTime(cue: WarningCue, activeFrame?: ActiveFrame): number {
  if (typeof cue.start === "number") return cue.start;
  if (typeof cue.startFrameNumber === "number") {
    if (!activeFrame) return Number.NaN;
    if (cue.segmentId && cue.segmentId !== activeFrame.segment.id) {
      return Number.NaN;
    }

    const firstFrameNumber =
      activeFrame.segment.manifest.firstFrameNumber ??
      activeFrame.segment.manifest.frames[0]?.frameNumber ??
      0;
    return (
      activeFrame.segment.startTime +
      (cue.startFrameNumber - firstFrameNumber) / activeFrame.segment.manifest.fps
    );
  }
  if (typeof cue.globalStartSeq === "number") {
    return Math.max(0, (cue.globalStartSeq - 1) / 10);
  }
  return 0;
}

function activeWarningCues(activeFrame: ActiveFrame): WarningCue[] {
  const timeSeconds = activeFrame.timeSeconds;
  return WARNING_CUES.filter(
    (cue) => {
      const start = warningCueStartTime(cue, activeFrame);
      if (!Number.isFinite(start)) return false;
      const end = cue.end ?? start + cue.duration;
      return timeSeconds >= start && timeSeconds < end;
    },
  );
}

function shouldTreatAsPericardium(activeFrame: ActiveFrame, config: ClassConfig): boolean {
  return (
    activeFrame.segment.id === "export_vid1_full" &&
    activeFrame.globalFrameIndex + 1 <= VID1_AURICLES_AS_PERICARDIUM_END_SEQ &&
    [6, 11].includes(config.id)
  );
}

function isInitialGuidanceWindow(activeFrame: ActiveFrame): boolean {
  return (
    activeFrame.segment.id === "export_vid1_full" &&
    activeFrame.globalFrameIndex + 1 <= INITIAL_GUIDANCE_END_SEQ
  );
}

function shouldSuppressInitialGuidanceFill(activeFrame: ActiveFrame, config: ClassConfig): boolean {
  return isInitialGuidanceWindow(activeFrame) && [2, 6, 11].includes(config.id);
}

function shouldSuppressInitialGuidanceStroke(activeFrame: ActiveFrame, config: ClassConfig): boolean {
  return isInitialGuidanceWindow(activeFrame) && config.id === 2;
}

function shouldHideInitialGuidanceClass(activeFrame: ActiveFrame, config: ClassConfig): boolean {
  return isInitialGuidanceWindow(activeFrame) && ![1, 2, 3].includes(config.id);
}

function shouldHideInitialTargetLabel(activeFrame: ActiveFrame, config: ClassConfig): boolean {
  return isInitialGuidanceWindow(activeFrame) && config.id === 5;
}

function shouldHideAorticRootTargetLabel(activeFrame: ActiveFrame, config: ClassConfig): boolean {
  return (
    config.id === 5 &&
    activeFrame.segment.id === "export_vid1_full" &&
    activeFrame.frame.frameNumber >= AORTIC_ROOT_TARGET_START_FRAME &&
    activeFrame.frame.frameNumber <= AORTIC_ROOT_TARGET_END_FRAME
  );
}

function phaseDangerColor(timeSeconds: number, config: ClassConfig): string | null {
  if (timeSeconds < PHASE_DANGER_START || timeSeconds >= PHASE_DANGER_END) {
    return null;
  }
  if (config.id === 17) return "#FF4242";
  if (config.id === 20) return "#FF2FA8";
  if (config.id === 22) return "#FF2F5F";
  if (config.id === SAFE_ZONE_LEFT_ATRIOTOMY_CLASS_ID) return SAFE_ZONE_PHASE_FILL;
  return null;
}

function shouldHideSafeZoneOverlay(timeSeconds: number, config: ClassConfig): boolean {
  return (
    config.id === SAFE_ZONE_LEFT_ATRIOTOMY_CLASS_ID &&
    timeSeconds >= SAFE_ZONE_WIPE_END
  );
}

function shouldBoostDangerPhaseStroke(timeSeconds: number, config: ClassConfig): boolean {
  return (
    timeSeconds >= PHASE_DANGER_START &&
    timeSeconds < PHASE_DANGER_END &&
    [17, 20, 22].includes(config.id)
  );
}

function shouldHideInterestLabel(activeFrame: ActiveFrame, config: ClassConfig): boolean {
  if (
    activeFrame.timeSeconds >= PHASE_DANGER_START &&
    activeFrame.timeSeconds < PHASE_DANGER_END &&
    [17, 22].includes(config.id)
  ) {
    return true;
  }

  return activeWarningCues(activeFrame).some(
    (cue) => cue.triangle !== false && cue.classIds.includes(config.id),
  );
}

function drawWarningTriangle(
  ctx: CanvasRenderingContext2D,
  zone: VectorZone,
  cue: WarningCue,
  activeFrame: ActiveFrame,
  timeSeconds: number,
  width: number,
  height: number,
) {
  const bounds = getZoneBounds(zone, width, height);
  if (!bounds) return;

  const scale = width / 1920;
  const start = warningCueStartTime(cue, activeFrame);
  if (!Number.isFinite(start)) return;
  const elapsed = Math.max(0, timeSeconds - start);
  const blinkDuration = cue.blinkDuration ?? cue.duration;
  const blinking = elapsed < blinkDuration;
  const pulse = blinking
    ? (Math.sin(elapsed * Math.PI * 5.2) + 1) / 2
    : 0.56;
  const progress = Math.max(0, Math.min(1, elapsed / cue.duration));
  const alpha = cue.steadyAfterBlink && !blinking
    ? 0.72
    : (1 - progress * 0.18) * (0.38 + pulse * 0.62);
  const isPhrenicWarning = cue.classIds.includes(1);
  const radius = (28 + (blinking ? pulse * 5 : 0)) * (cue.radiusScale ?? 1) * scale;
  const centerX = bounds.centerX;
  const centerY = bounds.centerY + (cue.offsetYByClassId?.[getConfigForZone(zone)?.id ?? -1] ?? 0) * scale;

  ctx.save();

  buildVectorPath(ctx, zone, width, height);
  const overlayAlpha = cue.triangle === false
    ? 0.08 + alpha * 0.28
    : isPhrenicWarning
      ? 0.18 + alpha * 0.28
      : 0.12 + alpha * 0.16;
  ctx.fillStyle = `rgba(255,30,30,${overlayAlpha})`;
  ctx.shadowColor = `rgba(255,0,0,${isPhrenicWarning ? 0.68 + alpha * 0.32 : 0.48 + alpha * 0.42})`;
  ctx.shadowBlur = (isPhrenicWarning ? 28 + pulse * 24 : 18 + pulse * 18) * scale;
  ctx.fill("nonzero");

  if (cue.triangle === false) {
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(centerX, centerY - radius);
  ctx.lineTo(centerX + radius * 0.92, centerY + radius * 0.72);
  ctx.lineTo(centerX - radius * 0.92, centerY + radius * 0.72);
  ctx.closePath();
  ctx.fillStyle = `rgba(255,30,30,${0.22 + alpha * 0.48})`;
  ctx.fill();
  ctx.lineWidth = 4.4 * scale;
  ctx.strokeStyle = `rgba(255,255,255,${0.58 + alpha * 0.34})`;
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.font = `900 ${34 * scale}px Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = `rgba(255,255,255,${0.72 + alpha * 0.24})`;
  ctx.fillText("!", centerX, centerY + 11 * scale);

  if (cue.label) {
    ctx.font = `900 ${13 * scale}px Arial, sans-serif`;
    const labelWidth = ctx.measureText(cue.label).width + 20 * scale;
    const boxWidth = Math.min(width - 32 * scale, labelWidth);
    const boxHeight = 24 * scale;
    const boxX = Math.max(
      12 * scale,
      Math.min(width - boxWidth - 12 * scale, centerX - boxWidth / 2),
    );
    const boxY = Math.max(
      12 * scale,
      Math.min(height - boxHeight - 12 * scale, centerY + radius + 8 * scale),
    );
    roundedRectPath(ctx, boxX, boxY, boxWidth, boxHeight, 4 * scale);
    ctx.fillStyle = `rgba(44,6,6,${0.72 + alpha * 0.18})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(255,80,80,${0.72 + alpha * 0.24})`;
    ctx.lineWidth = 1.2 * scale;
    ctx.stroke();
    ctx.fillStyle = `rgba(255,245,245,${0.82 + alpha * 0.16})`;
    ctx.fillText(cue.label, boxX + boxWidth / 2, boxY + boxHeight / 2 + 1 * scale);
  }

  ctx.restore();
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

export default function ConsistencyFramePlayer() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const labelAnchorRef = useRef<Map<string, { x: number; y: number }>>(
    new Map(),
  );
  const lastSyncedFrameRef = useRef<string | null>(null);

  const [segments, setSegments] = useState<LoadedSegment[]>([]);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recRafRef = useRef<number>(0);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [useFullLabels, setUseFullLabels] = useState(true);
  const [interestOverlayOpacity, setInterestOverlayOpacity] = useState(
    DEFAULT_INTEREST_OVERLAY_OPACITY,
  );
  const [nonInterestOverlayOpacity, setNonInterestOverlayOpacity] = useState(
    DEFAULT_NON_INTEREST_OVERLAY_OPACITY,
  );

  useEffect(() => {
    let cancelled = false;

    async function loadSegments() {
      const loaded = await Promise.all(
        SEGMENT_DEFINITIONS.map(async (definition) => {
          const [manifest, pointsResponse, labelPositionsResponse] =
            await Promise.all([
              fetch(apiUrl(definition.apiBase, "manifest"), {
                cache: "no-store",
              }).then((response) => {
                if (!response.ok) {
                  throw new Error(`Cannot load ${definition.id} manifest`);
                }
                return response.json() as Promise<ExportManifest>;
              }),
              fetch(apiUrl(definition.apiBase, "points"), {
                cache: "no-store",
              }),
              fetch(apiUrl(definition.apiBase, "label-positions"), {
                cache: "no-store",
              }),
            ]);

          const points = pointsResponse.ok
            ? ((await pointsResponse.json()) as VectorRecord[])
            : [];
          const labelPositions = labelPositionsResponse.ok
            ? ((await labelPositionsResponse.json()) as LabelPositionMap)
            : {};
          const recordMap = new Map<string, VectorRecord>();
          if (Array.isArray(points)) {
            for (const record of points) recordMap.set(record.image, record);
          }

          return {
            ...definition,
            manifest,
            points: Array.isArray(points) ? points : [],
            labelPositions,
            recordMap,
            startTime: 0,
            endTime: 0,
            startFrame: 0,
          };
        }),
      );

      let startTime = 0;
      let startFrame = 0;
      const withOffsets = loaded.map((segment) => {
        const next = {
          ...segment,
          startTime,
          endTime: startTime + segment.manifest.durationSeconds,
          startFrame,
        };
        startTime = next.endTime;
        startFrame += segment.manifest.frameCount;
        return next;
      });

      if (!cancelled) {
        setSegments(withOffsets);
        setCurrentTime(0);
        setError(null);
      }
    }

    loadSegments()
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load consistency player",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const totalDuration = segments.at(-1)?.endTime ?? 0;
  const totalFrames = useMemo(
    () =>
      segments.reduce(
        (sum, segment) => sum + segment.manifest.frameCount,
        0,
      ),
    [segments],
  );
  const active = useMemo(
    () => findActiveFrame(segments, currentTime),
    [currentTime, segments],
  );
  const currentRecord = active
    ? (active.segment.recordMap.get(active.frame.frameFile) ?? null)
    : null;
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
  const currentClassGroups = useMemo(() => {
    const rule = activeTimelineRule(currentTime);
    const interest: ClassConfig[] = [];
    const nonInterest: ClassConfig[] = [];

    for (const item of legendClasses) {
      if (active && shouldTreatAsPericardium(active, item)) continue;
      if (isInterestClass(item, rule)) interest.push(item);
      else nonInterest.push(item);
    }

    return { interest, nonInterest };
  }, [active, currentTime, legendClasses]);

  const renderOverlay = useCallback(
    (targetTime: number) => {
      const canvas = overlayCanvasRef.current;
      const activeFrame = findActiveFrame(segments, targetTime);
      if (!canvas || !activeFrame) return;

      const { segment, frame } = activeFrame;
      const width = segment.manifest.width || VIDEO_WIDTH;
      const height = segment.manifest.height || VIDEO_HEIGHT;

      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.clearRect(0, 0, width, height);
      if (!showOverlay) return;

      const record = segment.recordMap.get(frame.frameFile);
      if (!record) return;

      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      const timelineRule = activeTimelineRule(activeFrame.timeSeconds);
      const warningCues = activeWarningCues(activeFrame);
      const configs: Array<{ zone: VectorZone; config: ClassConfig }> = [];
      for (const zone of record.zones) {
        const config = getConfigForZone(zone);
        if (!config) continue;
        configs.push({ zone, config });
      }

      for (const { zone, config } of configs) {
        if (shouldHideInitialGuidanceClass(activeFrame, config)) {
          continue;
        }

        if (shouldHideSafeZoneOverlay(activeFrame.timeSeconds, config)) {
          continue;
        }

        const treatAsPericardium = shouldTreatAsPericardium(
          activeFrame,
          config,
        );
        const interest = isInterestClass(config, timelineRule);
        const zoneColor = treatAsPericardium
          ? (CLASS_BY_ID.get(2)?.color ?? config.color)
          : (phaseDangerColor(activeFrame.timeSeconds, config) ?? config.color);
        const clipLeftProgress =
          config.id === SAFE_ZONE_LEFT_ATRIOTOMY_CLASS_ID &&
          activeFrame.timeSeconds >= SAFE_ZONE_WIPE_START &&
          activeFrame.timeSeconds < SAFE_ZONE_WIPE_END
            ? (activeFrame.timeSeconds - SAFE_ZONE_WIPE_START) /
              (SAFE_ZONE_WIPE_END - SAFE_ZONE_WIPE_START)
            : undefined;

        drawZone(
          ctx,
          zone,
          config,
          width,
          height,
          shouldSuppressInitialGuidanceFill(activeFrame, config)
            ? 0
            : interest
              ? interestOverlayOpacity
            : nonInterestOverlayOpacity,
          {
            color: zoneColor,
            stroke: !shouldSuppressInitialGuidanceStroke(activeFrame, config),
            strokeBoost: shouldBoostDangerPhaseStroke(activeFrame.timeSeconds, config),
            clipLeftProgress,
          },
        );
      }

      for (const cue of warningCues) {
        for (const classId of cue.classIds) {
          const warningZone = configs.find(({ config }) => config.id === classId)?.zone;
          if (warningZone) {
            drawWarningTriangle(
              ctx,
              warningZone,
              cue,
              activeFrame,
              activeFrame.timeSeconds,
              width,
              height,
            );
          }
        }
      }

      let hideSafeZoneLabel = false;
      if (
        segment.id === "export_vid2_p2" &&
        activeFrame.timeSeconds >= PHASE_DANGER_START &&
        activeFrame.timeSeconds < SAFE_ZONE_WIPE_START
      ) {
        for (const { zone, config } of configs) {
          if (config.id !== SAFE_ZONE_LEFT_ATRIOTOMY_CLASS_ID) continue;
          hideSafeZoneLabel =
            drawSafeZoneGuide(ctx, zone, width, height) || hideSafeZoneLabel;
        }
      }
      if (
        activeFrame.timeSeconds >= PHASE_DANGER_START &&
        activeFrame.timeSeconds < PHASE_DANGER_END
      ) {
        hideSafeZoneLabel = true;
      }

      if (showLabels) {
        const drawnRects: LabelRect[] = [];
        const sorted = [...configs].sort((a, b) => {
          const priority = (config: ClassConfig) => {
            if (config.role === "target") return 4;
            if (
              config.role === "danger" ||
              config.role === "caution" ||
              config.role === "avoid"
            ) {
              return 3;
            }
            if (config.role === "tool") return 2;
            return 1;
          };
          return priority(a.config) - priority(b.config);
        });

        for (const { zone, config } of sorted) {
          if (shouldHideInitialGuidanceClass(activeFrame, config)) {
            continue;
          }

          if (shouldHideSafeZoneOverlay(activeFrame.timeSeconds, config)) {
            continue;
          }

          const interest = isInterestClass(config, timelineRule);
          if (!interest) continue;
          if (isInitialGuidanceWindow(activeFrame) && config.id === 2) continue;
          if (shouldTreatAsPericardium(activeFrame, config)) continue;
          if (shouldHideInitialTargetLabel(activeFrame, config)) continue;
          if (shouldHideAorticRootTargetLabel(activeFrame, config)) continue;
          if (shouldHideInterestLabel(activeFrame, config)) {
            continue;
          }
          if (
            hideSafeZoneLabel &&
            config.id === SAFE_ZONE_LEFT_ATRIOTOMY_CLASS_ID
          ) {
            continue;
          }

          const precomputed = getPrecomputedAnchor(
            segment.labelPositions,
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
            `${segment.id}:${config.id}`,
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
      interestOverlayOpacity,
      nonInterestOverlayOpacity,
      segments,
      showLabels,
      showOverlay,
      useFullLabels,
    ],
  );

  useEffect(() => {
    if (segments.length === 0) return;
    renderOverlay(currentTime);
  }, [currentTime, renderOverlay, segments.length]);

  useEffect(() => {
    if (segments.length === 0) return;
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
      const activeFrame = findActiveFrame(segments, mediaTime);
      const key = activeFrame
        ? `${activeFrame.segment.id}:${activeFrame.localFrameIndex}`
        : String(mediaTime);
      if (lastSyncedFrameRef.current === key) return;
      lastSyncedFrameRef.current = key;
      setCurrentTime((current) =>
        Math.abs(current - mediaTime) < 0.001 ? current : mediaTime,
      );
    };

    if (typeof videoWithFrameCallback.requestVideoFrameCallback === "function") {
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
  }, [segments]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || playing) return;
    if (Math.abs(video.currentTime - currentTime) > 0.075) {
      video.currentTime = currentTime;
    }
  }, [currentTime, playing]);

  const seekToTime = useCallback(
    (nextTime: number) => {
      const clampedTime = Math.min(totalDuration, Math.max(0, nextTime));
      const video = videoRef.current;
      if (video) {
        video.pause();
        video.currentTime = clampedTime;
      }
      lastSyncedFrameRef.current = null;
      setPlaying(false);
      setCurrentTime(clampedTime);
      renderOverlay(clampedTime);
    },
    [renderOverlay, totalDuration],
  );

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play();
    else video.pause();
  }, []);

  const startRecording = useCallback(() => {
    const video = videoRef.current;
    const overlay = overlayCanvasRef.current;
    if (!video) return;

    const composite = document.createElement("canvas");
    composite.width = video.videoWidth || 1920;
    composite.height = video.videoHeight || 1080;
    const ctx = composite.getContext("2d")!;

    const draw = () => {
      ctx.drawImage(video, 0, 0, composite.width, composite.height);
      if (overlay?.width) ctx.drawImage(overlay, 0, 0, composite.width, composite.height);
      recRafRef.current = requestAnimationFrame(draw);
    };
    recRafRef.current = requestAnimationFrame(draw);

    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : "video/webm";
    const recorder = new MediaRecorder(composite.captureStream(30), {
      mimeType,
      videoBitsPerSecond: 12_000_000,
    });
    recChunksRef.current = [];
    recorder.ondataavailable = (e) => { if (e.data.size > 0) recChunksRef.current.push(e.data); };
    recorder.onstop = () => {
      cancelAnimationFrame(recRafRef.current);
      const blob = new Blob(recChunksRef.current, { type: mimeType });
      const a = Object.assign(document.createElement("a"), {
        href: URL.createObjectURL(blob),
        download: `surgical_export_${Date.now()}.webm`,
      });
      a.click();
      URL.revokeObjectURL(a.href);
      setRecording(false);
    };
    recorderRef.current = recorder;
    recorder.start(200);
    setRecording(true);
  }, []);

  const stopRecording = useCallback(() => {
    recorderRef.current?.stop();
  }, []);

  if (loading) {
    return (
      <main className="flex h-screen items-center justify-center bg-black text-zinc-500">
        Loading consistency video...
      </main>
    );
  }

  if (error || segments.length === 0 || !active) {
    return (
      <main className="flex h-screen items-center justify-center bg-black text-red-300">
        {error ?? "Consistency player has no frames"}
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-black text-zinc-100">
      <header className="flex h-12 items-center justify-between border-b border-white/[0.06] bg-[#050b11]/95 px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded border border-cyan-300/20 bg-cyan-300/10 text-xs font-semibold text-cyan-100">
            C
          </div>
          <div>
            <div className="text-sm font-semibold">
              consistency surgical frame player
            </div>
            <div className="text-[10px] uppercase tracking-[0.16em] text-zinc-500">
              {active.segment.label} · {active.segment.manifest.fps} fps source ·{" "}
              {active.segment.manifest.width}x{active.segment.manifest.height}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={recording ? stopRecording : startRecording}
            className={`flex items-center gap-1.5 rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              recording
                ? "border-red-400/40 bg-red-400/15 text-red-300 hover:bg-red-400/25"
                : "border-white/10 bg-white/[0.04] text-zinc-400 hover:border-red-400/30 hover:bg-red-400/10 hover:text-red-300"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${recording ? "animate-pulse bg-red-400" : "bg-zinc-600"}`}
            />
            {recording ? "STOP" : "REC"}
          </button>
          <div className="text-xs tabular-nums text-zinc-400">
            {formatTime(currentTime)} / {formatTime(totalDuration)}
          </div>
        </div>
      </header>

      <section className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-black p-2">
          <div
            className="relative aspect-video max-h-full max-w-full bg-black shadow-[0_0_0_1px_rgba(255,255,255,0.08)]"
            style={{ width: "min(100%, calc(177.777777vh - 16rem))" }}
          >
            <video
              ref={videoRef}
              src="/api/export-consistency?type=proxy"
              aria-label="consistency surgical video"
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
            <NextPhasePredictionHUD
              currentTime={currentTime}
              transitions={ALL_TRANSITIONS}
            />

            <ConsistencyGuidanceLayer
              activeFrame={
                active
                  ? {
                      segmentId: active.segment.id,
                      globalFrameIndex: active.globalFrameIndex,
                      localFrameIndex: active.localFrameIndex,
                      timeSeconds: active.timeSeconds,
                      frameNumber: active.frame.frameNumber,
                    }
                  : null
              }
              record={currentRecord}
              width={active.segment.manifest.width}
              height={active.segment.manifest.height}
            />

          </div>
        </div>

        <aside className="flex w-64 flex-col gap-2 border-l border-white/[0.08] bg-[#050910]/95 p-2">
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
            label="FL"
            title="Full labels"
            active={useFullLabels}
            onClick={() => setUseFullLabels((value) => !value)}
          />

          <div className="mt-2 rounded border border-white/[0.08] bg-white/[0.035] px-2 py-2">
            <div className="text-center text-[9px] uppercase tracking-[0.12em] text-zinc-500">
              Alpha
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="min-w-0 text-[9px] uppercase tracking-[0.08em] text-zinc-500">
                Interest
                <input
                  title="Interest alpha"
                  type="number"
                  min={0}
                  max={0.8}
                  step={0.01}
                  value={interestOverlayOpacity}
                  onChange={(event) =>
                    setInterestOverlayOpacity(
                      clampAlpha(
                        Number(event.target.value),
                        DEFAULT_INTEREST_OVERLAY_OPACITY,
                      ),
                    )
                  }
                  className="mt-1 h-7 w-full rounded border border-white/[0.08] bg-black/35 px-2 text-xs font-semibold tabular-nums text-zinc-100 outline-none focus:border-cyan-300/35"
                />
              </label>
              <label className="min-w-0 text-[9px] uppercase tracking-[0.08em] text-zinc-500">
                Non
                <input
                  title="Non-interest alpha"
                  type="number"
                  min={0}
                  max={0.8}
                  step={0.01}
                  value={nonInterestOverlayOpacity}
                  onChange={(event) =>
                    setNonInterestOverlayOpacity(
                      clampAlpha(
                        Number(event.target.value),
                        DEFAULT_NON_INTEREST_OVERLAY_OPACITY,
                      ),
                    )
                  }
                  className="mt-1 h-7 w-full rounded border border-white/[0.08] bg-black/35 px-2 text-xs font-semibold tabular-nums text-zinc-100 outline-none focus:border-cyan-300/35"
                />
              </label>
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-hidden">
            <div className="rounded border border-emerald-300/15 bg-emerald-300/[0.035] px-2 py-2">
              <div className="mb-1 flex items-center justify-between text-[9px] uppercase tracking-[0.12em] text-emerald-100/70">
                <span>Interest</span>
                <span>{currentClassGroups.interest.length}</span>
              </div>
              <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                {currentClassGroups.interest.map((item) => (
                  <div
                    key={item.id}
                    className="flex min-w-0 items-center gap-1.5 text-[10px] text-zinc-200"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-sm"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="truncate">{item.label}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded border border-white/[0.08] bg-white/[0.025] px-2 py-2">
              <div className="mb-1 flex items-center justify-between text-[9px] uppercase tracking-[0.12em] text-zinc-500">
                <span>Non Interest</span>
                <span>{currentClassGroups.nonInterest.length}</span>
              </div>
              <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                {currentClassGroups.nonInterest.map((item) => (
                  <div
                    key={item.id}
                    className="flex min-w-0 items-center gap-1.5 text-[10px] text-zinc-500"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-sm opacity-70"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="truncate">{item.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2 text-center">
            <div className="rounded border border-white/[0.08] bg-white/[0.035] px-2 py-2">
              <div className="text-[9px] uppercase tracking-[0.12em] text-zinc-500">
                Segment
              </div>
              <div className="text-[10px] font-semibold tabular-nums">
                {active.segment.label}
              </div>
            </div>
            <div className="rounded border border-white/[0.08] bg-white/[0.035] px-2 py-2">
              <div className="text-[9px] uppercase tracking-[0.12em] text-zinc-500">
                Seq
              </div>
              <div className="text-xs font-semibold tabular-nums">
                {active.localFrameIndex + 1}/{active.segment.manifest.frameCount}
              </div>
            </div>
            <div className="rounded border border-white/[0.08] bg-white/[0.035] px-2 py-2">
              <div className="text-[9px] uppercase tracking-[0.12em] text-zinc-500">
                Total
              </div>
              <div className="text-xs font-semibold tabular-nums">
                {active.globalFrameIndex + 1}/{totalFrames}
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
            max={totalDuration}
            step={0.05}
            value={Math.min(currentTime, totalDuration)}
            onChange={(event) => seekToTime(Number(event.target.value))}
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
