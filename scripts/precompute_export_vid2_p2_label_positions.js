#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Precompute stable label anchors for export_vid2_p2 from points.json.
 * Output format matches the TSX player: { [frameNumber]: { [classId]: [xNorm, yNorm] } }
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid2_p2");
const POINTS_FILE = path.join(DATASET_ROOT, "points.json");
const OUT_FILE = path.join(DATASET_ROOT, "label_positions.json");

function parseArgs(argv) {
  const options = { pretty: false, logFrames: false, out: OUT_FILE };
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "pretty") options.pretty = true;
    else if (key === "no-pretty") options.pretty = false;
    else if (key === "log-frames" || key === "verbose-frames") options.logFrames = true;
    else if (key === "out") options.out = path.resolve(rawValue);
    // Accepted for compatibility with the old command, but not used here.
    else if (key === "workers") continue;
  }
  return options;
}

function normalizePolygons(points) {
  if (!Array.isArray(points) || points.length === 0) return [];
  if (typeof points[0]?.x === "number") return [points];
  return points.filter(Array.isArray);
}

function polygonStats(polygon) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let sumX = 0;
  let sumY = 0;
  let count = 0;

  for (const point of polygon) {
    const x = Number(point.x);
    const y = Number(point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    sumX += x;
    sumY += y;
    count += 1;
  }

  if (!count) return null;
  return {
    area: Math.max(0, maxX - minX) * Math.max(0, maxY - minY),
    centerX: sumX / count,
    centerY: sumY / count,
  };
}

function anchorForZone(zone) {
  const polygons = normalizePolygons(zone.points);
  let best = null;
  for (const polygon of polygons) {
    const stats = polygonStats(polygon);
    if (!stats) continue;
    if (!best || stats.area > best.area) best = stats;
  }
  if (!best) return null;
  return [
    Math.max(0.004, Math.min(0.996, best.centerX)),
    Math.max(0.004, Math.min(0.996, best.centerY)),
  ];
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(POINTS_FILE)) {
    throw new Error(`Missing ${POINTS_FILE}. Run node scripts/build_export_vid2_p2_points.js first.`);
  }

  const records = JSON.parse(fs.readFileSync(POINTS_FILE, "utf8"));
  if (!Array.isArray(records)) throw new Error("points.json must be an array");

  const output = {};
  let framesWithLabels = 0;
  let labelTotal = 0;

  for (const record of records) {
    const frameKey = String(record.frameNumber ?? record.frameNum ?? record.sequenceIndex ?? record.id);
    const byClass = {};

    for (const zone of record.zones ?? []) {
      const classId = Number(zone.classId);
      if (!Number.isFinite(classId) || classId <= 0) continue;
      const anchor = anchorForZone(zone);
      if (!anchor) continue;
      byClass[String(classId)] = anchor;
    }

    const labelCount = Object.keys(byClass).length;
    if (labelCount > 0) {
      output[frameKey] = byClass;
      framesWithLabels += 1;
      labelTotal += labelCount;
    }

    if (options.logFrames) {
      console.log(`frame ${frameKey}: ${labelCount} labels`);
    }
  }

  fs.writeFileSync(options.out, JSON.stringify(output, null, options.pretty ? 2 : 0), "utf8");
  console.log(`Records: ${records.length}`);
  console.log(`Frames with labels: ${framesWithLabels}`);
  console.log(`Total anchors: ${labelTotal}`);
  console.log(`Saved -> ${options.out}`);
}

main();
