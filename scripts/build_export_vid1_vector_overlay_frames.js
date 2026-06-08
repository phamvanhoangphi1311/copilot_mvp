#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const os = require("os");
const path = require("path");
const sharp = require("sharp");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid1");
const OUT_DIR = path.join(DATASET_ROOT, "overlay_frames");
const LABEL_POSITIONS_FILE = path.join(DATASET_ROOT, "label_positions.json");
const WIDTH = 1920;
const HEIGHT = 1080;

const CLASSES = new Map([
  [1, { label: "Phrenic nerve", short: "PN", color: "#ff0000", fill: 0.08 }],
  [2, { label: "Pericardium", short: "PC", color: "#00ff00", fill: 0.08 }],
  [3, { label: "Epicardial adipose tissue", short: "EAT", color: "#242424", fill: 0.05 }],
  [4, { label: "Epicardial fat on aortic", short: "EF", color: "#ffff00", fill: 0.10 }],
  [5, { label: "Aortic root", short: "AR", color: "#00c800", fill: 0.16, reticle: true }],
  [6, { label: "Right atrium", short: "RA", color: "#ff00ff", fill: 0.11 }],
  [7, { label: "Pericardium boundary", short: "PB", color: "#c0c0c0", fill: 0.08 }],
  [8, { label: "Needle holders", short: "NH", color: "#c8ffff", fill: 0.06 }],
  [9, { label: "Cardioplegia cannula", short: "CC", color: "#ffc0cb", fill: 0.06 }],
  [10, { label: "Surgical pledget", short: "SP", color: "#008080", fill: 0.06 }],
  [11, { label: "Electrocautery", short: "EC", color: "#808000", fill: 0.06 }],
  [12, { label: "Chitwood aortic cross clamp", short: "CA", color: "#0000ff", fill: 0.06 }],
  [13, { label: "Left suction tube", short: "LS", color: "#ffa500", fill: 0.06 }],
  [14, { label: "Snare tubing", short: "ST", color: "#800000", fill: 0.06 }],
  [15, { label: "Right ventricle", short: "RV", color: "#ff8050", fill: 0.10 }],
  [16, { label: "Long forceps", short: "LF", color: "#808080", fill: 0.06 }],
]);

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

function parseArgs(argv) {
  const options = {
    outDir: OUT_DIR,
    start: 0,
    frames: Number.POSITIVE_INFINITY,
    force: false,
  };
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "out" || key === "out-dir") options.outDir = path.resolve(rawValue);
    if (key === "start") options.start = Number(rawValue);
    if (key === "frames") options.frames = Number(rawValue);
    if (key === "force") options.force = rawValue !== "false";
  }
  return options;
}

function getFrameFiles() {
  const frameDir = path.join(DATASET_ROOT, "frames");
  return fs.readdirSync(frameDir)
    .filter((file) => /^frame_\d+\.png$/i.test(file))
    .sort()
    .map((file) => {
      const frameNumber = Number(file.match(/(\d+)/)?.[1] ?? 0);
      return {
        frameNumber,
        maskPath: path.join(DATASET_ROOT, "masks", "semantic", `pred_${String(frameNumber).padStart(6, "0")}.png`),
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

function simplifyPath(points, epsilon = 1.75) {
  if (points.length <= 3) return points;
  let index = -1;
  let maxDistance = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i += 1) {
    const distance = perpendicularDistance(points[i], points[0], points[end]);
    if (distance > maxDistance) {
      index = i;
      maxDistance = distance;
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
      point[0] * 0.72 + prev[0] * 0.14 + next[0] * 0.14,
      point[1] * 0.72 + prev[1] * 0.14 + next[1] * 0.14,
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

function presentClassIds(mask) {
  const ids = new Set();
  for (let i = 0; i < mask.data.length; i += mask.channels) {
    const id = mask.data[i];
    if (CLASSES.has(id)) ids.add(id);
  }
  return [...ids].sort((a, b) => a - b);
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

  for (let y = 0; y < HEIGHT - 1; y += 1) {
    const row = y * WIDTH * mask.channels;
    const nextRow = (y + 1) * WIDTH * mask.channels;
    for (let x = 0; x < WIDTH - 1; x += 1) {
      const tl = mask.data[row + x * mask.channels] === classId ? 1 : 0;
      const tr = mask.data[row + (x + 1) * mask.channels] === classId ? 1 : 0;
      const br = mask.data[nextRow + (x + 1) * mask.channels] === classId ? 1 : 0;
      const bl = mask.data[nextRow + x * mask.channels] === classId ? 1 : 0;
      const segments = EDGE_TABLE[tl | (tr << 1) | (br << 2) | (bl << 3)];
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
    while (true) {
      const next = takeNext(current, previous);
      if (!next) break;
      visited.add(edgeKey(current, next));
      line.push(pointFromKey(next));
      previous = current;
      current = next;
      if (current === start) break;
    }

    if (line.length < 8) continue;
    const simplified = smoothPath(simplifyPath(line));
    if (simplified.length >= 4 && polygonArea(simplified) > 110) {
      paths.push(simplified);
    }
  }

  return paths
    .sort((a, b) => polygonArea(b) - polygonArea(a))
    .slice(0, 8);
}

function pathToD(points) {
  const [first, ...rest] = points;
  return [
    `M ${first[0].toFixed(1)} ${first[1].toFixed(1)}`,
    ...rest.map((point) => `L ${point[0].toFixed(1)} ${point[1].toFixed(1)}`),
    "Z",
  ].join(" ");
}

function hexToRgb(hex) {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function escapeXml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function makeTargetReticleSvg(point, frameIndex) {
  const pulse = Math.sin(frameIndex / 6);
  const x = (point[0] * WIDTH).toFixed(1);
  const y = (point[1] * HEIGHT).toFixed(1);
  return [
    `<g transform="translate(${x} ${y})" filter="url(#overlay-glow)">`,
    `<circle r="${(22 + pulse * 2).toFixed(1)}" fill="rgba(0,200,0,0.18)" stroke="#00c800" stroke-width="2.8"/>`,
    `<circle r="${(12 + pulse * 1.2).toFixed(1)}" fill="none" stroke="#e8ffe8" stroke-width="1.8"/>`,
    '<line x1="-38" y1="0" x2="-16" y2="0" stroke="#00c800" stroke-width="3.2" stroke-linecap="round"/>',
    '<line x1="16" y1="0" x2="38" y2="0" stroke="#00c800" stroke-width="3.2" stroke-linecap="round"/>',
    '<line x1="0" y1="-38" x2="0" y2="-16" stroke="#00c800" stroke-width="3.2" stroke-linecap="round"/>',
    '<line x1="0" y1="16" x2="0" y2="38" stroke="#00c800" stroke-width="3.2" stroke-linecap="round"/>',
    '<circle r="5.4" fill="#e8ffe8" stroke="#00c800" stroke-width="2.3"/>',
    '<circle r="1.8" fill="#052e16"/>',
    "</g>",
  ].join("\n");
}

function makeLabelSvg(classId, point) {
  const config = CLASSES.get(classId);
  if (!config) return "";
  const text = escapeXml(config.short);
  const fontSize = config.reticle ? 18 : 16;
  const width = Math.max(44, text.length * fontSize * 0.62 + 22);
  const height = fontSize + 13;
  const x = Math.max(10, Math.min(WIDTH - width - 10, point[0] * WIDTH - width / 2));
  const y = Math.max(10, Math.min(HEIGHT - height - 10, point[1] * HEIGHT + (config.reticle ? -34 : 0) - height / 2));
  return [
    '<g filter="url(#label-shadow)">',
    `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${width.toFixed(1)}" height="${height}" fill="rgba(0,0,0,0.78)" stroke="${config.color}" stroke-width="${config.reticle ? 2 : 1.5}"/>`,
    `<text x="${(x + width / 2).toFixed(1)}" y="${(y + height / 2 + 1).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="700" fill="white">${text}</text>`,
    "</g>",
  ].join("\n");
}

function buildOverlaySvg(classPaths, framePositions, frameIndex) {
  const pieces = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
    "<defs>",
    '<filter id="overlay-glow" x="-60%" y="-60%" width="220%" height="220%"><feDropShadow dx="0" dy="0" stdDeviation="3.2" flood-color="#fff" flood-opacity="0.55"/></filter>',
    '<filter id="label-shadow" x="-40%" y="-80%" width="180%" height="260%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000" flood-opacity="0.7"/></filter>',
    "</defs>",
  ];

  for (const item of classPaths) {
    const { config, paths } = item;
    const [r, g, b] = hexToRgb(config.color);
    const d = paths.map(pathToD).join(" ");
    pieces.push(`<path d="${d}" fill="rgba(${r},${g},${b},${config.fill})" stroke="none"/>`);
    pieces.push(`<path d="${d}" fill="none" stroke="${config.color}" stroke-width="5.2" stroke-dasharray="9 7" stroke-linecap="round" stroke-linejoin="round" opacity="0.9" filter="url(#overlay-glow)"/>`);
    pieces.push(`<path d="${d}" fill="none" stroke="rgba(255,255,255,0.82)" stroke-width="1.65" stroke-dasharray="9 7" stroke-linecap="round" stroke-linejoin="round"/>`);
  }

  for (const [classIdText, point] of Object.entries(framePositions ?? {})) {
    pieces.push(makeLabelSvg(Number(classIdText), point));
  }

  for (const [classIdText, point] of Object.entries(framePositions ?? {})) {
    const config = CLASSES.get(Number(classIdText));
    if (config?.reticle) pieces.push(makeTargetReticleSvg(point, frameIndex));
  }

  pieces.push("</svg>");
  return Buffer.from(pieces.join("\n"));
}

async function renderFrame(frame, outputPath, sequenceIndex, labelPositions) {
  const { data, info } = await sharp(frame.maskPath)
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== WIDTH || info.height !== HEIGHT) {
    throw new Error(`Expected ${WIDTH}x${HEIGHT} mask, got ${info.width}x${info.height}: ${frame.maskPath}`);
  }
  const mask = { data, channels: info.channels };
  const classPaths = [];
  for (const classId of presentClassIds(mask)) {
    const config = CLASSES.get(classId);
    const paths = buildContourPaths(mask, classId);
    if (paths.length) classPaths.push({ classId, config, paths });
  }
  const overlaySvg = buildOverlaySvg(classPaths, labelPositions[String(frame.frameNumber)], sequenceIndex);
  await sharp({
    create: {
      width: WIDTH,
      height: HEIGHT,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: overlaySvg, blend: "over" }])
    .png({ compressionLevel: 1, adaptiveFiltering: false })
    .toFile(outputPath);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const frames = getFrameFiles();
  const start = Math.min(Math.round(options.start), frames.length - 1);
  const end = Math.min(start + Math.round(options.frames) - 1, frames.length - 1);
  const labelPositions = JSON.parse(fs.readFileSync(LABEL_POSITIONS_FILE, "utf8"));

  fs.mkdirSync(options.outDir, { recursive: true });
  console.log(`Rendering vector overlay frames ${start + 1}-${end + 1}/${frames.length}`);
  console.log(`Output: ${options.outDir}`);
  const started = Date.now();
  for (let index = start; index <= end; index += 1) {
    const frame = frames[index];
    const outputPath = path.join(options.outDir, `overlay_${String(frame.frameNumber).padStart(6, "0")}.png`);
    if (options.force || !fs.existsSync(outputPath)) {
      await renderFrame(frame, outputPath, index, labelPositions);
    }
    const done = index - start + 1;
    const fps = done / ((Date.now() - started) / 1000);
    process.stdout.write(`\r${done}/${end - start + 1} frames - ${fps.toFixed(2)} fps`);
  }
  process.stdout.write("\nDone.\n");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
