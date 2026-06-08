#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid1_full");
const INPUT_FILE = path.join(DATASET_ROOT, "points.json");
const OUT_FILE = path.join(DATASET_ROOT, "label_positions.json");

function parseArgs(argv) {
  const opts = {
    input: INPUT_FILE,
    out: OUT_FILE,
    workers: Math.max(1, Math.min(os.cpus().length, 8)),
    noPretty: false,
    frames: 0,
  };

  for (const arg of argv) {
    if (arg.startsWith("--input=")) opts.input = path.resolve(arg.split("=")[1]);
    else if (arg.startsWith("--out=")) opts.out = path.resolve(arg.split("=")[1]);
    else if (arg.startsWith("--workers=")) opts.workers = Number(arg.split("=")[1]);
    else if (arg === "--no-pretty") opts.noPretty = true;
    else if (arg.startsWith("--frames=")) opts.frames = Number(arg.split("=")[1]);
  }

  return opts;
}

function normalizePolygons(points) {
  if (!Array.isArray(points) || points.length === 0) return [];
  if (Array.isArray(points[0])) return points;
  return [points];
}

function polygonArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

function centroid(points) {
  let x = 0;
  let y = 0;
  let a = 0;

  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const cross = p.x * q.y - q.x * p.y;
    x += (p.x + q.x) * cross;
    y += (p.y + q.y) * cross;
    a += cross;
  }

  a *= 0.5;
  if (Math.abs(a) < 1e-9) {
    return {
      x: points.reduce((s, p) => s + p.x, 0) / points.length,
      y: points.reduce((s, p) => s + p.y, 0) / points.length,
    };
  }

  return { x: x / (6 * a), y: y / (6 * a) };
}

function pointInPolygon(point, polygon) {
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi + 1e-12) + xi;

    if (intersect) inside = !inside;
  }

  return inside;
}

function distToSegmentSq(p, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const wx = p.x - a.x;
  const wy = p.y - a.y;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return (p.x - b.x) ** 2 + (p.y - b.y) ** 2;
  const t = c1 / c2;
  const px = a.x + t * vx;
  const py = a.y + t * vy;
  return (p.x - px) ** 2 + (p.y - py) ** 2;
}

function signedDistance(point, polygon) {
  let min = Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const d = distToSegmentSq(point, polygon[i], polygon[(i + 1) % polygon.length]);
    if (d < min) min = d;
  }

  const dist = Math.sqrt(min);
  return pointInPolygon(point, polygon) ? dist : -dist;
}

function bbox(poly) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const p of poly) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }

  return { minX, minY, maxX, maxY };
}

function bestLabelPoint(poly) {
  if (!poly || poly.length < 3) return [0.5, 0.5];

  const c = centroid(poly);
  if (pointInPolygon(c, poly)) return [clip(c.x), clip(c.y)];

  const box = bbox(poly);
  const steps = 18;
  let best = c;
  let bestD = -Infinity;

  for (let iy = 0; iy <= steps; iy += 1) {
    for (let ix = 0; ix <= steps; ix += 1) {
      const p = {
        x: box.minX + ((box.maxX - box.minX) * ix) / steps,
        y: box.minY + ((box.maxY - box.minY) * iy) / steps,
      };
      const d = signedDistance(p, poly);
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
  }

  return [clip(best.x), clip(best.y)];
}

function clip(v) {
  return Math.max(0, Math.min(1, Number(v)));
}

function processRecord(record) {
  const frameKey = String(record.frameNumber);
  const framePositions = {};

  for (const zone of record.zones || []) {
    const polys = normalizePolygons(zone.points || []);
    if (!polys.length) continue;

    const largest = polys
      .filter((p) => p.length >= 3)
      .sort((a, b) => polygonArea(b) - polygonArea(a))[0];

    if (!largest) continue;

    framePositions[String(zone.classId)] = bestLabelPoint(largest);
  }

  return [frameKey, framePositions];
}

if (!isMainThread) {
  const result = workerData.records.map(processRecord);
  parentPort.postMessage(result);
} else {
  const options = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(options.input)) {
    console.error(`Missing points file: ${options.input}`);
    process.exit(1);
  }

  let records = JSON.parse(fs.readFileSync(options.input, "utf8"));
  if (options.frames > 0) records = records.slice(0, options.frames);

  const workers = Math.max(1, Math.min(options.workers, records.length || 1));
  const chunks = Array.from({ length: workers }, () => []);
  records.forEach((record, idx) => chunks[idx % workers].push(record));

  const output = {};
  let done = 0;

  console.log(`Records: ${records.length}`);
  console.log(`Workers: ${workers}`);
  console.log(`Output:  ${options.out}`);

  Promise.all(
    chunks.map(
      (chunk) =>
        new Promise((resolve, reject) => {
          const worker = new Worker(__filename, { workerData: { records: chunk } });
          worker.on("message", (rows) => {
            for (const [frameKey, positions] of rows) output[frameKey] = positions;
            done += chunk.length;
            process.stdout.write(`\r${done}/${records.length}`);
          });
          worker.on("error", reject);
          worker.on("exit", (code) => {
            if (code !== 0) reject(new Error(`Worker stopped with exit code ${code}`));
            else resolve();
          });
        }),
    ),
  )
    .then(() => {
      process.stdout.write("\n");
      fs.writeFileSync(options.out, options.noPretty ? JSON.stringify(output) : JSON.stringify(output, null, 2));
      console.log(`Saved -> ${options.out}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.stack || error.message : error);
      process.exit(1);
    });
}
