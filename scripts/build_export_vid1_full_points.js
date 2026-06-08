#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Build smooth overlay vector points for export_vid1_full.
 *
 * Logic:
 * - Supports up to 26 foreground classes from the vid2 palette.
 * - Builds only classes that actually exist in a given frame.
 * - Reads semantic masks when available.
 * - Also reads binary per-class masks when available.
 * - Binary masks are processed per class independently, so overlapping classes are preserved.
 * - Uses vid2-style marching-squares contours + simplify + smoothing for less stair-step edges.
 * - Does NOT rebuild the proxy video.
 */

const fs = require("fs");
const path = require("path");
const { PNG } = require("pngjs");

let sharp = null;
try {
  // Optional. If installed, this is faster and matches export_vid2 processing more closely.
  sharp = require("sharp");
} catch {
  sharp = null;
}

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid1_full");
const OUT_FILE = path.join(DATASET_ROOT, "points.json");

const DEFAULT_FPS = 10;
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

// Same palette as export_vid2. Values are BGR from the source; converted to RGB hex for UI.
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
      role: roleForClass(id),
      color: bgrToHex(CLASS_COLORS_BGR[id] ?? [255, 255, 255]),
    },
  ]).filter(([id]) => id > 0),
);

const CLASS_BY_ID = CLASS_CONFIGS;

function parseArgs(argv) {
  const options = {
    out: OUT_FILE,
    start: 0,
    frames: Number.POSITIVE_INFINITY,
    fps: DEFAULT_FPS,
    minArea: 6,
    epsilon: 1.35,
    logFrames: false,
    pretty: false,
    noSharp: false,
  };

  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "out") options.out = path.resolve(rawValue);
    else if (key === "start") options.start = Number(rawValue);
    else if (key === "frames") options.frames = Number(rawValue);
    else if (key === "fps") options.fps = Number(rawValue);
    else if (key === "min-area") options.minArea = Number(rawValue);
    else if (key === "epsilon") options.epsilon = Number(rawValue);
    else if (key === "log-frames" || key === "verbose-frames") options.logFrames = true;
    else if (key === "pretty") options.pretty = true;
    else if (key === "no-sharp") options.noSharp = true;
  }

  if (!Number.isFinite(options.fps) || options.fps <= 0) options.fps = DEFAULT_FPS;
  if (!Number.isFinite(options.minArea) || options.minArea < 0) options.minArea = 6;
  if (!Number.isFinite(options.epsilon) || options.epsilon < 0) options.epsilon = 1.35;

  return options;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function pad6(n) {
  return String(n).padStart(6, "0");
}

function frameNumberFromName(file) {
  const nums = [...path.basename(file).matchAll(/(\d+)/g)].map((match) => Number(match[1]));
  return nums.length ? nums[nums.length - 1] : 0;
}

function frameFiles() {
  const framesDir = path.join(DATASET_ROOT, "frames");
  if (!fs.existsSync(framesDir)) throw new Error(`Missing frames dir: ${framesDir}`);

  return fs.readdirSync(framesDir)
    .filter((file) => /^frame_\d+\.(png|jpg|jpeg)$/i.test(file))
    .sort((a, b) => frameNumberFromName(a) - frameNumberFromName(b))
    .map((file) => {
      const frameNumber = frameNumberFromName(file);
      const padded = pad6(frameNumber);
      return {
        frameNumber,
        image: file,
        semanticPath: path.join(DATASET_ROOT, "masks", "semantic", `pred_${padded}.png`),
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

function simplifyPath(points, epsilon) {
  if (points.length <= 3 || epsilon <= 0) return points;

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

function normalizePolygon(points) {
  return points.map(([x, y]) => ({
    x: Number(Math.min(Math.max(x / WORK_WIDTH, 0), 1).toFixed(6)),
    y: Number(Math.min(Math.max(y / WORK_HEIGHT, 0), 1).toFixed(6)),
  }));
}

function buildContourPathsFromBinaryMask(binaryMask, options) {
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

  const isOn = (x, y) => {
    if (x < 0 || y < 0 || x >= WORK_WIDTH || y >= WORK_HEIGHT) return false;
    return binaryMask[y * WORK_WIDTH + x] === 1;
  };

  for (let y = -1; y < WORK_HEIGHT; y += 1) {
    for (let x = -1; x < WORK_WIDTH; x += 1) {
      const tl = isOn(x, y) ? 1 : 0;
      const tr = isOn(x + 1, y) ? 1 : 0;
      const br = isOn(x + 1, y + 1) ? 1 : 0;
      const bl = isOn(x, y + 1) ? 1 : 0;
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

    const area = polygonArea(line);
    if (area < options.minArea) continue;

    const simplified = smoothPath(simplifyPath(line, options.epsilon));
    if (simplified.length >= 4) paths.push(simplified);
  }

  return paths;
}

function hexToRgb(hex) {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const RGB_TO_CLASS = new Map();
for (const [id, cfg] of CLASS_CONFIGS.entries()) {
  const [r, g, b] = hexToRgb(cfg.color);
  RGB_TO_CLASS.set(`${r},${g},${b}`, id);
  const bgr = CLASS_COLORS_BGR[id];
  if (bgr) RGB_TO_CLASS.set(`${bgr[0]},${bgr[1]},${bgr[2]}`, id);
}

function classFromSemanticPixel(r, g, b, a) {
  // Common semantic mask: grayscale class index.
  if (r === g && g === b && CLASS_BY_ID.has(r)) return r;

  // Common alpha-index mask.
  if (r === 0 && g === 0 && b === 0 && CLASS_BY_ID.has(a)) return a;

  // Exact RGB/BGR palette color.
  const exact = RGB_TO_CLASS.get(`${r},${g},${b}`);
  if (exact) return exact;

  // Single-channel class id in any color channel.
  // Keep this after exact-color matching to avoid accidental palette collisions.
  for (const value of [r, g, b, a]) {
    if (CLASS_BY_ID.has(value)) return value;
  }

  return 0;
}

function isForegroundPixel(r, g, b, a) {
  if (a === 0) return false;
  return r > 20 || g > 20 || b > 20;
}

function readPng(file) {
  return PNG.sync.read(fs.readFileSync(file));
}

async function rawResized(file, options) {
  if (sharp && !options.noSharp) {
    const { data, info } = await sharp(file)
      .resize(WORK_WIDTH, WORK_HEIGHT, { kernel: "nearest" })
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { data, width: WORK_WIDTH, height: WORK_HEIGHT, channels: info.channels };
  }

  const png = readPng(file);
  return { data: png.data, width: png.width, height: png.height, channels: 4 };
}

function sourceIndexForWork(raw, wx, wy) {
  const sx = Math.min(raw.width - 1, Math.max(0, Math.floor((wx + 0.5) * raw.width / WORK_WIDTH)));
  const sy = Math.min(raw.height - 1, Math.max(0, Math.floor((wy + 0.5) * raw.height / WORK_HEIGHT)));
  return (sy * raw.width + sx) * raw.channels;
}

function getRgba(raw, wx, wy) {
  const i = raw.width === WORK_WIDTH && raw.height === WORK_HEIGHT
    ? (wy * raw.width + wx) * raw.channels
    : sourceIndexForWork(raw, wx, wy);

  if (raw.channels === 1) {
    const v = raw.data[i];
    return [v, v, v, 255];
  }

  if (raw.channels === 2) {
    const v = raw.data[i];
    const a = raw.data[i + 1];
    return [v, v, v, a];
  }

  const r = raw.data[i];
  const g = raw.data[i + 1];
  const b = raw.data[i + 2];
  const a = raw.channels >= 4 ? raw.data[i + 3] : 255;
  return [r, g, b, a];
}

async function semanticClassMasks(frame, options) {
  const out = new Map();
  if (!fs.existsSync(frame.semanticPath)) return out;

  let raw;
  try {
    raw = await rawResized(frame.semanticPath, options);
  } catch (error) {
    console.warn(`Cannot read semantic mask ${frame.semanticPath}: ${error.message}`);
    return out;
  }

  for (let y = 0; y < WORK_HEIGHT; y += 1) {
    for (let x = 0; x < WORK_WIDTH; x += 1) {
      const [r, g, b, a] = getRgba(raw, x, y);
      const classId = classFromSemanticPixel(r, g, b, a);
      if (!CLASS_BY_ID.has(classId)) continue;

      let mask = out.get(classId);
      if (!mask) {
        mask = new Uint8Array(WORK_WIDTH * WORK_HEIGHT);
        out.set(classId, mask);
      }
      mask[y * WORK_WIDTH + x] = 1;
    }
  }

  return out;
}

function buildBinaryIndex() {
  const root = path.join(DATASET_ROOT, "masks", "binary");
  const out = new Map();

  if (!fs.existsSync(root)) return out;

  for (const dirent of fs.readdirSync(root, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const match = dirent.name.match(/^class_(\d+)_/i);
    if (!match) continue;

    const classId = Number(match[1]);
    if (!CLASS_BY_ID.has(classId)) continue;

    const dir = path.join(root, dirent.name);
    const filesByFrame = new Map();
    for (const file of fs.readdirSync(dir)) {
      if (!file.toLowerCase().endsWith(".png")) continue;
      filesByFrame.set(frameNumberFromName(file), path.join(dir, file));
    }

    if (filesByFrame.size > 0) out.set(classId, filesByFrame);
  }

  return out;
}

async function binaryMaskForClass(file, options) {
  const raw = await rawResized(file, options);
  const mask = new Uint8Array(WORK_WIDTH * WORK_HEIGHT);
  let positive = 0;

  for (let y = 0; y < WORK_HEIGHT; y += 1) {
    for (let x = 0; x < WORK_WIDTH; x += 1) {
      const [r, g, b, a] = getRgba(raw, x, y);
      if (isForegroundPixel(r, g, b, a)) {
        mask[y * WORK_WIDTH + x] = 1;
        positive += 1;
      }
    }
  }

  return positive > 0 ? mask : null;
}

async function mergedClassMasksForFrame(frame, binaryIndex, options) {
  // Start with semantic classes, then overwrite/augment with binary per-class masks.
  // This preserves classes that are only in binary and prevents semantic masks from hiding them.
  const masks = await semanticClassMasks(frame, options);
  const sources = new Map();

  for (const classId of masks.keys()) sources.set(classId, "semantic");

  for (const [classId, filesByFrame] of binaryIndex.entries()) {
    const file = filesByFrame.get(frame.frameNumber);
    if (!file) continue;

    try {
      const mask = await binaryMaskForClass(file, options);
      if (mask) {
        masks.set(classId, mask);
        sources.set(classId, "binary");
      }
    } catch (error) {
      console.warn(`Cannot read binary mask ${file}: ${error.message}`);
    }
  }

  return { masks, sources };
}

async function processFrame(frame, sequenceIndex, binaryIndex, options) {
  const { masks, sources } = await mergedClassMasksForFrame(frame, binaryIndex, options);
  const zones = [];

  for (const [classId, config] of [...CLASS_CONFIGS.entries()].sort((a, b) => a[0] - b[0])) {
    const mask = masks.get(classId);
    if (!mask) continue;

    const paths = buildContourPathsFromBinaryMask(mask, options)
      .map((points) => ({ points, area: polygonArea(points) }))
      .sort((a, b) => b.area - a.area)
      .map((item) => normalizePolygon(item.points));

    if (!paths.length) continue;

    zones.push({
      classId,
      label: config.label,
      role: config.role,
      color: config.color,
      source: sources.get(classId) ?? "unknown",
      points: paths,
    });
  }

  return {
    sequenceIndex,
    id: sequenceIndex,
    frameNumber: frame.frameNumber,
    frameNum: frame.frameNumber,
    timeSeconds: sequenceIndex / options.fps,
    image: frame.image,
    json: path.basename(frame.jsonPath),
    sourceJson: path.basename(frame.jsonPath),
    zones,
    lines: [],
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let frames = frameFiles();

  const start = Math.max(0, Math.min(Math.round(options.start), frames.length - 1));
  const end = Math.min(start + Math.round(options.frames) - 1, frames.length - 1);
  frames = frames.slice(start, end + 1);

  const binaryIndex = buildBinaryIndex();
  const binaryClassIds = [...binaryIndex.keys()].sort((a, b) => a - b);

  console.log(`Dataset: ${DATASET_ROOT}`);
  console.log(`Frames:  ${frames.length} (${start + 1}-${end + 1})`);
  console.log(`Output:  ${options.out}`);
  console.log(`Work:    ${WORK_WIDTH}x${WORK_HEIGHT}`);
  console.log(`Sharp:   ${sharp && !options.noSharp ? "yes" : "no, using pngjs fallback"}`);
  console.log(`Binary classes found: ${binaryClassIds.length ? binaryClassIds.join(", ") : "none"}`);

  const output = [];
  const frequency = new Map();
  const report = ["sequenceIndex,frameNumber,labelCount,polygonCount,classIds,sources\n"];
  let framesWithOverlay = 0;

  for (let offset = 0; offset < frames.length; offset += 1) {
    const sequenceIndex = start + offset;
    const record = await processFrame(frames[offset], sequenceIndex, binaryIndex, options);
    output.push(record);

    if (record.zones.length > 0) framesWithOverlay += 1;

    let polygonCount = 0;
    for (const zone of record.zones) {
      frequency.set(zone.classId, (frequency.get(zone.classId) ?? 0) + 1);
      polygonCount += Array.isArray(zone.points) ? zone.points.length : 0;
    }

    const classIds = record.zones.map((zone) => zone.classId).join("|");
    const sources = record.zones.map((zone) => `${zone.classId}:${zone.source ?? "unknown"}`).join("|");
    report.push(`${record.sequenceIndex},${record.frameNumber},${record.zones.length},${polygonCount},"${classIds}","${sources}"\n`);

    if (options.logFrames) {
      console.log(
        `[frame ${pad6(record.frameNumber)} | seq ${record.sequenceIndex}] labels=${record.zones.length} polygons=${polygonCount} classes=${classIds || "none"}`,
      );
    } else if ((offset + 1) % 10 === 0 || offset === frames.length - 1) {
      process.stdout.write(`\r${offset + 1}/${frames.length}`);
    }
  }

  if (!options.logFrames) process.stdout.write("\n");

  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, options.pretty ? JSON.stringify(output, null, 2) : JSON.stringify(output), "utf8");

  const reportPath = path.join(DATASET_ROOT, "points_frame_label_report.csv");
  fs.writeFileSync(reportPath, report.join(""), "utf8");

  console.log(`Saved -> ${options.out}`);
  console.log(`Frame label report -> ${reportPath}`);
  console.log(`Frames with overlay: ${framesWithOverlay}/${frames.length}`);
  console.log("Class frequency:");

  const entries = [...frequency.entries()].sort((a, b) => a[0] - b[0]);
  if (!entries.length) {
    console.log("  EMPTY - no overlay zones were built.");
  } else {
    for (const [classId, count] of entries) {
      console.log(`  ${String(classId).padStart(2, " ")} ${CLASS_BY_ID.get(classId)?.label ?? `Class ${classId}`} -> ${count}`);
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exit(1);
});
