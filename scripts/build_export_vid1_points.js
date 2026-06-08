#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid1");
const OUT_FILE = path.join(DATASET_ROOT, "points.json");
const WORK_WIDTH = 960;
const WORK_HEIGHT = 540;

const CLASS_CONFIGS = new Map([
  [1, { label: "Phrenic nerve", role: "danger", color: "#FF1E00", minArea: 180 }],
  [2, { label: "Pericardium", role: "context", color: "#00E000", minArea: 220 }],
  [3, { label: "Epicardial adipose tissue", role: "context", color: "#FFA500", minArea: 220 }],
  [4, { label: "Epicardial fat on aortic", role: "caution", color: "#D4D700", minArea: 160 }],
  [5, { label: "Aortic root", role: "target", color: "#28D84A", minArea: 50 }],
  [6, { label: "Right atrium", role: "avoid", color: "#D070FF", minArea: 180 }],
  [7, { label: "Pericardium boundary", role: "caution", color: "#A8A0FF", minArea: 180 }],
  [8, { label: "Needle holders", role: "tool", color: "#A8F0FF", minArea: 90 }],
  [9, { label: "Cardioplegia cannula", role: "tool", color: "#D8A0FF", minArea: 90 }],
  [10, { label: "Surgical pledget", role: "tool", color: "#0097A7", minArea: 60 }],
  [11, { label: "Electrocautery", role: "tool", color: "#C8A000", minArea: 70 }],
  [12, { label: "Chitwood aortic cross-clamp", role: "tool", color: "#4169E1", minArea: 90 }],
  [13, { label: "Left suction tube", role: "tool", color: "#FF5A00", minArea: 90 }],
  [14, { label: "Snare tubing", role: "tool", color: "#FFD27F", minArea: 90 }],
  [15, { label: "Right ventricle", role: "avoid", color: "#FF6A5C", minArea: 180 }],
  [16, { label: "Long forceps", role: "tool", color: "#5A5A5A", minArea: 90 }],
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
    out: OUT_FILE,
    start: 0,
    frames: Number.POSITIVE_INFINITY,
    maxPolygonsPerClass: 3,
  };
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "out") options.out = path.resolve(rawValue);
    if (key === "start") options.start = Number(rawValue);
    if (key === "frames") options.frames = Number(rawValue);
    if (key === "max-polygons") options.maxPolygonsPerClass = Number(rawValue);
  }
  return options;
}

function frameFiles() {
  return fs.readdirSync(path.join(DATASET_ROOT, "frames"))
    .filter((file) => /^frame_\d+\.png$/i.test(file))
    .sort()
    .map((file) => {
      const frameNumber = Number(file.match(/(\d+)/)?.[1] ?? 0);
      return {
        frameNumber,
        image: file,
        maskPath: path.join(DATASET_ROOT, "masks", "semantic", `pred_${String(frameNumber).padStart(6, "0")}.png`),
        jsonPath: path.join(DATASET_ROOT, "json", `ann_${String(frameNumber).padStart(6, "0")}.json`),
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

  // Treat pixels outside the image as background. This is critical:
  // if a class touches the image border, the old loop produced an open contour;
  // then we either dropped it (hidden class) or closePath() drew a diagonal fake edge.
  // Padding by one virtual background pixel closes border-touching classes properly.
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
  let openContours = 0;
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

    if (line.length < 8) continue;

    // After virtual background padding, valid masks should close. If an odd
    // marching-squares ambiguity still creates an open trace, skip only that
    // broken trace. This should now be rare and no longer wipes border classes.
    if (!closed) {
      openContours += 1;
      continue;
    }

    const last = line[line.length - 1];
    if (last[0] === line[0][0] && last[1] === line[0][1]) {
      line.pop();
    }

    const simplified = smoothPath(simplifyPath(line));
    if (simplified.length >= 4) paths.push(simplified);
  }

  if (openContours > 0 && process.env.DEBUG_CONTOURS === "1") {
    console.warn(`class ${classId}: skipped ${openContours} open contour(s)`);
  }

  return paths;
}

function normalizePolygon(points) {
  return points.map(([x, y]) => ({
    x: Number(Math.min(Math.max(x / WORK_WIDTH, 0), 1).toFixed(6)),
    y: Number(Math.min(Math.max(y / WORK_HEIGHT, 0), 1).toFixed(6)),
  }));
}

function readLineAnnotations(record) {
  const lines = [];
  const centerline = record.centerline_segments ?? [];
  for (const segment of centerline) {
    if (!Array.isArray(segment) || segment.length < 2) continue;
    lines.push({
      label: "Centerline",
      points: segment.map(([x, y]) => ({
        x: Number(Math.min(Math.max(x / 1920, 0), 1).toFixed(6)),
        y: Number(Math.min(Math.max(y / 1080, 0), 1).toFixed(6)),
      })),
    });
  }
  return lines;
}

async function processFrame(frame, id, options) {
  const record = fs.existsSync(frame.jsonPath)
    ? JSON.parse(fs.readFileSync(frame.jsonPath, "utf8"))
    : {};
  const { data, info } = await sharp(frame.maskPath)
    .resize(WORK_WIDTH, WORK_HEIGHT, { kernel: "nearest" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const mask = { data, channels: info.channels };

  const zones = [];
  for (const [classId, config] of CLASS_CONFIGS.entries()) {
    // KHÔNG filter minArea, KHÔNG cap maxPolygonsPerClass — mask có pixel của
    // class này thì giữ TẤT CẢ polygon, không drop gì. Runtime tự quyết hiển
    // thị (chỉ render đúng nét đứt + fill opacity, không vẽ contour bé xíu
    // gây nhiễu vì marching squares đã trả về polygon hợp lệ).
    const rawPaths = buildContourPaths(mask, classId);
    const paths = rawPaths
      .map((points) => ({ points, area: polygonArea(points) }))
      .sort((a, b) => b.area - a.area)
      .map((item) => normalizePolygon(item.points));

    // Vẫn skip class nếu mask hoàn toàn không có pixel class đó (marching
    // squares trả về [] từ đầu). KHÁC với cũ: trước drop class khi polygon
    // tồn tại nhưng area < minArea → mất class. Giờ class chỉ mất khi mask
    // thực sự không có pixel nào.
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
    lines: readLineAnnotations(record),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const frames = frameFiles();
  const start = Math.min(Math.round(options.start), frames.length - 1);
  const end = Math.min(start + Math.round(options.frames) - 1, frames.length - 1);
  const output = [];

  console.log(`Building export_vid1 points ${start + 1}-${end + 1}/${frames.length}`);
  for (let index = start; index <= end; index += 1) {
    output.push(await processFrame(frames[index], index, options));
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
