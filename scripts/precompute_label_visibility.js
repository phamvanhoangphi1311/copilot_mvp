#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * precompute_label_visibility.js
 *
 * Đọc THẲNG mask PNG (export_vid1/masks/semantic/pred_*.png) — không qua
 * points.json — tính centroid per-class chính xác từ pixel, đo label box
 * bằng canvas.measureText, AABB collision, quyết định cặp nào giấu theo
 * role priority.
 *
 * Output: export_vid1/label_visibility.json — map { frameNumber: [labels to hide] }
 *
 * Runtime sẽ load file này và skip drawLabelBadge cho các label trong list.
 *
 * Dùng:
 *   node scripts/precompute_label_visibility.js
 *   node scripts/precompute_label_visibility.js --report   # in detail
 *   node scripts/precompute_label_visibility.js --frames=50  # test 50 frames
 *
 * Yêu cầu: pnpm add -D canvas pngjs   (pngjs đã có trong package.json)
 */

const fs = require("fs");
const path = require("path");

let createCanvas;
try {
  ({ createCanvas } = require("canvas"));
} catch (err) {
  console.error("ERROR: package 'canvas' chưa cài. Chạy: pnpm add -D canvas");
  process.exit(1);
}

let PNG;
try {
  ({ PNG } = require("pngjs"));
} catch (err) {
  console.error("ERROR: package 'pngjs' chưa cài. Chạy: pnpm add -D pngjs");
  process.exit(1);
}

const ROOT = path.resolve(__dirname, "..");
const DATASET = path.join(ROOT, "export_vid1");
const MASKS_DIR = path.join(DATASET, "masks", "semantic");
const FRAMES_DIR = path.join(DATASET, "frames");
const OUT_FILE = path.join(DATASET, "label_visibility.json");

// ─── CONFIG — y nguyên với runtime ────────────────────────────────────────
const CLASS_CONFIGS = [
  { id: 1,  label: "Phrenic nerve",                short: "PN", role: "avoid",   priority: 4 },
  { id: 2,  label: "Pericardium",                  short: "PC", role: "context", priority: 1 },
  { id: 3,  label: "Epicardial adipose tissue",    short: "EAT", role: "context", priority: 1 },
  { id: 4,  label: "Epicardial fat on aortic",     short: "EF", role: "caution", priority: 3 },
  { id: 5,  label: "Aortic root",                  short: "AR", role: "target",  priority: 5 },
  { id: 6,  label: "Auricles",                     short: "RA", role: "avoid",   priority: 4 },
  { id: 7,  label: "Pericardium boundary",         short: "PB", role: "caution", priority: 3 },
  { id: 8,  label: "Needle holders",               short: "NH", role: "tool",    priority: 2 },
  { id: 9,  label: "Cardioplegia cannula",         short: "CC", role: "tool",    priority: 2 },
  { id: 10, label: "Surgical pledget",             short: "SP", role: "tool",    priority: 2 },
  { id: 11, label: "Electrocautery",               short: "EC", role: "tool",    priority: 2 },
  { id: 12, label: "Chitwood aortic cross clamp",  short: "CA", role: "tool",    priority: 2 },
  { id: 13, label: "Left suction tube",            short: "LS", role: "tool",    priority: 2 },
  { id: 14, label: "Snare tubing",                 short: "ST", role: "tool",    priority: 2 },
  { id: 15, label: "Right ventricle",              short: "RV", role: "avoid",   priority: 4 },
  { id: 16, label: "Long forceps",                 short: "LF", role: "tool",    priority: 2 },
];

const CLASS_BY_ID = new Map(CLASS_CONFIGS.map((c) => [c.id, c]));

// Visible roles trong UI mặc định (showTools/showContext OFF)
const VISIBLE_ROLES = new Set(["target", "avoid", "danger", "caution"]);

// ─── HELPERS — khớp 100% runtime ──────────────────────────────────────────
function displayLabel(config) {
  if (config.id === 6) return "Right atrium";
  if (config.role === "tool" || config.role === "context") return config.short;
  return config.label;
}

function labelBox(ctx, config, centerX, centerY, canvasW, canvasH) {
  const label = displayLabel(config);
  const fontSize = config.role === "target" ? 18 : 16;
  ctx.font = `700 ${fontSize}px Arial, sans-serif`;
  const metrics = ctx.measureText(label);
  const boxWidth = Math.max(42, metrics.width + 22);
  const boxHeight = fontSize + 13;
  const boxX = Math.max(10, Math.min(canvasW - boxWidth - 10, centerX - boxWidth / 2));
  const boxY = Math.max(10, Math.min(canvasH - boxHeight - 10, centerY - boxHeight / 2));
  return { boxX, boxY, boxW: boxWidth, boxH: boxHeight };
}

function aabbOverlap(a, b) {
  return (
    a.boxX < b.boxX + b.boxW &&
    b.boxX < a.boxX + a.boxW &&
    a.boxY < b.boxY + b.boxH &&
    b.boxY < a.boxY + a.boxH
  );
}

// ─── MASK READING — đọc thẳng PNG, tính centroid per-class ────────────────
function readMaskCentroids(maskPath) {
  const data = fs.readFileSync(maskPath);
  const png = PNG.sync.read(data);
  const W = png.width;
  const H = png.height;
  const pixels = png.data; // RGBA buffer

  // Mỗi class: tích lũy x, y, count
  const stats = new Map(); // classId → {sumX, sumY, count}
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const idx = (y * W + x) * 4;
      const classId = pixels[idx]; // R channel = class id
      if (classId === 0) continue; // background
      const s = stats.get(classId);
      if (s) { s.sumX += x; s.sumY += y; s.count += 1; }
      else stats.set(classId, { sumX: x, sumY: y, count: 1 });
    }
  }

  // Lọc tiny noise (giống MIN_LABEL_PIXELS trong runtime)
  const MIN_PIXELS = 50;
  const centroids = new Map(); // classId → {x, y} normalized [0,1]
  for (const [classId, s] of stats) {
    if (s.count < MIN_PIXELS) continue;
    centroids.set(classId, {
      x: s.sumX / s.count / W,
      y: s.sumY / s.count / H,
      pixelCount: s.count,
    });
  }
  return { width: W, height: H, centroids };
}

// ─── COLLISION RESOLUTION ────────────────────────────────────────────────
// Strategy: với mỗi cặp overlap, GIẤU label có priority thấp hơn.
// Priority: target(5) > avoid(4) > caution(3) > tool(2) > context(1).
// Tie-break: giấu zone có pixel count NHỎ hơn (vì zone nhỏ hơn có nhiều
// khả năng nằm trong zone lớn → label zone lớn quan trọng hơn).
function resolveCollisions(boxes) {
  const hidden = new Set(); // labels to hide
  let changed = true;
  let iter = 0;
  while (changed && iter < 10) {
    changed = false;
    iter += 1;
    for (let i = 0; i < boxes.length; i += 1) {
      if (hidden.has(boxes[i].config.label)) continue;
      for (let j = i + 1; j < boxes.length; j += 1) {
        if (hidden.has(boxes[j].config.label)) continue;
        if (!aabbOverlap(boxes[i], boxes[j])) continue;
        // Pick loser
        const a = boxes[i], b = boxes[j];
        let loser;
        if (a.config.priority !== b.config.priority) {
          loser = a.config.priority < b.config.priority ? a : b;
        } else {
          loser = a.pixelCount < b.pixelCount ? a : b;
        }
        hidden.add(loser.config.label);
        changed = true;
        break;
      }
    }
  }
  return [...hidden];
}

// ─── MAIN ─────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const opts = { report: false, frames: Infinity, canvasW: 1920, canvasH: 1080 };
  for (const arg of argv) {
    if (arg === "--report") opts.report = true;
    else if (arg.startsWith("--frames=")) opts.frames = Number(arg.split("=")[1]);
    else if (arg.startsWith("--width=")) opts.canvasW = Number(arg.split("=")[1]);
    else if (arg.startsWith("--height=")) opts.canvasH = Number(arg.split("=")[1]);
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(MASKS_DIR)) {
    console.error(`Masks dir not found: ${MASKS_DIR}`);
    process.exit(1);
  }

  // Liệt kê tất cả mask files
  const maskFiles = fs.readdirSync(MASKS_DIR)
    .filter((f) => /^pred_\d+\.png$/i.test(f))
    .sort()
    .slice(0, opts.frames);

  console.error(`Scanning ${maskFiles.length} masks, canvas ${opts.canvasW}x${opts.canvasH}`);
  console.error(`Visible roles: ${[...VISIBLE_ROLES].join(", ")}`);
  console.error("");

  const canvas = createCanvas(opts.canvasW, opts.canvasH);
  const ctx = canvas.getContext("2d");

  const visibility = {}; // frameNumber → [labels hidden]
  let stats = {
    framesScanned: 0,
    framesWithCollision: 0,
    framesWithHidden: 0,
    totalHidden: 0,
    hiddenByLabel: new Map(),
    pairCollisions: new Map(),
  };

  for (const file of maskFiles) {
    const frameNum = Number(file.match(/(\d+)/)[1]);
    const maskPath = path.join(MASKS_DIR, file);
    const { centroids } = readMaskCentroids(maskPath);
    stats.framesScanned += 1;

    // Build boxes for visible classes only
    const boxes = [];
    for (const [classId, c] of centroids) {
      const config = CLASS_BY_ID.get(classId);
      if (!config) continue;
      if (!VISIBLE_ROLES.has(config.role)) continue;
      const cx = c.x * opts.canvasW;
      const cy = c.y * opts.canvasH;
      const box = labelBox(ctx, config, cx, cy, opts.canvasW, opts.canvasH);
      boxes.push({ config, pixelCount: c.pixelCount, ...box });
    }

    // Detect raw collisions (for stats)
    let hadCollision = false;
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        if (aabbOverlap(boxes[i], boxes[j])) {
          hadCollision = true;
          const pair = [boxes[i].config.label, boxes[j].config.label].sort();
          const key = `${pair[0]} ↔ ${pair[1]}`;
          stats.pairCollisions.set(key, (stats.pairCollisions.get(key) || 0) + 1);
        }
      }
    }
    if (hadCollision) stats.framesWithCollision += 1;

    // Resolve: pick which labels to hide
    const hidden = resolveCollisions(boxes);
    if (hidden.length > 0) {
      visibility[frameNum] = hidden;
      stats.framesWithHidden += 1;
      stats.totalHidden += hidden.length;
      for (const lab of hidden) {
        stats.hiddenByLabel.set(lab, (stats.hiddenByLabel.get(lab) || 0) + 1);
      }
      if (opts.report) {
        console.log(`frame ${frameNum} (${file}): hide ${hidden.map((l) => `"${l}"`).join(", ")}`);
      }
    }

    if (stats.framesScanned % 100 === 0) {
      process.stderr.write(`\r  ${stats.framesScanned}/${maskFiles.length}`);
    }
  }
  process.stderr.write("\n");

  fs.writeFileSync(OUT_FILE, JSON.stringify(visibility, null, 2));

  console.error("");
  console.error("═══════════ RESULT ═══════════");
  console.error(`Frames scanned:           ${stats.framesScanned}`);
  console.error(`Frames with collision:    ${stats.framesWithCollision} (${(stats.framesWithCollision/stats.framesScanned*100).toFixed(1)}%)`);
  console.error(`Frames with hidden label: ${stats.framesWithHidden}`);
  console.error(`Total labels hidden:      ${stats.totalHidden}`);
  console.error("");
  console.error("Labels hidden (by count):");
  const sortedHidden = [...stats.hiddenByLabel.entries()].sort((a, b) => b[1] - a[1]);
  for (const [lab, n] of sortedHidden) console.error(`  ${n.toString().padStart(5)}  ${lab}`);
  console.error("");
  console.error("Collision pairs (top 10):");
  const sortedPairs = [...stats.pairCollisions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  for (const [p, n] of sortedPairs) console.error(`  ${n.toString().padStart(5)}  ${p}`);
  console.error("");
  console.error(`Saved → ${OUT_FILE}`);
  console.error("Runtime sẽ load file này và giấu label tương ứng.");
}

main();