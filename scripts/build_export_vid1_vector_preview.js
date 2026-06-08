#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const sharp = require("sharp");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid1");
const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 10;
const DEFAULT_OUTPUT = path.join(DATASET_ROOT, "export_vid1_vector_style_preview_30.mp4");

const CLASSES = new Map([
  [1, { label: "Phrenic nerve", color: "#38BDF8", role: "danger" }],
  [4, { label: "Epicardial fat on aortic", color: "#F59E0B", role: "caution" }],
  [5, { label: "Aortic root", color: "#16A34A", role: "target" }],
  [6, { label: "Right atrium", color: "#EF4444", role: "avoid" }],
  [7, { label: "Pericardium boundary", color: "#A3E635", role: "caution" }],
  [15, { label: "Right ventricle", color: "#F43F5E", role: "avoid" }],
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
    output: DEFAULT_OUTPUT,
    start: 0,
    frames: 30,
    crf: 10,
    preset: "slow",
  };

  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "output") options.output = path.resolve(rawValue);
    if (key === "start") options.start = Number(rawValue);
    if (key === "frames") options.frames = Number(rawValue);
    if (key === "crf") options.crf = Number(rawValue);
    if (key === "preset") options.preset = rawValue;
  }

  if (!Number.isFinite(options.start) || options.start < 0) {
    throw new Error("--start must be a non-negative number");
  }
  if (!Number.isFinite(options.frames) || options.frames <= 0) {
    throw new Error("--frames must be a positive number");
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
        framePath: path.join(frameDir, file),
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

function simplifyPath(points, epsilon = 2.2) {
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
      point[0] * 0.75 + prev[0] * 0.125 + next[0] * 0.125,
      point[1] * 0.75 + prev[1] * 0.125 + next[1] * 0.125,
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

  for (let y = 0; y < HEIGHT - 1; y += 1) {
    const row = y * WIDTH * mask.channels;
    const nextRow = (y + 1) * WIDTH * mask.channels;
    for (let x = 0; x < WIDTH - 1; x += 1) {
      const tl = mask.data[row + x * mask.channels] === classId ? 1 : 0;
      const tr = mask.data[row + (x + 1) * mask.channels] === classId ? 1 : 0;
      const br = mask.data[nextRow + (x + 1) * mask.channels] === classId ? 1 : 0;
      const bl = mask.data[nextRow + x * mask.channels] === classId ? 1 : 0;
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
    const simplified = smoothPath(simplifyPath(line, 2.1));
    if (simplified.length >= 4 && polygonArea(simplified) > 180) {
      paths.push(simplified);
    }
  }

  return paths
    .sort((a, b) => polygonArea(b) - polygonArea(a))
    .slice(0, 3);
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

function fillOpacity(role) {
  if (role === "target") return 0.34;
  if (role === "avoid") return 0.26;
  if (role === "caution") return 0.18;
  return 0.18;
}

function strokeWidth(role) {
  if (role === "target") return { glow: 5.5, core: 2.35 };
  if (role === "avoid") return { glow: 4.2, core: 1.45 };
  return { glow: 3, core: 1.1 };
}

function centroid(paths) {
  let x = 0;
  let y = 0;
  let count = 0;
  for (const path of paths) {
    for (const point of path) {
      x += point[0];
      y += point[1];
      count += 1;
    }
  }
  return count ? { x: x / count, y: y / count } : null;
}

function escapeXml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function buildOverlaySvg(classPaths, frameIndex) {
  const pieces = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
    "<defs>",
    '<filter id="label-shadow" x="-40%" y="-80%" width="180%" height="260%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000" flood-opacity="0.7"/></filter>',
    '<filter id="target-glow" x="-80%" y="-80%" width="260%" height="260%"><feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="#16A34A" flood-opacity="0.9"/></filter>',
    "</defs>",
  ];

  const sorted = classPaths.slice().sort((a, b) => {
    if (a.config.role === "target") return 1;
    if (b.config.role === "target") return -1;
    return 0;
  });

  for (const item of sorted) {
    const { config, paths } = item;
    const [r, g, b] = hexToRgb(config.color);
    const d = paths.map(pathToD).join(" ");
    const widths = strokeWidth(config.role);
    const coreColor = config.role === "target"
      ? "rgba(220,252,231,0.98)"
      : config.role === "avoid"
        ? "rgba(254,226,226,0.95)"
        : "rgba(255,255,255,0.92)";

    pieces.push(`<path d="${d}" fill="rgba(${r},${g},${b},${fillOpacity(config.role)})" stroke="none"/>`);
    pieces.push(`<path d="${d}" fill="none" stroke="rgba(${r},${g},${b},${config.role === "target" ? 1 : 0.9})" stroke-width="${widths.glow}" stroke-dasharray="6 8" stroke-linecap="round" stroke-linejoin="round" filter="url(#target-glow)"/>`);
    pieces.push(`<path d="${d}" fill="none" stroke="${coreColor}" stroke-width="${widths.core}" stroke-dasharray="6 8" stroke-linecap="round" stroke-linejoin="round"/>`);
  }

  const target = sorted.find((item) => item.config.role === "target");
  const targetAnchor = target ? centroid(target.paths) : null;
  if (targetAnchor) {
    const pulse = Math.sin(frameIndex / 6);
    pieces.push(`<g transform="translate(${targetAnchor.x.toFixed(1)} ${targetAnchor.y.toFixed(1)})" filter="url(#target-glow)">`);
    pieces.push(`<circle r="${(22 + pulse * 2).toFixed(1)}" fill="rgba(22,163,74,0.18)" stroke="#16A34A" stroke-width="2.4"/>`);
    pieces.push(`<circle r="${(12 + pulse * 1.2).toFixed(1)}" fill="none" stroke="#dcfce7" stroke-width="1.6" opacity="0.95"/>`);
    pieces.push('<line x1="-36" y1="0" x2="-16" y2="0" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>');
    pieces.push('<line x1="16" y1="0" x2="36" y2="0" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>');
    pieces.push('<line x1="0" y1="-36" x2="0" y2="-16" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>');
    pieces.push('<line x1="0" y1="16" x2="0" y2="36" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>');
    pieces.push('<circle r="5.2" fill="#dcfce7" stroke="#16A34A" stroke-width="2.2"/>');
    pieces.push('<circle r="1.8" fill="#052e16"/>');
    pieces.push("</g>");
  }

  for (const item of sorted) {
    const anchor = centroid(item.paths);
    if (!anchor) continue;
    const text = escapeXml(item.config.label);
    const fontSize = item.config.role === "target" ? 18 : 16;
    const width = Math.max(44, text.length * fontSize * 0.58 + 22);
    const height = fontSize + 13;
    const x = Math.max(10, Math.min(WIDTH - width - 10, anchor.x - width / 2));
    const y = Math.max(10, Math.min(HEIGHT - height - 10, anchor.y - height / 2));
    const fill = item.config.role === "target" ? "#dcfce7" : "#fff";
    pieces.push('<g filter="url(#label-shadow)">');
    pieces.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${width.toFixed(1)}" height="${height}" fill="rgba(0,0,0,0.76)" stroke="${item.config.color}" stroke-width="${item.config.role === "target" ? 2 : 1.4}"/>`);
    pieces.push(`<text x="${(x + width / 2).toFixed(1)}" y="${(y + height / 2 + 1).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="700" fill="${fill}">${text}</text>`);
    pieces.push("</g>");
  }

  pieces.push("</svg>");
  return Buffer.from(pieces.join("\n"));
}

async function renderFrame(frame, outputPath, sequenceIndex) {
  const { data, info } = await sharp(frame.maskPath)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const mask = { data, channels: info.channels };
  const classPaths = [];
  for (const [classId, config] of CLASSES.entries()) {
    const paths = buildContourPaths(mask, classId);
    if (paths.length) classPaths.push({ classId, config, paths });
  }
  const overlaySvg = buildOverlaySvg(classPaths, sequenceIndex);
  await sharp(frame.framePath)
    .resize(WIDTH, HEIGHT, { fit: "fill" })
    .composite([{ input: overlaySvg, blend: "over" }])
    .png()
    .toFile(outputPath);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const frames = getFrameFiles();
  const start = Math.min(options.start, frames.length - 1);
  const end = Math.min(start + options.frames - 1, frames.length - 1);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "export-vid1-vector-preview-"));
  try {
    console.log(`Rendering vector style preview frames ${start + 1}-${end + 1}/${frames.length}`);
    for (let index = start; index <= end; index += 1) {
      await renderFrame(frames[index], path.join(tmp, `frame_${String(index - start + 1).padStart(6, "0")}.png`), index);
      process.stdout.write(`\r${index - start + 1}/${end - start + 1}`);
    }
    process.stdout.write("\n");
    fs.mkdirSync(path.dirname(options.output), { recursive: true });
    const ffmpeg = spawnSync("ffmpeg", [
      "-y",
      "-framerate", String(FPS),
      "-i", path.join(tmp, "frame_%06d.png"),
      "-c:v", "libx264",
      "-preset", options.preset,
      "-crf", String(options.crf),
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      options.output,
    ], { stdio: "inherit" });
    if (ffmpeg.status !== 0) throw new Error("ffmpeg failed");
    console.log(`Preview saved: ${options.output}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
