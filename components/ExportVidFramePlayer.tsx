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
  { id: 1, label: "Phrenic nerve", short: "PN", color: "#FF1E00", role: "danger" },
  { id: 2, label: "Pericardium", short: "PC", color: "#00E000", role: "context" },
  { id: 3, label: "Epicardial adipose tissue", short: "EAT", color: "#FFA500", role: "context" },
  { id: 4, label: "Epicardial fat on aortic", short: "EF", color: "#D4D700", role: "avoid" },
  { id: 5, label: "Aortic root", short: "AR", color: "#28D84A", role: "target" },
  { id: 6, label: "Auricles", short: "RA", color: "#D070FF", role: "danger" },
  { id: 7, label: "Pericardium boundary", short: "PB", color: "#A8A0FF", role: "avoid" },
  { id: 8, label: "Needle holders", short: "NH", color: "#A8F0FF", role: "tool" },
  { id: 9, label: "Cardioplegia cannula", short: "CC", color: "#D8A0FF", role: "tool" },
  { id: 10, label: "Surgical pledget", short: "SP", color: "#0097A7", role: "tool" },
  { id: 11, label: "Electrocautery", short: "EC", color: "#C8A000", role: "tool" },
  { id: 12, label: "Chitwood aortic cross-clamp", short: "CA", color: "#4169E1", role: "tool" },
  { id: 13, label: "Left suction tube", short: "LS", color: "#FF5A00", role: "tool" },
  { id: 14, label: "Snare tubing", short: "ST", color: "#FFD27F", role: "tool" },
  { id: 15, label: "Right ventricle", short: "RV", color: "#FF6A5C", role: "danger" },
  { id: 16, label: "Long forceps", short: "LF", color: "#5A5A5A", role: "tool" },
];

const CLASS_BY_ID = new Map(CLASS_CONFIGS.map((item) => [item.id, item]));
const INLINE_LABEL_IDS = new Set([1, 2, 7]);
const TOOL_CLASS_IDS = new Set(CLASS_CONFIGS.filter((item) => item.role === "tool").map((item) => item.id));

type PhaseOverlayRule = {
  startFrameNumber: number;
  endFrameNumber: number;
  startSeq: number;
  endSeq: number;
  interestClassIds: Set<number>;
  // Optional normalized coordinate used for target/guidance HUD placement.
  targetPoint?: OverlayPoint;
  // Optional class id used to place a dynamic target reticle on a segmented class.
  targetClassId?: number;
  guidanceAnchorPoint?: OverlayPoint;
  showTargetPoint?: boolean;
  guidanceTitle?: string;
  guidancePanelOffset?: number;
  // Change these values later if the target/guidance should appear only in
  // a smaller window inside the phase. Seq is 1-based in the UI.
  targetVisibleStartSeq?: number;
  targetVisibleEndSeq?: number;
  targetVisibleStartFrameNumber?: number;
  targetVisibleEndFrameNumber?: number;
  guidance: string;
};

const PHASE_OVERLAY_RULES: PhaseOverlayRule[] = [
  // CHANGE 1 — seq 1-51 / frame 2450-2500
  // Interest: Pericardium + all tools + Pericardium boundary + Phrenic nerve.
  {
    startFrameNumber: 2450,
    endFrameNumber: 2500,
    startSeq: 1,
    endSeq: 51,
    interestClassIds: new Set([1, 2, 7, ...TOOL_CLASS_IDS]),
    // Target point = pericardium cutting point near the tool tip / pericardium boundary.
    // Stored as normalized video coordinates so it stays stable with object-cover scaling.
    targetPoint: { x: 0.559, y: 0.493 },
    showTargetPoint: true,
    guidanceTitle: "GUIDANCE",
    guidancePanelOffset: 132,
    // Target point visibility limiter. Seq 35 / frame 2484 will be OFF.
    targetVisibleStartSeq: 1,
    targetVisibleEndSeq: 34,
    targetVisibleStartFrameNumber: 2450,
    targetVisibleEndFrameNumber: 2483,
    guidance: "",
  },

  // CHANGE 2 — seq 52-201 / frame 2501-2650
  // Interest: Pericardium boundary + Phrenic nerve + Long forceps + Electrocautery.
  // I stop this at seq 201 so CHANGE 3 can start cleanly at seq 202 without overlap.
  {
    startFrameNumber: 2501,
    endFrameNumber: 2650,
    startSeq: 52,
    endSeq: 201,
    interestClassIds: new Set([1, 7, 11, 16]),
    // Anchor near the electrocautery tip/adipose-contact area. Adjust these two
    // numbers if the arrow needs to move slightly on the real frame.
    guidanceAnchorPoint: { x: 0.6, y: 0.350 },
    showTargetPoint: false,
    guidanceTitle: "SUCTION GUIDANCE",
    guidancePanelOffset: 190,
    targetVisibleStartSeq: 52,
    targetVisibleEndSeq: 101,
    targetVisibleStartFrameNumber: 2501,
    targetVisibleEndFrameNumber: 2550,
    guidance: "",
  },

  // CHANGE 3 — seq 202-245 / frame 2651-2694
  // Interest: Pericardium boundary + Phrenic nerve + Long forceps.
  // No target/guidance is attached here; this rule only changes interest vs non-interest.
  {
    startFrameNumber: 2651,
    endFrameNumber: 2694,
    startSeq: 202,
    endSeq: 245,
    interestClassIds: new Set([1, 7, 16]),
    showTargetPoint: false,
    guidance: "",
  },

  // CHANGE 4 — seq 280-1334 / frame 2729-3783
  // Interest: Pericardium boundary + Phrenic nerve + Long forceps + Needle holders.
  // No guidance is attached here; guidance can be edited/added later.
  {
    startFrameNumber: 2729,
    endFrameNumber: 3783,
    startSeq: 280,
    endSeq: 1334,
    interestClassIds: new Set([1, 7, 8, 16]),
    showTargetPoint: false,
    guidance: "",
  },

  // CHANGE 5 — seq 1335 onward / frame 3784 onward
  // Interest: Long forceps + Needle holders + Epicardial fat on aortic +
  // Aortic root + Auricles + Right ventricle.
  {
    startFrameNumber: 3784,
    endFrameNumber: 999999,
    startSeq: 1325,
    endSeq: 999999,
    interestClassIds: new Set([4, 5, 6, 8, 15, 16]),
    // Draw the target reticle dynamically on the Aortic root segmentation.
    targetClassId: 5,
    showTargetPoint: true,
    guidance: "",
  },
];


type WarningOverlayRule = {
  startFrameNumber: number;
  endFrameNumber: number;
  startSeq: number;
  endSeq: number;
  classId: number;
  label: string;
};

const WARNING_OVERLAY_RULES: WarningOverlayRule[] = [
  // WARNING 1 — seq 500-614 / frame 2949-3063
  // Purpose: make the Phrenic nerve region blink/glow so the operator keeps distance.
  {
    startFrameNumber: 2949,
    endFrameNumber: 3063,
    startSeq: 444,
    endSeq: 770,
    classId: 1,
    label: "AVOID PHRENIC NERVE",
  },
];

type SutureHintRule = {
  startFrameNumber: number;
  endFrameNumber: number;
  startSeq: number;
  endSeq: number;
};

type SutureAnchor = OverlayPoint & {
  label: string;
  color: string;
  index: number;
};

const SUTURE_HINT_RULES: SutureHintRule[] = [
  {
    startFrameNumber: 2893,
    endFrameNumber: 3212,
    startSeq: 444,
    endSeq: 770,
  },
];

const SUTURE_HINT_STYLE = {
  startLabel: "START",
  middleLabel: "MID",
  endLabel: "END",
  color: "#22c55e",
  outerRingRadius: 31,
  innerCircleRadius: 16,
  outerRingOpacity: 0.7,
  badgeBackgroundOpacity: 0.85,
  badgeFontSize: 11,
  connectLineWidth: 4.2,
  connectLineOpacity: 0.6,
  pulseHz: 1.5,
};

const VIDEO_WIDTH = 1920;
const VIDEO_HEIGHT = 1080;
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
  void role;
  return baseOpacity;
}

function zoneAppearance(config: ClassConfig, scale: number, emphasized = true) {
  return {
    dash: [6 * scale, 8 * scale] as [number, number],
    // During a phase, non-interest regions still remain visible with their
    // original overlay language, but with a slightly lower visual priority.
    glowColor: hexToRgba(config.color, emphasized ? 0.94 : 0.64),
    coreColor: emphasized ? "rgba(255,255,255,0.92)" : hexToRgba(config.color, 0.72),
    glowWidth: emphasized ? 4.9 * scale : 3.6 * scale,
    coreWidth: emphasized ? 2 * scale : 1.5 * scale,
    shadowBlur: emphasized ? 10 * scale : 4 * scale,
  };
}

function getActivePhaseRule(frame: ExportFrame | null | undefined): PhaseOverlayRule | null {
  if (!frame) return null;
  const seq = frame.sequenceIndex + 1;

  return PHASE_OVERLAY_RULES.find((rule) => {
    if (frame.frameNumber >= rule.startFrameNumber && frame.frameNumber <= rule.endFrameNumber) return true;
    return seq >= rule.startSeq && seq <= rule.endSeq;
  }) ?? null;
}


function getActiveWarningRule(frame: ExportFrame | null | undefined): WarningOverlayRule | null {
  if (!frame) return null;
  const seq = frame.sequenceIndex + 1;

  return WARNING_OVERLAY_RULES.find((rule) => {
    if (frame.frameNumber >= rule.startFrameNumber && frame.frameNumber <= rule.endFrameNumber) return true;
    return seq >= rule.startSeq && seq <= rule.endSeq;
  }) ?? null;
}

function getActiveSutureHintRule(frame: ExportFrame | null | undefined): SutureHintRule | null {
  if (!frame) return null;
  const seq = frame.sequenceIndex + 1;

  return SUTURE_HINT_RULES.find((rule) => {
    if (frame.frameNumber >= rule.startFrameNumber && frame.frameNumber <= rule.endFrameNumber) return true;
    return seq >= rule.startSeq && seq <= rule.endSeq;
  }) ?? null;
}

function isClassInterest(config: ClassConfig, phaseRule: PhaseOverlayRule | null): boolean {
  if (!phaseRule) return true;
  return phaseRule.interestClassIds.has(config.id);
}

function shouldFillClass(config: ClassConfig, phaseRule: PhaseOverlayRule | null): boolean {
  void config;
  void phaseRule;
  return true;
}

function phaseFillOpacity(
  config: ClassConfig,
  phaseRule: PhaseOverlayRule | null,
  interestOpacity: number,
  nonInterestOpacity: number,
): number {
  const baseOpacity = !phaseRule || isClassInterest(config, phaseRule)
    ? interestOpacity
    : nonInterestOpacity;
  return roleFillOpacity(config.role, baseOpacity);
}

function isTargetPointVisible(phaseRule: PhaseOverlayRule, frame: ExportFrame): boolean {
  const seq = frame.sequenceIndex + 1;
  const startSeq = phaseRule.targetVisibleStartSeq ?? phaseRule.startSeq;
  const endSeq = phaseRule.targetVisibleEndSeq ?? phaseRule.endSeq;
  const startFrame = phaseRule.targetVisibleStartFrameNumber ?? phaseRule.startFrameNumber;
  const endFrame = phaseRule.targetVisibleEndFrameNumber ?? phaseRule.endFrameNumber;

  return seq >= startSeq
    && seq <= endSeq
    && frame.frameNumber >= startFrame
    && frame.frameNumber <= endFrame;
}

function targetPointProgress(phaseRule: PhaseOverlayRule, frame: ExportFrame): number {
  const seq = frame.sequenceIndex + 1;
  const startSeq = phaseRule.targetVisibleStartSeq ?? phaseRule.startSeq;
  const endSeq = phaseRule.targetVisibleEndSeq ?? phaseRule.endSeq;
  const denom = Math.max(1, endSeq - startSeq);
  return Math.min(1, Math.max(0, (seq - startSeq) / denom));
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
  emphasized = true,
) {
  const scale = width / 1920;
  const appearance = zoneAppearance(config, scale, emphasized);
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

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !current) {
      current = next;
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines;
}

function drawTargetPointBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  frameIndex: number,
  guidanceProgress: number,
  guidance: string,
  canvasWidth: number,
  canvasHeight: number,
  options?: {
    showTargetPoint?: boolean;
    title?: string;
    panelOffset?: number;
  },
) {
  const pulse = (Math.sin(frameIndex * 0.28) + 1) / 2;
  const greenSoft = "rgba(34,197,94,0.78)";
  const greenGlow = "rgba(34,197,94,0.50)";
  const cyanSoft = "rgba(103,232,249,0.72)";
  const showTargetPoint = options?.showTargetPoint ?? true;
  const title = options?.title ?? "GUIDANCE";
  const markerRadius = (showTargetPoint ? 22 : 8) * scale;
  const pulseRadius = (showTargetPoint ? 36 + pulse * 10 : 13 + pulse * 4) * scale;
  const panelWidth = 595 * scale;
  const panelHeight = 86 * scale;
  const panelGap = (options?.panelOffset ?? 132) * scale;
  const panelRadius = 15 * scale;

  // Guidance HUD animation: fade in quickly, drift upward, then fade out near
  // the end of the target-visible window. The marker itself stays visible
  // while the target window is active.
  const progress = Math.min(1, Math.max(0, guidanceProgress));
  const entrance = 1 - Math.pow(1 - Math.min(1, progress / 0.20), 3);
  const fadeOut = progress < 0.72 ? 1 : Math.max(0, 1 - (progress - 0.72) / 0.28);
  const guidanceAlpha = Math.max(0, Math.min(1, entrance * fadeOut));
  const riseOffset = ((1 - entrance) * 24 - progress * 28) * scale;

  const preferredPanelX = x + panelGap;
  const panelX = Math.min(Math.max(20 * scale, preferredPanelX), canvasWidth - panelWidth - 24 * scale);
  const panelYBase = Math.min(
    Math.max(24 * scale, y - panelHeight * 0.50),
    canvasHeight - panelHeight - 24 * scale,
  );
  const panelY = panelYBase + riseOffset;
  const leaderEndX = panelX - 12 * scale;
  const leaderEndY = panelY + panelHeight * 0.52;

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  if (showTargetPoint) {
    // Green cutting target marker.
    ctx.shadowColor = greenGlow;
    ctx.shadowBlur = 13 * scale;
    ctx.strokeStyle = `rgba(34,197,94,${0.44 + pulse * 0.24})`;
    ctx.lineWidth = 2.2 * scale;
    ctx.beginPath();
    ctx.arc(x, y, pulseRadius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.shadowBlur = 9 * scale;
    ctx.fillStyle = "rgba(20,160,82,0.92)";
    ctx.strokeStyle = "rgba(220,252,231,0.96)";
    ctx.lineWidth = 2 * scale;
    ctx.beginPath();
    ctx.arc(x, y, markerRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(220,252,231,0.92)";
    ctx.lineWidth = 1.45 * scale;
    ctx.beginPath();
    ctx.moveTo(x - 32 * scale, y);
    ctx.lineTo(x - 10 * scale, y);
    ctx.moveTo(x + 10 * scale, y);
    ctx.lineTo(x + 32 * scale, y);
    ctx.moveTo(x, y - 32 * scale);
    ctx.lineTo(x, y - 10 * scale);
    ctx.moveTo(x, y + 10 * scale);
    ctx.lineTo(x, y + 32 * scale);
    ctx.stroke();

    // Small target tag just above-left of the dot.
    const tagText = "TARGET POINT";
    ctx.font = `800 ${14 * scale}px Arial, sans-serif`;
    const tagWidth = ctx.measureText(tagText).width + 18 * scale;
    const tagHeight = 24 * scale;
    const tagX = Math.max(12 * scale, x - tagWidth - 14 * scale);
    const tagY = Math.max(12 * scale, y - tagHeight - 16 * scale);
    roundedRectPath(ctx, tagX, tagY, tagWidth, tagHeight, 8 * scale);
    ctx.fillStyle = "rgba(6,20,16,0.58)";
    ctx.fill();
    ctx.strokeStyle = "rgba(34,197,94,0.44)";
    ctx.lineWidth = 1 * scale;
    ctx.stroke();
    ctx.fillStyle = "rgba(220,252,231,0.94)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(tagText, tagX + tagWidth / 2, tagY + tagHeight / 2 + 0.5 * scale);
  } else {
    // Guidance-only anchor: small, non-intrusive dot at the area being referenced.
    ctx.shadowColor = "rgba(103,232,249,0.55)";
    ctx.shadowBlur = 10 * scale;
    ctx.fillStyle = "rgba(103,232,249,0.52)";
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1.5 * scale;
    ctx.beginPath();
    ctx.arc(x, y, markerRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // Guidance leader line and card fade out smoothly near the end of the window.
  // If guidance is empty, keep only the target point / anchor marker.
  if (guidance.trim() && guidanceAlpha > 0.02) {
    ctx.save();
    ctx.globalAlpha = guidanceAlpha;

  const gradient = ctx.createLinearGradient(x + markerRadius, y, leaderEndX, leaderEndY);
  gradient.addColorStop(0, greenSoft);
  gradient.addColorStop(1, cyanSoft);
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 2 * scale;
  ctx.shadowColor = "rgba(34,197,94,0.26)";
  ctx.shadowBlur = 10 * scale;
  ctx.globalAlpha *= 0.68 + 0.32 * entrance;
  ctx.beginPath();
  ctx.moveTo(x + markerRadius + 5 * scale, y);
  ctx.bezierCurveTo(
    x + 52 * scale,
    y - 10 * scale,
    leaderEndX - 42 * scale,
    leaderEndY,
    leaderEndX,
    leaderEndY,
  );
  ctx.stroke();

  // Tech-style guidance card placed farther to the right to avoid crowding
  // the target point and the active cutting zone.
  ctx.shadowColor = "rgba(0,0,0,0.44)";
  ctx.shadowBlur = 16 * scale;
  roundedRectPath(ctx, panelX, panelY, panelWidth, panelHeight, panelRadius);
  ctx.fillStyle = `rgba(5,12,18,${0.28 + 0.10 * entrance})`;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = `rgba(103,232,249,${0.24 + 0.18 * entrance})`;
  ctx.lineWidth = 1.35 * scale;
  ctx.stroke();

  // Accent rail and tiny status dot.
  ctx.fillStyle = "rgba(34,197,94,0.92)";
  roundedRectPath(ctx, panelX + 12 * scale, panelY + 14 * scale, 4 * scale, panelHeight - 28 * scale, 3 * scale);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(panelX + 30 * scale, panelY + 24 * scale, 4.2 * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "rgba(125,249,166,0.95)";
  ctx.font = `800 ${12 * scale}px Arial, sans-serif`;
  ctx.fillText(title, panelX + 42 * scale, panelY + 28 * scale);

  ctx.fillStyle = "rgba(255,255,255,0.93)";
  ctx.font = `600 ${17 * scale}px Arial, sans-serif`;
  const lines = wrapCanvasText(ctx, guidance, panelWidth - 64 * scale).slice(0, 2);
  lines.forEach((line, index) => {
    ctx.fillText(line, panelX + 42 * scale, panelY + (51 + index * 21) * scale);
  });

    ctx.restore();
  }

  ctx.globalAlpha = 1;
  ctx.restore();
}

function canonicalLabel(config: ClassConfig): string {
  if (config.id === 11) return "Electrocautery";
  return config.label;
}

function displayLabel(config: ClassConfig, fullLabel: boolean): string {
  if (fullLabel) return canonicalLabel(config);
  if (config.id === 6) return "Right atrium";
  if (config.role === "tool" || config.role === "context") return config.short;
  return canonicalLabel(config);
}

function shouldDrawInlineLabel(
  config: ClassConfig,
  curatedLabels: boolean,
  phaseRule: PhaseOverlayRule | null = null,
): boolean {
  if (!curatedLabels) return true;
  // During an annotated phase, every interest class should have an inline label.
  // Non-interest classes remain in the legend.
  if (phaseRule && isClassInterest(config, phaseRule)) return true;
  return INLINE_LABEL_IDS.has(config.id) || config.role === "tool";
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
  fullLabel: boolean,
) {
  const label = displayLabel(config, fullLabel);
  const fontSize = 16;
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
  ctx.lineWidth = 1.4;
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

function normalizeLabelName(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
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


function getVectorZoneBounds(
  zone: VectorZone,
  width: number,
  height: number,
): { minX: number; minY: number; maxX: number; maxY: number; centerX: number; centerY: number } | null {
  const polygons = normalizeVectorPolygons(zone.points);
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

function getPointBounds(points: OverlayPoint[]) {
  return points.reduce(
    (bounds, point) => ({
      minX: Math.min(bounds.minX, point.x),
      minY: Math.min(bounds.minY, point.y),
      maxX: Math.max(bounds.maxX, point.x),
      maxY: Math.max(bounds.maxY, point.y),
    }),
    {
      minX: Number.POSITIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
    },
  );
}

function pickLowerSutureBoundary(polygons: OverlayPoint[][]): OverlayPoint[] {
  const candidates = polygons
    .map((polygon) => {
      const bounds = getPointBounds(polygon);
      const width = bounds.maxX - bounds.minX;
      return {
        polygon,
        width,
        score: bounds.maxY + width * 0.15,
      };
    })
    .filter((item) => item.polygon.length >= 3 && item.width > 0.15)
    .sort((a, b) => b.score - a.score);

  return candidates[0]?.polygon ?? polygons[0] ?? [];
}

function pickLowerEnvelopePoint(points: OverlayPoint[], targetX: number): OverlayPoint {
  let window = points.filter((point) => Math.abs(point.x - targetX) <= 0.035);
  if (window.length < 4) {
    window = points
      .slice()
      .sort((a, b) => Math.abs(a.x - targetX) - Math.abs(b.x - targetX))
      .slice(0, 12);
  }
  return window.reduce((lowest, point) => (point.y > lowest.y ? point : lowest), window[0]);
}

function pickRightSutureAttachmentPoint(points: OverlayPoint[], bounds: ReturnType<typeof getPointBounds>): OverlayPoint {
  const span = Math.max(0.001, bounds.maxX - bounds.minX);
  const height = Math.max(0.001, bounds.maxY - bounds.minY);
  const target = {
    x: bounds.minX + span * 0.93,
    y: bounds.minY + height * 0.78,
  };

  return points.reduce((best, point) => {
    const bestScore = Math.hypot(best.x - target.x, best.y - target.y);
    const pointScore = Math.hypot(point.x - target.x, point.y - target.y);
    return pointScore < bestScore ? point : best;
  }, points[0]);
}

function extractSutureAnchorsFromBoundary(points: OverlayPoint[]): SutureAnchor[] {
  if (!points.length) return [];

  if (points.length === 1) {
    const point = points[0];
    return [
      { ...point, label: SUTURE_HINT_STYLE.startLabel, color: SUTURE_HINT_STYLE.color, index: 0 },
      { ...point, label: SUTURE_HINT_STYLE.middleLabel, color: SUTURE_HINT_STYLE.color, index: 1 },
      { ...point, label: SUTURE_HINT_STYLE.endLabel, color: SUTURE_HINT_STYLE.color, index: 2 },
    ];
  }

  if (points.length === 2) {
    return [
      { ...points[0], label: SUTURE_HINT_STYLE.startLabel, color: SUTURE_HINT_STYLE.color, index: 0 },
      { ...points[0], label: SUTURE_HINT_STYLE.middleLabel, color: SUTURE_HINT_STYLE.color, index: 1 },
      { ...points[1], label: SUTURE_HINT_STYLE.endLabel, color: SUTURE_HINT_STYLE.color, index: 2 },
    ];
  }

  const bounds = getPointBounds(points);
  const span = Math.max(0.001, bounds.maxX - bounds.minX);
  const startPoint = pickLowerEnvelopePoint(points, bounds.minX + span * 0.12);
  const midPoint = pickLowerEnvelopePoint(points, bounds.minX + span * 0.50);
  const endPoint = pickRightSutureAttachmentPoint(points, bounds);

  return [
    { ...startPoint, label: SUTURE_HINT_STYLE.startLabel, color: SUTURE_HINT_STYLE.color, index: 0 },
    { ...midPoint, label: SUTURE_HINT_STYLE.middleLabel, color: SUTURE_HINT_STYLE.color, index: 1 },
    { ...endPoint, label: SUTURE_HINT_STYLE.endLabel, color: SUTURE_HINT_STYLE.color, index: 2 },
  ];
}

function drawSutureHints(
  ctx: CanvasRenderingContext2D,
  anchors: SutureAnchor[],
  frame: ExportFrame,
  width: number,
  height: number,
  scale: number,
) {
  if (anchors.length < 2) return;

  const pxAnchors = anchors.map((anchor) => ({
    ...anchor,
    px: anchor.x * (width - 1),
    py: anchor.y * (height - 1),
  }));
  const pulseTime = frame.timeSeconds || (frame.sequenceIndex + 1) / 18;
  const pulsePhase = (Math.sin(pulseTime * SUTURE_HINT_STYLE.pulseHz * 2 * Math.PI) + 1) / 2;

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  ctx.setLineDash([7 * scale, 5 * scale]);
  ctx.strokeStyle = `rgba(255,255,255,${SUTURE_HINT_STYLE.connectLineOpacity})`;
  ctx.lineWidth = SUTURE_HINT_STYLE.connectLineWidth * scale;
  ctx.beginPath();
  ctx.moveTo(pxAnchors[0].px, pxAnchors[0].py);
  for (let index = 1; index < pxAnchors.length; index += 1) {
    ctx.lineTo(pxAnchors[index].px, pxAnchors[index].py);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  for (const anchor of pxAnchors) {
    const { px, py, color, label } = anchor;
    const rgb = hexToRgb(color);
    const outerOpacity = SUTURE_HINT_STYLE.outerRingOpacity * (0.4 + 0.6 * pulsePhase);
    const outerRadius = SUTURE_HINT_STYLE.outerRingRadius * scale * (1 + 0.15 * pulsePhase);
    const innerRadius = SUTURE_HINT_STYLE.innerCircleRadius * scale;

    ctx.beginPath();
    ctx.arc(px, py, outerRadius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${outerOpacity})`;
    ctx.lineWidth = 5.5 * scale;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(px, py, outerRadius + 12 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${outerOpacity * 0.4})`;
    ctx.lineWidth = 3 * scale;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(px, py, innerRadius, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},0.9)`;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 3.6 * scale;
    ctx.stroke();

    const crossSize = 6 * scale;
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 2.4 * scale;
    ctx.beginPath();
    ctx.moveTo(px - crossSize, py);
    ctx.lineTo(px + crossSize, py);
    ctx.moveTo(px, py - crossSize);
    ctx.lineTo(px, py + crossSize);
    ctx.stroke();

    const fontSize = SUTURE_HINT_STYLE.badgeFontSize * scale;
    ctx.font = `700 ${fontSize}px Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const badgeWidth = ctx.measureText(label).width + 18 * scale;
    const badgeHeight = fontSize + 6 * scale;
    const rawBadgeX = px - badgeWidth / 2;
    const badgeX = Math.max(8 * scale, Math.min(width - badgeWidth - 8 * scale, rawBadgeX));
    const badgeY = Math.max(
      badgeHeight / 2 + 8 * scale,
      Math.min(height - badgeHeight / 2 - 8 * scale, py + SUTURE_HINT_STYLE.outerRingRadius * scale + 20 * scale),
    );

    roundedRectPath(ctx, badgeX + 3 * scale, badgeY - badgeHeight / 2 + 3 * scale, badgeWidth, badgeHeight, 4 * scale);
    ctx.fillStyle = "rgba(0,0,0,0.4)";
    ctx.fill();

    roundedRectPath(ctx, badgeX, badgeY - badgeHeight / 2, badgeWidth, badgeHeight, 4 * scale);
    ctx.fillStyle = `rgba(0,0,0,${SUTURE_HINT_STYLE.badgeBackgroundOpacity})`;
    ctx.fill();

    roundedRectPath(ctx, badgeX, badgeY - badgeHeight / 2, 4 * scale, badgeHeight, 3 * scale);
    ctx.fillStyle = color;
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.fillText(label, badgeX + badgeWidth / 2, badgeY + 0.5 * scale);
  }

  ctx.restore();
}

function drawSutureHintsForZone(
  ctx: CanvasRenderingContext2D,
  zone: VectorZone,
  frame: ExportFrame,
  width: number,
  height: number,
  scale: number,
) {
  const polygons = normalizeVectorPolygons(zone.points);
  const boundary = pickLowerSutureBoundary(polygons);
  const anchors = extractSutureAnchorsFromBoundary(boundary);
  drawSutureHints(ctx, anchors, frame, width, height, scale);
}

function drawPhrenicNerveWarning(
  ctx: CanvasRenderingContext2D,
  zone: VectorZone,
  rule: WarningOverlayRule,
  frame: ExportFrame,
  width: number,
  height: number,
  scale: number,
) {
  void frame;
  const envelope = 1;
  const alpha = 1;

  // Steady bright warning highlight. No blinking here; the avoid cue should
  // stay readable and attached to the phrenic nerve.
  buildVectorPath(ctx, zone, width, height);
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = `rgba(255,255,255,${0.18 * envelope + 0.24 * alpha})`;
  ctx.shadowColor = `rgba(255,255,255,${0.82 * alpha})`;
  ctx.shadowBlur = 32 * scale;
  ctx.fill("nonzero");
  ctx.restore();

  // Red danger tint over the same region.
  buildVectorPath(ctx, zone, width, height);
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = `rgba(255,0,0,${0.22 * envelope + 0.28 * alpha})`;
  ctx.shadowColor = `rgba(255,0,0,${0.96 * alpha})`;
  ctx.shadowBlur = 38 * scale;
  ctx.fill("nonzero");
  ctx.restore();

  // Strong red warning halo, no yellow.
  buildVectorPath(ctx, zone, width, height);
  ctx.save();
  ctx.setLineDash([12 * scale, 5 * scale]);
  ctx.strokeStyle = `rgba(255,0,0,${0.70 * envelope + 0.28 * alpha})`;
  ctx.lineWidth = 9.6 * scale;
  ctx.shadowColor = `rgba(255,0,0,${0.98 * alpha})`;
  ctx.shadowBlur = 38 * scale;
  ctx.stroke();
  ctx.restore();

  // Sharp white inner line for contrast.
  buildVectorPath(ctx, zone, width, height);
  ctx.save();
  ctx.setLineDash([4.5 * scale, 6.5 * scale]);
  ctx.strokeStyle = `rgba(255,255,255,${0.72 * envelope + 0.24 * alpha})`;
  ctx.lineWidth = 3.2 * scale;
  ctx.shadowColor = `rgba(255,255,255,${0.78 * alpha})`;
  ctx.shadowBlur = 16 * scale;
  ctx.stroke();
  ctx.restore();

  // Warning tag sits on the phrenic nerve instead of floating near the center
  // of the frame, so the text stays attached to the structure being avoided.
  const bounds = getVectorZoneBounds(zone, width, height);
  if (!bounds) return;

  const label = rule.label;
  ctx.save();
  ctx.font = `900 ${20 * scale}px Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const labelWidth = ctx.measureText(label).width;
  const boxWidth = Math.min(width - 32 * scale, labelWidth + 64 * scale);
  const boxHeight = 42 * scale;
  const boxX = Math.max(16 * scale, Math.min(width - boxWidth - 16 * scale, bounds.centerX - boxWidth / 2));
  const boxY = Math.max(16 * scale, Math.min(height - boxHeight - 16 * scale, bounds.centerY - boxHeight / 2));

  ctx.globalAlpha = 1;
  ctx.shadowColor = "rgba(255,40,28,0.82)";
  ctx.shadowBlur = 22 * scale;
  roundedRectPath(ctx, boxX, boxY, boxWidth, boxHeight, 8 * scale);
  ctx.fillStyle = "rgba(42,8,8,0.86)";
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(255,76,76,0.98)";
  ctx.lineWidth = 1.6 * scale;
  ctx.stroke();

  ctx.fillStyle = "rgba(255,72,72,1)";
  ctx.beginPath();
  ctx.moveTo(boxX + 22 * scale, boxY + 9 * scale);
  ctx.lineTo(boxX + 35 * scale, boxY + 32 * scale);
  ctx.lineTo(boxX + 9 * scale, boxY + 32 * scale);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(62,20,10,0.95)";
  ctx.font = `900 ${17 * scale}px Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText("!", boxX + 22 * scale, boxY + 27 * scale);

  ctx.fillStyle = "rgba(255,255,255,1)";
  ctx.font = `900 ${20 * scale}px Arial, sans-serif`;
  ctx.textAlign = "left";
  ctx.fillText(label, boxX + 46 * scale, boxY + boxHeight / 2 + 1 * scale);
  ctx.restore();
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

function getVectorLabelAnchor(
  zone: VectorZone,
  labelPositions: LabelPositionMap,
  frameNumber: number | null | undefined,
  config: ClassConfig,
  labelKey: number,
  width: number,
  height: number,
  stableAnchors: Map<number, { x: number; y: number }>,
): { x: number; y: number } | null {
  const precomputed = getPrecomputedAnchor(labelPositions, frameNumber, config.id, width, height);
  if (precomputed) return precomputed;

  const previous = stableAnchors.get(labelKey);
  if (previous) return previous;

  const bounds = getVectorZoneBounds(zone, width, height);
  if (!bounds) return null;

  return {
    x: bounds.centerX,
    y: bounds.centerY,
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
  const normalizedZone = normalizeLabelName(zone.label);
  const existing = CLASS_CONFIGS.find((item) => {
    const normalizedItem = normalizeLabelName(item.label);
    return normalizedItem === normalizedZone
      || ((normalizedZone === "right atrium" || normalizedZone === "right auricle") && item.label === "Auricles")
      || ((normalizedZone === "right vertricle" || normalizedZone === "right ventricular") && item.id === 15)
      || ((normalizedZone === "needle holder" || normalizedZone === "needle holders") && item.id === 8)
      || ((normalizedZone === "aotic root" || normalizedZone === "aorta root") && item.id === 5)
      || (normalizedZone === "debrocautery" && item.label === "Electrocautery")
      || (normalizedZone === "chitwood aortic cross clamp" && item.id === 12);
  });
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
  const visibleClassKeyRef = useRef("");
  const [manifest, setManifest] = useState<ExportManifest | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [curatedLegendMode, setCuratedLegendMode] = useState(true);
  const [interestOverlayOpacity, setInterestOverlayOpacity] = useState(0.47);
  const [nonInterestOverlayOpacity, setNonInterestOverlayOpacity] = useState(0.20);
  const [visibleClasses, setVisibleClasses] = useState<ClassConfig[]>([]);
  const [vectorRecords, setVectorRecords] = useState<VectorRecord[]>([]);
  // Pre-computed label positions: { [frameNumber]: { [classId]: [x_norm, y_norm] } }
  // Sinh ra offline bởi scripts/precompute_label_positions.js. Mỗi class trong
  // mỗi frame có 1 điểm "pole of inaccessibility" — pixel xa biên zone nhất.
  // Đảm bảo: (1) label/target-reticle luôn nằm trên pixel thật của class,
  // (2) 2 class luôn ở 2 vị trí khác nhau (mask không cho phép pixel chung).
  // Runtime KHÔNG fallback về centroid nữa để tránh anchor trôi/lệch khỏi vùng.
  const [labelPositions, setLabelPositions] = useState<LabelPositionMap>({});

  const updateVisibleClasses = useCallback((classes: ClassConfig[]) => {
    const unique = Array.from(new Map(classes.map((item) => [item.id, item])).values());
    const sorted = unique.slice().sort((a, b) => a.id - b.id);
    const key = sorted.map((item) => item.id).join(",");
    if (visibleClassKeyRef.current === key) return;
    visibleClassKeyRef.current = key;
    setVisibleClasses(sorted);
  }, []);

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
    if (!manifest || useVectorOverlay) return;
    const preloadFrames = manifest.frames.slice(frameIndex, Math.min(frameIndex + 10, manifest.frames.length));
    for (const frame of preloadFrames) {
      const src = apiUrl("semantic", frame.semanticFile);
      if (!maskImageCacheRef.current.has(src)) {
        maskImageCacheRef.current.set(src, loadImage(src));
      }
    }
  }, [frameIndex, manifest, useVectorOverlay]);

  const renderVectorOverlay = useCallback(
    (targetFrameIndex: number) => {
      const canvas = overlayCanvasRef.current;
      const frame = manifest?.frames[targetFrameIndex] ?? null;
      if (!canvas || !manifest || !frame) return false;
      const record = vectorRecordMap.get(frame.frameFile);
      if (!record) return false;

      const width = VIDEO_WIDTH;
      const height = VIDEO_HEIGHT;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return true;
      ctx.clearRect(0, 0, width, height);
      const phaseRule = getActivePhaseRule(frame);

      if (!showOverlay) {
        updateVisibleClasses([]);
        return true;
      }

      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      const scale = width / 1920;
      const visible: ClassConfig[] = [];
      const zones = record.zones
        .slice()
        .sort((a, b) => vectorConfig(a).id - vectorConfig(b).id);

      for (const zone of zones) {
        const config = vectorConfig(zone);
        const emphasized = isClassInterest(config, phaseRule);
        const appearance = zoneAppearance(config, scale, emphasized);
        const rgb = hexToRgb(config.color);
        visible.push(config);

        // ── FILL nhẹ trên transparent canvas ──
        // Canvas nằm trên video, nên source-over cho fill rõ và ổn định hơn
        // overlay blend mode vốn chỉ blend với pixel đã có trong chính canvas.
        buildVectorPath(ctx, zone, width, height);
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        const fillAlpha = shouldFillClass(config, phaseRule) ? phaseFillOpacity(config, phaseRule, interestOverlayOpacity, nonInterestOverlayOpacity) : 0;
        if (fillAlpha > 0) {
          ctx.fillStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${fillAlpha})`;
          ctx.fill("nonzero");
        }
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


      const warningRule = getActiveWarningRule(frame);
      if (warningRule) {
        const warningZone = zones.find((zone) => vectorConfig(zone).id === warningRule.classId);
        if (warningZone) {
          drawPhrenicNerveWarning(ctx, warningZone, warningRule, frame, width, height, scale);
        }
      }

      const sutureHintRule = getActiveSutureHintRule(frame);
      if (sutureHintRule) {
        const boundaryZone = zones.find((zone) => normalizeLabelName(zone.label) === "pericardium boundary");
        if (boundaryZone) {
          drawSutureHintsForZone(ctx, boundaryZone, frame, width, height, scale);
        }
      }

      if (phaseRule?.targetClassId && isTargetPointVisible(phaseRule, frame)) {
        const targetZone = zones.find((zone) => vectorConfig(zone).id === phaseRule.targetClassId);
        if (targetZone) {
          const targetConfig = vectorConfig(targetZone);
          const targetKey = targetConfig.id >= 0 ? targetConfig.id : -hashLabel(targetZone.label);
          const targetAnchor = getVectorLabelAnchor(
            targetZone,
            labelPositions,
            frame.frameNumber,
            targetConfig,
            targetKey,
            width,
            height,
            labelAnchorRef.current,
          );
          if (targetAnchor) {
            const stableTarget = getStableLabelAnchor(labelAnchorRef.current, targetKey, targetAnchor.x, targetAnchor.y);
            drawTargetReticle(ctx, stableTarget.x, stableTarget.y, scale, targetConfig.color, targetFrameIndex);
          }
        }
      }

      if (showLabels) {
        for (const zone of zones) {
          const config = vectorConfig(zone);
          if (warningRule?.classId === config.id) continue;
          if (!isClassInterest(config, phaseRule)) continue;
          if (!shouldDrawInlineLabel(config, curatedLegendMode, phaseRule)) continue;
          const labelKey = config.id >= 0 ? config.id : -hashLabel(zone.label);
          const anchor = getVectorLabelAnchor(
            zone,
            labelPositions,
            frame.frameNumber,
            config,
            labelKey,
            width,
            height,
            labelAnchorRef.current,
          );
          if (!anchor) continue;

          // Anti-flicker: nếu frame hiện tại thiếu label_position nhưng zone vẫn tồn tại,
          // giữ anchor ổn định gần nhất thay vì hide label 1 frame rồi hiện lại.
          const stable = getStableLabelAnchor(labelAnchorRef.current, labelKey, anchor.x, anchor.y);

          const labelY = phaseRule?.targetClassId === config.id ? stable.y - 50 * scale : stable.y;
          drawLabelBadge(ctx, config, stable.x, labelY, width, height, curatedLegendMode);
        }
      }

      const guidanceAnchor = phaseRule?.guidanceAnchorPoint ?? phaseRule?.targetPoint;
      const shouldDrawTargetHud = Boolean(phaseRule?.showTargetPoint || phaseRule?.guidance.trim());
      if (phaseRule && guidanceAnchor && shouldDrawTargetHud && isTargetPointVisible(phaseRule, frame)) {
        drawTargetPointBadge(
          ctx,
          guidanceAnchor.x * width,
          guidanceAnchor.y * height,
          scale,
          targetFrameIndex,
          targetPointProgress(phaseRule, frame),
          phaseRule.guidance,
          width,
          height,
          {
            showTargetPoint: phaseRule.showTargetPoint,
            title: phaseRule.guidanceTitle,
            panelOffset: phaseRule.guidancePanelOffset,
          },
        );
      }

      updateVisibleClasses(visible);
      return true;
    },
    [curatedLegendMode, interestOverlayOpacity, labelPositions, manifest, nonInterestOverlayOpacity, showLabels, showOverlay, updateVisibleClasses, vectorRecordMap],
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

    const renderWidth = Math.round(VIDEO_WIDTH * OVERLAY_SCALE);
    const renderHeight = Math.round(VIDEO_HEIGHT * OVERLAY_SCALE);
    if (canvas.width !== renderWidth) canvas.width = renderWidth;
    if (canvas.height !== renderHeight) canvas.height = renderHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      overlayRenderInFlightRef.current = false;
      return;
    }

    const phaseRule = getActivePhaseRule(frame);

    if (!showOverlay) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      updateVisibleClasses([]);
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
      const stats = new Map<number, { count: number; sumX: number; sumY: number }>();
      const visibleIds = new Set<number>();
      const stride = 9;

      for (let y = 0; y < renderHeight; y += 1) {
        for (let x = 0; x < renderWidth; x += 1) {
          const pixelIndex = (y * renderWidth + x) * 4;
          const classId = maskData.data[pixelIndex];
          const config = CLASS_BY_ID.get(classId);
          if (!config) continue;

          const rgb = hexToRgb(config.color);
          overlayData.data[pixelIndex] = rgb.r;
          overlayData.data[pixelIndex + 1] = rgb.g;
          overlayData.data[pixelIndex + 2] = rgb.b;
          overlayData.data[pixelIndex + 3] = shouldFillClass(config, phaseRule)
            ? Math.round(255 * phaseFillOpacity(config, phaseRule, interestOverlayOpacity, nonInterestOverlayOpacity))
            : 0;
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

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.putImageData(overlayData, 0, 0);
      ctx.globalCompositeOperation = "source-over";

      for (const classId of visibleIds) {
        const config = CLASS_BY_ID.get(classId);
        if (!config) continue;
        drawMaskContour(ctx, maskData, renderWidth, renderHeight, classId, config, isClassInterest(config, phaseRule));
      }

      ctx.save();
      ctx.globalCompositeOperation = "source-over";

      const warningRule = getActiveWarningRule(frame);
      const visible: ClassConfig[] = [];
      for (const [classId, item] of stats.entries()) {
        const config = CLASS_BY_ID.get(classId);
        if (!config || item.count < MIN_LABEL_PIXELS) continue;
        visible.push(config);

        if (phaseRule?.targetClassId === config.id && isTargetPointVisible(phaseRule, frame)) {
          const targetAnchor = getPrecomputedAnchor(labelPositions, frame.frameNumber, classId, renderWidth, renderHeight)
            ?? labelAnchorRef.current.get(classId)
            ?? (item.count > 0 ? { x: item.sumX / item.count, y: item.sumY / item.count } : null);
          if (targetAnchor) {
            const stableTarget = getStableLabelAnchor(labelAnchorRef.current, classId, targetAnchor.x, targetAnchor.y);
            drawTargetReticle(ctx, stableTarget.x, stableTarget.y, renderWidth / 1920, config.color, targetFrameIndex);
          }
        }

        if (showLabels) {
          if (warningRule?.classId === config.id) continue;
          if (!isClassInterest(config, phaseRule)) continue;
          if (!shouldDrawInlineLabel(config, curatedLegendMode, phaseRule)) continue;
          const anchor = getPrecomputedAnchor(labelPositions, frame.frameNumber, classId, renderWidth, renderHeight)
            ?? labelAnchorRef.current.get(classId)
            ?? (item.count > 0 ? { x: item.sumX / item.count, y: item.sumY / item.count } : null);
          if (!anchor) continue;
          const stable = getStableLabelAnchor(labelAnchorRef.current, classId, anchor.x, anchor.y);

          const labelY = phaseRule?.targetClassId === config.id ? stable.y - 50 * (renderWidth / 1920) : stable.y;
          drawLabelBadge(ctx, config, stable.x, labelY, renderWidth, renderHeight, curatedLegendMode);
        }
      }
      const guidanceAnchor = phaseRule?.guidanceAnchorPoint ?? phaseRule?.targetPoint;
      const shouldDrawTargetHud = Boolean(phaseRule?.showTargetPoint || phaseRule?.guidance.trim());
      if (phaseRule && guidanceAnchor && shouldDrawTargetHud && isTargetPointVisible(phaseRule, frame)) {
        drawTargetPointBadge(
          ctx,
          guidanceAnchor.x * renderWidth,
          guidanceAnchor.y * renderHeight,
          renderWidth / 1920,
          targetFrameIndex,
          targetPointProgress(phaseRule, frame),
          phaseRule.guidance,
          renderWidth,
          renderHeight,
          {
            showTargetPoint: phaseRule.showTargetPoint,
            title: phaseRule.guidanceTitle,
            panelOffset: phaseRule.guidancePanelOffset,
          },
        );
      }

      ctx.restore();
      updateVisibleClasses(visible);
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
  }, [curatedLegendMode, interestOverlayOpacity, labelPositions, manifest, nonInterestOverlayOpacity, renderVectorOverlay, showLabels, showOverlay, updateVisibleClasses, useCompositeOverlay, useVectorOverlay]);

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
  const visibleClassCount = visibleClasses.length;
  const activePhaseRule = getActivePhaseRule(currentFrame);
  const legendClasses = useMemo(() => {
    if (!curatedLegendMode || !showOverlay) return [];
    return visibleClasses
      .filter((item) => activePhaseRule
        ? !isClassInterest(item, activePhaseRule)
        : !(showLabels && shouldDrawInlineLabel(item, true)))
      .sort((a, b) => a.id - b.id);
  }, [activePhaseRule, curatedLegendMode, showLabels, showOverlay, visibleClasses]);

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
              {manifest.frameCount} frames · {manifest.fps} fps · {VIDEO_WIDTH}x{VIDEO_HEIGHT} video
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
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
          {legendClasses.length > 0 && (
            <div className="pointer-events-none absolute bottom-6 right-6 z-30 max-w-[300px] rounded-md border border-white/[0.13] bg-black/68 px-3 py-2 text-xs text-zinc-100 shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur">
              <div className="mb-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-zinc-400">Legend</div>
              <div className="grid gap-1">
                {legendClasses.map((item) => (
                  <div key={item.id} className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm border"
                      style={{
                        backgroundColor: activePhaseRule ? hexToRgba(item.color, nonInterestOverlayOpacity) : item.color,
                        borderColor: item.color,
                        opacity: activePhaseRule ? 0.82 : 1,
                      }}
                    />
                    <span className="truncate">{canonicalLabel(item)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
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
          <RailToggle label="LB" title="Labels" active={showLabels} onClick={() => setShowLabels((value) => !value)} />
          <RailToggle label="LG" title="Curated Legend" active={curatedLegendMode} onClick={() => setCuratedLegendMode((value) => !value)} />

          <div className="mt-2 grid grid-cols-2 gap-2 text-center text-[9px] uppercase tracking-[0.10em] text-zinc-500">
            <label className="flex flex-col items-center gap-1">
              Int
              <input
                title="Interest overlay alpha"
                type="range"
                min={0.12}
                max={0.65}
                step={0.01}
                value={interestOverlayOpacity}
                onChange={(event) => setInterestOverlayOpacity(Number(event.target.value))}
                className="h-24 w-full accent-cyan-300 [writing-mode:vertical-rl]"
              />
              <span className="text-[8px] tabular-nums text-zinc-600">{interestOverlayOpacity.toFixed(2)}</span>
            </label>
            <label className="flex flex-col items-center gap-1">
              Non
              <input
                title="Non-interest overlay alpha"
                type="range"
                min={0.03}
                max={0.45}
                step={0.01}
                value={nonInterestOverlayOpacity}
                onChange={(event) => setNonInterestOverlayOpacity(Number(event.target.value))}
                className="h-24 w-full accent-emerald-300 [writing-mode:vertical-rl]"
              />
              <span className="text-[8px] tabular-nums text-zinc-600">{nonInterestOverlayOpacity.toFixed(2)}</span>
            </label>
          </div>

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
          <div className="hidden min-w-[360px] items-center justify-end gap-2 text-xs text-zinc-400 md:flex">
            <StatusPill label="Classes" value={visibleClassCount} color="#67E8F9" />
          </div>
        </div>
        <div className="flex w-full items-center justify-center">
          <button
            type="button"
            onClick={togglePlayback}
            className="inline-flex min-w-[112px] items-center justify-center gap-2 rounded-full border border-cyan-300/25 bg-cyan-300/12 px-5 py-2 text-sm font-semibold text-cyan-50 shadow-[0_8px_24px_rgba(34,211,238,0.12)] transition hover:bg-cyan-300/18"
            aria-label={playing ? "Pause video" : "Play video"}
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
