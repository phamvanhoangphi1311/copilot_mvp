#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * check_label_overlaps.js
 *
 * Quét toàn bộ export_vid1/points.json, đo collision label box CHÍNH XÁC theo
 * công thức drawLabelBadge của ExportVidFramePlayer.tsx, in ra frame nào có
 * label đè nhau.
 *
 * Dùng:
 *   node scripts/check_label_overlaps.js                      # full report
 *   node scripts/check_label_overlaps.js | grep "Right ven"   # filter
 *   node scripts/check_label_overlaps.js --summary            # chỉ stats
 *   node scripts/check_label_overlaps.js --width=1920 --height=1080
 *
 * Yêu cầu: `pnpm add -D canvas` (hoặc `npm i -D canvas`) — package này dùng
 * Cairo để đo text width giống hệt browser.
 */

const fs = require("fs");
const path = require("path");

let createCanvas;
try {
  ({ createCanvas } = require("canvas"));
} catch (err) {
  console.error("ERROR: package 'canvas' chưa cài.");
  console.error("       Chạy: pnpm add -D canvas   (hoặc npm i -D canvas)");
  process.exit(1);
}

// ─── CONFIG: copy y nguyên từ ExportVidFramePlayer.tsx ────────────────────
const ROOT = path.resolve(__dirname, "..");
const POINTS_FILE = path.join(ROOT, "export_vid1", "points.json");

const CLASS_CONFIGS = [
  { id: 1,  label: "Phrenic nerve",                short: "PN", role: "danger" },
  { id: 2,  label: "Pericardium",                  short: "PC", role: "context" },
  { id: 3,  label: "Epicardial adipose tissue",    short: "EAT", role: "context" },
  { id: 4,  label: "Epicardial fat on aortic",     short: "EF", role: "avoid" },
  { id: 5,  label: "Aortic root",                  short: "AR", role: "target" },
  { id: 6,  label: "Auricles",                     short: "RA", role: "danger" },
  { id: 7,  label: "Pericardium boundary",         short: "PB", role: "avoid" },
  { id: 8,  label: "Needle holders",               short: "NH", role: "tool" },
  { id: 9,  label: "Cardioplegia cannula",         short: "CC", role: "tool" },
  { id: 10, label: "Surgical pledget",             short: "SP", role: "tool" },
  { id: 11, label: "Electrocautery",               short: "EC", role: "tool" },
  { id: 12, label: "Chitwood aortic cross clamp",  short: "CA", role: "tool" },
  { id: 13, label: "Left suction tube",            short: "LS", role: "tool" },
  { id: 14, label: "Snare tubing",                 short: "ST", role: "tool" },
  { id: 15, label: "Right ventricle",              short: "RV", role: "danger" },
  { id: 16, label: "Long forceps",                 short: "LF", role: "tool" },
];

// ─── REPLICATE runtime helpers từ ExportVidFramePlayer.tsx ────────────────

function vectorRole(zone) {
  // Khớp với function vectorRole đã patched
  if (zone.role === "target") return "target";
  if (zone.role === "tool") return "tool";
  if (zone.role === "context") return "context";
  if (zone.role === "caution") return "caution";
  if (zone.role === "danger" || zone.role === "avoid") return "avoid";
  if (zone.label === "Aortic root") return "target";
  if (zone.label === "Epicardial fat on aortic" || zone.label === "Pericardium boundary") return "caution";
  if (zone.label.includes("forceps") || zone.label.includes("Needle") || zone.label.includes("cannula")) return "tool";
  if (zone.label === "Pericardium" || zone.label.includes("adipose")) return "context";
  if (["Auricles", "Right atrium", "Right ventricle", "Phrenic nerve"].includes(zone.label)) return "avoid";
  return "context";
}

function vectorConfig(zone) {
  const existing = CLASS_CONFIGS.find(
    (item) => item.label === zone.label || (zone.label === "Right atrium" && item.label === "Auricles")
  );
  if (existing) {
    return { ...existing, role: vectorRole(zone) };
  }
  return {
    id: -1,
    label: zone.label,
    short: zone.label.slice(0, 2).toUpperCase(),
    role: vectorRole(zone),
  };
}

function displayLabel(config) {
  // Khớp với function displayLabel: id=6 → "Right atrium", tool/context → short, else label
  if (config.id === 6) return "Right atrium";
  if (config.role === "tool" || config.role === "context") return config.short;
  return config.label;
}

function normalizeVectorPolygons(points) {
  if (!Array.isArray(points) || points.length === 0) return [];
  if (points[0] && "x" in points[0]) return [points];
  return points;
}

function vectorCentroid(zone) {
  const polygons = normalizeVectorPolygons(zone.points);
  let x = 0, y = 0, count = 0;
  for (const poly of polygons) {
    for (const p of poly) {
      x += p.x; y += p.y; count += 1;
    }
  }
  return count ? { x: x / count, y: y / count } : null;
}

// ─── BOX SIZING — y nguyên công thức drawLabelBadge ───────────────────────
function labelBox(ctx, config, centerX, centerY, canvasW, canvasH) {
  const label = displayLabel(config);
  const fontSize = config.role === "target" ? 18 : 16;
  ctx.font = `700 ${fontSize}px Arial, sans-serif`;
  const metrics = ctx.measureText(label);
  const boxWidth = Math.max(42, metrics.width + 22);
  const boxHeight = fontSize + 13;
  const boxX = Math.max(10, Math.min(canvasW - boxWidth - 10, centerX - boxWidth / 2));
  const boxY = Math.max(10, Math.min(canvasH - boxHeight - 10, centerY - boxHeight / 2));
  return { label, boxX, boxY, boxW: boxWidth, boxH: boxHeight };
}

// AABB overlap
function aabbOverlap(a, b) {
  return (
    a.boxX < b.boxX + b.boxW &&
    b.boxX < a.boxX + a.boxW &&
    a.boxY < b.boxY + b.boxH &&
    b.boxY < a.boxY + a.boxH
  );
}

// ─── MAIN ──────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const opts = { width: 1920, height: 1080, summary: false, includeAllRoles: false };
  for (const arg of argv) {
    if (arg === "--summary") opts.summary = true;
    else if (arg === "--all-roles") opts.includeAllRoles = true;
    else if (arg.startsWith("--width=")) opts.width = Number(arg.split("=")[1]);
    else if (arg.startsWith("--height=")) opts.height = Number(arg.split("=")[1]);
    else if (arg.startsWith("--points=")) opts.pointsFile = arg.split("=")[1];
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pointsFile = opts.pointsFile || POINTS_FILE;

  if (!fs.existsSync(pointsFile)) {
    console.error(`points.json not found: ${pointsFile}`);
    process.exit(1);
  }

  console.error(`Loading ${pointsFile} ...`);
  const records = JSON.parse(fs.readFileSync(pointsFile, "utf8"));
  console.error(`${records.length} frames, canvas ${opts.width}x${opts.height}`);

  // Lưu ý: runtime mặc định visible chỉ TARGET + DANGER nhóm (showTools/showContext OFF).
  // Pass --all-roles để check kể cả khi user bật mọi toggle.
  const visibleRoles = opts.includeAllRoles
    ? new Set(["target", "avoid", "danger", "caution", "tool", "context"])
    : new Set(["target", "avoid", "danger", "caution"]);

  const canvas = createCanvas(opts.width, opts.height);
  const ctx = canvas.getContext("2d");

  let totalCollisions = 0;
  let framesWithCollision = 0;
  const pairCounts = new Map(); // "labelA||labelB" → count

  for (const record of records) {
    const zones = (record.zones || []).filter((z) => visibleRoles.has(vectorRole(z)));
    if (zones.length < 2) continue;

    const boxes = [];
    for (const zone of zones) {
      const anchor = vectorCentroid(zone);
      if (!anchor) continue;
      const config = vectorConfig(zone);
      const cx = anchor.x * opts.width;
      const cy = anchor.y * opts.height;
      const box = labelBox(ctx, config, cx, cy, opts.width, opts.height);
      boxes.push({ zone, ...box });
    }

    const frameCollisions = [];
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        if (aabbOverlap(boxes[i], boxes[j])) {
          const pair = [boxes[i].zone.label, boxes[j].zone.label].sort();
          const key = `${pair[0]} ↔ ${pair[1]}`;
          pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
          frameCollisions.push(key);
        }
      }
    }

    if (frameCollisions.length > 0) {
      framesWithCollision += 1;
      totalCollisions += frameCollisions.length;
      if (!opts.summary) {
        const frameNum = record.frameNum != null ? `frame ${record.frameNum}` : `seq ${record.id}`;
        console.log(`${frameNum} (image=${record.image}): ${frameCollisions.join(", ")}`);
      }
    }
  }

  // Tổng kết luôn in ra stderr để stdout giữ sạch cho `| grep`
  const log = opts.summary ? console.log : console.error;
  log("");
  log("═══════════ SUMMARY ═══════════");
  log(`Total frames scanned:        ${records.length}`);
  log(`Frames with ≥1 collision:    ${framesWithCollision} (${((framesWithCollision / records.length) * 100).toFixed(1)}%)`);
  log(`Total pairwise collisions:   ${totalCollisions}`);
  log(`Visible roles:               ${[...visibleRoles].join(", ")}`);
  log("");
  log("Collisions by label pair (top 20):");
  const sorted = [...pairCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
  for (const [pair, count] of sorted) {
    log(`  ${count.toString().padStart(5)}  ${pair}`);
  }
}

main();