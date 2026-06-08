#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid2_p1");
const OUT_FILE = path.join(DATASET_ROOT, "points.json");
const WORK_WIDTH = 960;
const WORK_HEIGHT = 540;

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
      label,
      role: roleForClass(id),
      color: bgrToHex(CLASS_COLORS_BGR[id] ?? [255, 255, 255]),
    },
  ]).filter(([id]) => id > 0),
);

function parseArgs(argv) {
  const options = { out: OUT_FILE, start: 0, frames: Number.POSITIVE_INFINITY };
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "out") options.out = path.resolve(rawValue);
    if (key === "start") options.start = Number(rawValue);
    if (key === "frames") options.frames = Number(rawValue);
  }
  return options;
}

function frameFiles() {
  return fs.readdirSync(path.join(DATASET_ROOT, "frames"))
    .filter((file) => /^frame_\d+\.png$/i.test(file))
    .sort()
    .map((file) => {
      const frameNumber = Number(file.match(/(\d+)/)?.[1] ?? 0);
      const padded = String(frameNumber).padStart(6, "0");
      return {
        frameNumber,
        image: file,
        maskPath: path.join(DATASET_ROOT, "masks", "semantic", `pred_${padded}.png`),
        jsonPath: path.join(DATASET_ROOT, "json", `ann_${padded}.json`),
      };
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

function simplifyPath(points, epsilon = 1.35) {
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

function buildContourPaths(mask, classId) {
  const adjacency = new Map();
  const edges = [];
  const addSegment = (fromX, fromY, toX, toY) => {
    const from = pointKey(fromX, fromY);
    const to = pointKey(toX, toY);
    if (from === to) return;
    edges.push([from, to]);
    adjacency.set(from, [...(adjacency.get(from) ?? []), to]);
    adjacency.set(to, [...(adjacency.get(to) ?? []), from]);
  };
  const isClass = (x, y) => {
    if (x < 0 || y < 0 || x >= WORK_WIDTH || y >= WORK_HEIGHT) return false;
    return mask.data[(y * WORK_WIDTH + x) * mask.channels] === classId;
  };
  for (let y = -1; y < WORK_HEIGHT; y += 1) {
    for (let x = -1; x < WORK_WIDTH; x += 1) {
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

function normalizePolygon(points) {
  return points.map(([x, y]) => ({
    x: Number(Math.min(Math.max(x / WORK_WIDTH, 0), 1).toFixed(6)),
    y: Number(Math.min(Math.max(y / WORK_HEIGHT, 0), 1).toFixed(6)),
  }));
}

async function processFrame(frame, id) {
  const { data, info } = await sharp(frame.maskPath)
    .resize(WORK_WIDTH, WORK_HEIGHT, { kernel: "nearest" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const mask = { data, channels: info.channels };
  const zones = [];
  for (const [classId, config] of CLASS_CONFIGS.entries()) {
    const paths = buildContourPaths(mask, classId)
      .map((points) => ({ points, area: polygonArea(points) }))
      .sort((a, b) => b.area - a.area)
      .map((item) => normalizePolygon(item.points));
    if (!paths.length) continue;
    zones.push({
      label: config.label,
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
  const start = Math.min(Math.round(options.start), frames.length - 1);
  const end = Math.min(start + Math.round(options.frames) - 1, frames.length - 1);
  const output = [];
  console.log(`Building export_vid2_p1 points ${start + 1}-${end + 1}/${frames.length}`);
  for (let index = start; index <= end; index += 1) {
    output.push(await processFrame(frames[index], index));
    if ((index - start + 1) % 10 === 0 || index === end) {
      process.stdout.write(`\r${index - start + 1}/${end - start + 1}`);
    }
  }
  process.stdout.write("\n");
  fs.writeFileSync(options.out, JSON.stringify(output), "utf8");
  console.log(`Saved ${output.length} frame records to ${options.out}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
