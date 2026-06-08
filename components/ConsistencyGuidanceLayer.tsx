"use client";

import { useEffect, useRef } from "react";

export interface GuidancePoint {
  x: number;
  y: number;
}

export interface GuidanceZone {
  classId?: number;
  label: string;
  points: GuidancePoint[][] | GuidancePoint[];
}

export interface GuidanceRecord {
  image: string;
  zones: GuidanceZone[];
}

export interface GuidanceActiveFrame {
  segmentId: string;
  globalFrameIndex: number;
  localFrameIndex: number;
  timeSeconds: number;
  frameNumber: number;
}

interface ConsistencyGuidanceLayerProps {
  activeFrame: GuidanceActiveFrame | null;
  record: GuidanceRecord | null;
  width?: number;
  height?: number;
}

const VIDEO_WIDTH = 1920;
const VIDEO_HEIGHT = 1080;
const INCISION_VISIBLE_UNTIL_SEQ = 913;
const SUTURE_HINT_START_SEQ = 2453;
const SUTURE_HINT_END_SEQ = 2850;
const AORTIC_ROOT_TARGET_START_FRAME = 3784;
const AORTIC_ROOT_TARGET_END_FRAME = 8075;

type SutureAnchor = GuidancePoint & {
  label: "START" | "MID" | "END";
  index: number;
};

function normalizeLabelName(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizedPolygons(points: GuidanceZone["points"]): GuidancePoint[][] {
  if (!Array.isArray(points) || points.length === 0) return [];
  return "x" in points[0]
    ? [points as GuidancePoint[]]
    : (points as GuidancePoint[][]);
}

function getPointBounds(points: GuidancePoint[]) {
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

function getZoneBounds(zone: GuidanceZone, width: number, height: number) {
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

function midpointPathForPolygon(
  polygon: GuidancePoint[],
  width: number,
  height: number,
): GuidancePoint[] {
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

  const sampleCount = Math.max(48, Math.min(140, Math.round(span / 14)));
  const midpoints: GuidancePoint[] = [];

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

function pickLongestPath(paths: GuidancePoint[][]): GuidancePoint[] {
  return paths
    .slice()
    .sort((a, b) => {
      const aBounds = getPointBounds(a);
      const bBounds = getPointBounds(b);
      return bBounds.maxX - bBounds.minX - (aBounds.maxX - aBounds.minX);
    })[0] ?? [];
}

function pickLowerSutureBoundary(polygons: GuidancePoint[][]): GuidancePoint[] {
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

function pickLowerEnvelopePoint(points: GuidancePoint[], targetX: number): GuidancePoint {
  let window = points.filter((point) => Math.abs(point.x - targetX) <= 0.035);
  if (window.length < 4) {
    window = points
      .slice()
      .sort((a, b) => Math.abs(a.x - targetX) - Math.abs(b.x - targetX))
      .slice(0, 12);
  }
  return window.reduce((lowest, point) => (point.y > lowest.y ? point : lowest), window[0]);
}

function pickRightSutureAttachmentPoint(
  points: GuidancePoint[],
  bounds: ReturnType<typeof getPointBounds>,
): GuidancePoint {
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

function extractSutureAnchors(points: GuidancePoint[]): SutureAnchor[] {
  if (!points.length) return [];

  if (points.length === 1) {
    const point = points[0];
    return [
      { ...point, label: "START", index: 0 },
      { ...point, label: "MID", index: 1 },
      { ...point, label: "END", index: 2 },
    ];
  }

  if (points.length === 2) {
    return [
      { ...points[0], label: "START", index: 0 },
      { ...points[0], label: "MID", index: 1 },
      { ...points[1], label: "END", index: 2 },
    ];
  }

  const bounds = getPointBounds(points);
  const span = Math.max(0.001, bounds.maxX - bounds.minX);
  return [
    { ...pickLowerEnvelopePoint(points, bounds.minX + span * 0.12), label: "START", index: 0 },
    { ...pickLowerEnvelopePoint(points, bounds.minX + span * 0.5), label: "MID", index: 1 },
    { ...pickRightSutureAttachmentPoint(points, bounds), label: "END", index: 2 },
  ];
}

function drawSutureHints(
  ctx: CanvasRenderingContext2D,
  zone: GuidanceZone,
  timeSeconds: number,
  width: number,
  height: number,
) {
  const polygons = normalizedPolygons(zone.points);
  const boundary = pickLowerSutureBoundary(polygons);
  const anchors = extractSutureAnchors(boundary);
  if (anchors.length < 2) return;

  const scale = width / 1920;
  const pulse = (Math.sin(timeSeconds * 1.5 * Math.PI * 2) + 1) / 2;
  const pxAnchors = anchors.map((anchor) => ({
    ...anchor,
    px: anchor.x * (width - 1),
    py: anchor.y * (height - 1),
  }));

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  ctx.setLineDash([7 * scale, 5 * scale]);
  ctx.strokeStyle = "rgba(255,255,255,0.6)";
  ctx.lineWidth = 4.2 * scale;
  ctx.beginPath();
  ctx.moveTo(pxAnchors[0].px, pxAnchors[0].py);
  for (let index = 1; index < pxAnchors.length; index += 1) {
    ctx.lineTo(pxAnchors[index].px, pxAnchors[index].py);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  for (const anchor of pxAnchors) {
    const outerRadius = 31 * scale * (1 + 0.15 * pulse);
    const innerRadius = 16 * scale;
    const outerAlpha = 0.7 * (0.4 + 0.6 * pulse);

    ctx.beginPath();
    ctx.arc(anchor.px, anchor.py, outerRadius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(34,197,94,${outerAlpha})`;
    ctx.lineWidth = 5.5 * scale;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(anchor.px, anchor.py, outerRadius + 12 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(34,197,94,${outerAlpha * 0.4})`;
    ctx.lineWidth = 3 * scale;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(anchor.px, anchor.py, innerRadius, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(34,197,94,0.9)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 3.6 * scale;
    ctx.stroke();

    const crossSize = 6 * scale;
    ctx.strokeStyle = "rgba(255,255,255,0.82)";
    ctx.lineWidth = 2.4 * scale;
    ctx.beginPath();
    ctx.moveTo(anchor.px - crossSize, anchor.py);
    ctx.lineTo(anchor.px + crossSize, anchor.py);
    ctx.moveTo(anchor.px, anchor.py - crossSize);
    ctx.lineTo(anchor.px, anchor.py + crossSize);
    ctx.stroke();

    const fontSize = 11 * scale;
    ctx.font = `700 ${fontSize}px Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const badgeWidth = ctx.measureText(anchor.label).width + 18 * scale;
    const badgeHeight = fontSize + 6 * scale;
    const badgeX = Math.max(8 * scale, Math.min(width - badgeWidth - 8 * scale, anchor.px - badgeWidth / 2));
    const badgeY = Math.max(
      badgeHeight / 2 + 8 * scale,
      Math.min(height - badgeHeight / 2 - 8 * scale, anchor.py + 51 * scale),
    );

    ctx.fillStyle = "rgba(0,0,0,0.85)";
    ctx.fillRect(badgeX, badgeY - badgeHeight / 2, badgeWidth, badgeHeight);
    ctx.fillStyle = "rgba(34,197,94,0.95)";
    ctx.fillRect(badgeX, badgeY - badgeHeight / 2, 4 * scale, badgeHeight);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(anchor.label, badgeX + badgeWidth / 2, badgeY + 0.5 * scale);
  }

  ctx.restore();
}

function drawIncisionLine(
  ctx: CanvasRenderingContext2D,
  points: GuidancePoint[],
  timeSeconds: number,
  width: number,
) {
  if (points.length < 2) return;

  const scale = width / 1920;
  const pulse = (Math.sin(timeSeconds * 1.5 * Math.PI * 2) + 1) / 2;
  const midPoint = points[Math.floor(points.length / 2)];

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  ctx.setLineDash([]);
  ctx.strokeStyle = "rgba(34,197,94,0.12)";
  ctx.lineWidth = 112 * scale;
  ctx.shadowColor = "rgba(34,197,94,0.22)";
  ctx.shadowBlur = 34 * scale;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(points[index].x, points[index].y);
  }
  ctx.stroke();

  ctx.strokeStyle = "rgba(34,197,94,0.18)";
  ctx.lineWidth = 68 * scale;
  ctx.shadowBlur = 22 * scale;
  ctx.stroke();

  ctx.setLineDash([8 * scale, 6 * scale]);
  ctx.strokeStyle = `rgba(90,255,145,${0.82 + pulse * 0.14})`;
  ctx.lineWidth = 4.4 * scale;
  ctx.shadowColor = "rgba(34,197,94,0.72)";
  ctx.shadowBlur = 12 * scale;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(points[index].x, points[index].y);
  }
  ctx.stroke();

  if (midPoint) {
    const label = "INCISION LINE";
    ctx.font = `900 ${12 * scale}px Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const badgeWidth = ctx.measureText(label).width + 20 * scale;
    const badgeHeight = 23 * scale;
    const badgeX = Math.max(
      10 * scale,
      Math.min(width - badgeWidth - 10 * scale, midPoint.x - badgeWidth / 2),
    );
    const badgeY = Math.max(10 * scale, midPoint.y - 34 * scale);
    ctx.setLineDash([]);
    ctx.shadowBlur = 8 * scale;
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.fillStyle = "rgba(0,0,0,0.84)";
    ctx.fillRect(badgeX, badgeY, badgeWidth, badgeHeight);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(90,255,145,0.9)";
    ctx.lineWidth = 1.2 * scale;
    ctx.strokeRect(badgeX, badgeY, badgeWidth, badgeHeight);
    ctx.fillStyle = "rgba(220,252,231,0.96)";
    ctx.fillText(label, badgeX + badgeWidth / 2, badgeY + badgeHeight / 2 + 0.5 * scale);
  }

  ctx.restore();
}

function drawTargetReticle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  timeSeconds: number,
  width: number,
) {
  const scale = width / 1920;
  const pulse = (Math.sin(timeSeconds * Math.PI * 2.2) + 1) / 2;
  const outerRadius = (21 + pulse * 3) * scale;
  const innerRadius = 11 * scale;
  const long = 34 * scale;
  const short = 15 * scale;

  ctx.save();
  ctx.translate(x, y);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = "rgba(34,216,74,0.88)";
  ctx.shadowBlur = 10 * scale;

  ctx.fillStyle = "rgba(40,216,74,0.16)";
  ctx.strokeStyle = "rgba(40,216,74,0.98)";
  ctx.lineWidth = 2.4 * scale;
  ctx.beginPath();
  ctx.arc(0, 0, outerRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(220,252,231,0.96)";
  ctx.lineWidth = 1.5 * scale;
  ctx.beginPath();
  ctx.arc(0, 0, innerRadius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(40,216,74,0.98)";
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
  ctx.beginPath();
  ctx.arc(0, 0, 5.2 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export default function ConsistencyGuidanceLayer({
  activeFrame,
  record,
  width = VIDEO_WIDTH,
  height = VIDEO_HEIGHT,
}: ConsistencyGuidanceLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    if (!activeFrame || !record) return;
    if (activeFrame.segmentId !== "export_vid1_full") return;
    const showIncisionLine =
      activeFrame.globalFrameIndex + 1 <= INCISION_VISIBLE_UNTIL_SEQ;
    const showSutureHints =
      activeFrame.globalFrameIndex + 1 >= SUTURE_HINT_START_SEQ &&
      activeFrame.globalFrameIndex + 1 <= SUTURE_HINT_END_SEQ;
    const showAorticRootTarget =
      activeFrame.frameNumber >= AORTIC_ROOT_TARGET_START_FRAME &&
      activeFrame.frameNumber <= AORTIC_ROOT_TARGET_END_FRAME;

    if (!showIncisionLine && !showSutureHints && !showAorticRootTarget) return;

    if (showIncisionLine) {
      const pericardiumZone = record.zones.find(
        (zone) => normalizeLabelName(zone.label) === "pericardium",
      );
      if (pericardiumZone) {
        const paths = normalizedPolygons(pericardiumZone.points)
          .map((polygon) => midpointPathForPolygon(polygon, width, height))
          .filter((path) => path.length >= 2);
        drawIncisionLine(
          ctx,
          pickLongestPath(paths),
          activeFrame.timeSeconds,
          width,
        );
      }
    }

    if (showSutureHints) {
      const boundaryZone = record.zones.find(
        (zone) => normalizeLabelName(zone.label) === "pericardium boundary",
      );
      if (boundaryZone) {
        drawSutureHints(ctx, boundaryZone, activeFrame.timeSeconds, width, height);
      }
    }

    if (showAorticRootTarget) {
      const aorticRootZone = record.zones.find(
        (zone) =>
          normalizeLabelName(zone.label) === "aortic root" ||
          normalizeLabelName(zone.label) === "aotic root" ||
          zone.classId === 5,
      );
      if (!aorticRootZone) return;
      const bounds = getZoneBounds(aorticRootZone, width, height);
      if (bounds) {
        drawTargetReticle(ctx, bounds.centerX, bounds.centerY, activeFrame.timeSeconds, width);
      }
    }
  }, [activeFrame, height, record, width]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
