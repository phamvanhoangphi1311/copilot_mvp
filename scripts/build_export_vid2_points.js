#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const path = require("path");
const { PNG } = require("pngjs");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid2_p1");
const OUT_FILE = path.join(DATASET_ROOT, "points.json");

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

const SHORT_LABELS = {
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

const CLASS_COLORS_BGR = [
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

const EDGE_TABLE = {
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

function bgrToHex([b, g, r]) {
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function roleForClass(id) {
  if ([5, 21, 22, 25].includes(id)) return "target";
  if ([1, 6, 15, 18].includes(id)) return "danger";
  if ([4, 7, 20].includes(id)) return "caution";
  if ([8, 9, 10, 11, 12, 13, 14, 16, 23, 24, 26].includes(id)) return "tool";
  return "context";
}

const CLASS_CONFIGS = new Map(
  CLASS_NAMES.map((label, id) => [
    id,
    {
      id,
      label,
      short: SHORT_LABELS[id] ?? label.split(/\s+/).map((part) => part[0]).join("").toUpperCase().slice(0, 4),
      role: roleForClass(id),
      color: bgrToHex(CLASS_COLORS_BGR[id] ?? [255, 255, 255]),
    },
  ]).filter(([id]) => id > 0),
);

function parseArgs(argv) {
  const options = {
    out: OUT_FILE,
    start: 0,
    frames: Number.POSITIVE_INFINITY,
    workWidth: 960,
    workHeight: 540,
    minArea: 2,
    pretty: false,
  };

  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "out") options.out = path.resolve(rawValue);
    else if (key === "start") options.start = Math.max(0, Number(rawValue));
    else if (key === "frames") options.frames = Number(rawValue);
    else if (key === "work-width") options.workWidth = Math.max(64, Number(rawValue));
    else if (key === "work-height") options.workHeight = Math.max(64, Number(rawValue));
    else if (key === "min-area") options.minArea = Math.max(0, Number(rawValue));
    else if (key === "pretty") options.pretty = true;
    else if (key === "no-pretty") options.pretty = false;
  }

  return options;
}

function frameNumberFromFile(file) {
  const match = file.match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function frameFiles() {
  const framesDir = path.join(DATASET_ROOT, "frames");
  return fs.readdirSync(framesDir)
    .filter((file) => /^frame_\d+\.png$/i.test(file))
    .sort((a, b) => frameNumberFromFile(a) - frameNumberFromFile(b))
    .map((file, sequenceIndex) => {
      const frameNumber = frameNumberFromFile(file);
      const padded = String(frameNumber).padStart(6, "0");
      return {
        sequenceIndex,
        frameNumber,
        image: file,
        maskPath: path.join(DATASET_ROOT, "masks", "semantic", `pred_${padded}.png`),
        jsonPath: path.join(DATASET_ROOT, "json", `ann_${padded}.json`),
      };
    })
    .filter((frame) => {
      if (fs.existsSync(frame.maskPath)) return true;
      console.warn(`Skip missing mask: ${frame.maskPath}`);
      return false;
    });
}

function pointKey(x, y) {
  return `${Math.round(x * 2)},${Math.round(y * 2)}`;
}

function pointFromKey(key) {
  const [x, y] = key.split(",").map(Number);
  return [x / 2, y / 2];
}

function edgeKey(from, to) {
  return from < to ? `${from}|${to}` : `${to}|${from}`;
}

function perpendicularDistance(point, start, end) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  if (dx === 0 && dy === 0) return Math.hypot(point[0] - start[0], point[1] - start[1]);
  return Math.abs(dy * point[0] - dx * point[1] + end[0] * start[1] - end[1] * start[0]) / Math.hypot(dx, dy);
}

function simplifyPath(points, epsilon = 1.25) {
  if (points.length <= 3) return points;
  let index = -1;
  let maxDistance = 0;
  const end = points.length - 1;

  for (let i = 1; i < end; i += 1) {
    const distance = perpendicularDistance(points[i], points[0], points[end]);
    if (distance > maxDistance) {
      maxDistance = distance;
      index = i;
    }
  }

  if (maxDistance <= epsilon || index === -1) return [points[0], points[end]];
  const left = simplifyPath(points.slice(0, index + 1), epsilon);
  const right = simplifyPath(points.slice(index), epsilon);
  return left.slice(0, -1).concat(right);
}

function smoothPath(points) {
  if (points.length <= 4) return points;
  return points.map((point, index) => {
    const prev = points[(index - 1 + points.length) % points.length];
    const next = points[(index + 1) % points.length];
    return [
      point[0] * 0.76 + prev[0] * 0.12 + next[0] * 0.12,
      point[1] * 0.76 + prev[1] * 0.12 + next[1] * 0.12,
    ];
  });
}

function polygonArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    area += current[0] * next[1] - next[0] * current[1];
  }
  return Math.abs(area / 2);
}

function readDownsampledMask(maskPath, workWidth, workHeight) {
  const png = PNG.sync.read(fs.readFileSync(maskPath));
  const srcW = png.width;
  const srcH = png.height;
  const data = new Uint8Array(workWidth * workHeight);

  for (let y = 0; y < workHeight; y += 1) {
    const srcY = Math.min(srcH - 1, Math.floor((y + 0.5) * srcH / workHeight));
    for (let x = 0; x < workWidth; x += 1) {
      const srcX = Math.min(srcW - 1, Math.floor((x + 0.5) * srcW / workWidth));
      data[y * workWidth + x] = png.data[(srcY * srcW + srcX) * 4];
    }
  }

  return { data, width: workWidth, height: workHeight };
}

function buildContourPaths(mask, classId) {
  const adjacency = new Map();
  const edges = [];
  const { width, height } = mask;

  const addSegment = (fromX, fromY, toX, toY) => {
    const from = pointKey(fromX, fromY);
    const to = pointKey(toX, toY);
    if (from === to) return;
    edges.push([from, to]);
    adjacency.set(from, [...(adjacency.get(from) ?? []), to]);
    adjacency.set(to, [...(adjacency.get(to) ?? []), from]);
  };

  const isClass = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    return mask.data[y * width + x] === classId;
  };

  for (let y = -1; y < height; y += 1) {
    for (let x = -1; x < width; x += 1) {
      const tl = isClass(x, y) ? 1 : 0;
      const tr = isClass(x + 1, y) ? 1 : 0;
      const br = isClass(x + 1, y + 1) ? 1 : 0;
      const bl = isClass(x, y + 1) ? 1 : 0;
      const state = tl | (tr << 1) | (br << 2) | (bl << 3);
      const segments = EDGE_TABLE[state];
      if (!segments) continue;
      for (const [from, to] of segments) {
        addSegment(x + from[0], y + from[1], x + to[0], y + to[1]);
      }
    }
  }

  const visited = new Set();
  const takeNext = (from, previous) => {
    const neighbors = adjacency.get(from) ?? [];
    return neighbors.find((candidate) => candidate !== previous && !visited.has(edgeKey(from, candidate))) ?? null;
  };

  const paths = [];
  for (const [start, end] of edges) {
    const firstEdge = edgeKey(start, end);
    if (visited.has(firstEdge)) continue;
    visited.add(firstEdge);

    const line = [pointFromKey(start), pointFromKey(end)];
    let previous = start;
    let current = end;
    let closed = false;

    while (true) {
      const next = takeNext(current, previous);
      if (!next) break;
      visited.add(edgeKey(current, next));
      line.push(pointFromKey(next));
      previous = current;
      current = next;
      if (current === start) {
        closed = true;
        break;
      }
    }

    if (!closed || line.length < 8) continue;
    const last = line[line.length - 1];
    if (last[0] === line[0][0] && last[1] === line[0][1]) line.pop();

    const simplified = smoothPath(simplifyPath(line));
    if (simplified.length >= 4) paths.push(simplified);
  }

  return paths;
}

function normalizePolygon(points, width, height) {
  return points.map(([x, y]) => ({
    x: Number(Math.min(Math.max(x / width, 0), 1).toFixed(6)),
    y: Number(Math.min(Math.max(y / height, 0), 1).toFixed(6)),
  }));
}

async function processFrame(frame, id, options) {
  const mask = readDownsampledMask(frame.maskPath, options.workWidth, options.workHeight);
  const zones = [];

  for (const [classId, config] of CLASS_CONFIGS.entries()) {
    const paths = buildContourPaths(mask, classId)
      .map((points) => ({ points, area: polygonArea(points) }))
      .filter((item) => item.area >= options.minArea)
      .sort((a, b) => b.area - a.area)
      .map((item) => normalizePolygon(item.points, options.workWidth, options.workHeight));

    if (!paths.length) continue;

    zones.push({
      classId,
      label: config.label,
      short: config.short,
      role: config.role,
      color: config.color,
      points: paths,
    });
  }

  return {
    id,
    frameNum: frame.frameNumber,
    image: frame.image,
    sourceJson: path.basename(frame.jsonPath),
    zones,
    lines: [],
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const frames = frameFiles();
  if (!frames.length) throw new Error(`No frames/masks found under ${DATASET_ROOT}`);

  const start = Math.min(Math.round(options.start), frames.length - 1);
  const end = Math.min(start + Math.round(options.frames) - 1, frames.length - 1);
  const output = [];

  console.log(`Dataset: ${DATASET_ROOT}`);
  console.log(`Building export_vid2 points ${start + 1}-${end + 1}/${frames.length}`);
  console.log(`Work size: ${options.workWidth}x${options.workHeight}`);
  console.log(`Output: ${options.out}`);

  const classFrequency = new Map();
  const t0 = Date.now();

  for (let index = start; index <= end; index += 1) {
    const record = await processFrame(frames[index], index, options);
    output.push(record);
    for (const zone of record.zones) {
      classFrequency.set(zone.classId, (classFrequency.get(zone.classId) ?? 0) + 1);
    }

    if ((index - start + 1) % 10 === 0 || index === end) {
      const done = index - start + 1;
      const elapsed = (Date.now() - t0) / 1000;
      const fps = done / Math.max(0.001, elapsed);
      process.stdout.write(`\r  ${done}/${end - start + 1} (${fps.toFixed(1)} frames/s)`);
    }
  }

  process.stdout.write("\n");
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, options.pretty ? JSON.stringify(output, null, 2) : JSON.stringify(output));

  console.log(`Saved ${output.length} frame records to ${options.out}`);
  console.log("Class frequency:");
  [...classFrequency.entries()].sort((a, b) => a[0] - b[0]).forEach(([classId, count]) => {
    const cfg = CLASS_CONFIGS.get(classId);
    console.log(`  class ${String(classId).padStart(2, " ")} ${cfg?.label ?? ""} -> ${count}`);
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exit(1);
});
