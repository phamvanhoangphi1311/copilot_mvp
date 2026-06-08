#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const path = require("path");
const { PNG } = require("pngjs");

const ROOT = path.resolve(__dirname, "..");
const DATASET = path.join(ROOT, "export_vid1_full");

const CLASS_CONFIGS = [
  { id: 1, label: "Phrenic nerve", color: "#FF2D2D" },
  { id: 2, label: "Pericardium", color: "#25D366" },
  { id: 3, label: "Epicardial adipose tissue", color: "#FACC15" },
  { id: 4, label: "Epicardial fat on aortic", color: "#F59E0B" },
  { id: 5, label: "Aortic root", color: "#22C55E" },
  { id: 6, label: "Right atrium/Auricles", color: "#FB7185" },
  { id: 7, label: "Pericardium boundary", color: "#A855F7" },
  { id: 8, label: "Needle holders", color: "#38BDF8" },
  { id: 9, label: "Cardioplegia cannula", color: "#06B6D4" },
  { id: 10, label: "Surgical pledget", color: "#FDE047" },
  { id: 11, label: "Electrocautery", color: "#3B82F6" },
  { id: 12, label: "Chitwood aortic cross-clamp", color: "#C084FC" },
  { id: 13, label: "Left suction tube", color: "#A3E635" },
  { id: 14, label: "Snare tubing", color: "#F472B6" },
  { id: 15, label: "Right ventricle", color: "#F43F5E" },
  { id: 16, label: "Long forceps", color: "#14B8A6" },
];

const CLASS_BY_ID = new Map(CLASS_CONFIGS.map((c) => [c.id, c]));

function frameNumberFromName(file) {
  const base = path.basename(file);
  const nums = [...base.matchAll(/(\d+)/g)].map((m) => Number(m[1]));
  return nums.length ? nums[nums.length - 1] : 0;
}

function walk(dir, pattern) {
  const out = [];
  if (!fs.existsSync(dir)) return out;

  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (pattern.test(e.name)) out.push(full);
    }
  }

  return out.sort((a, b) => frameNumberFromName(a) - frameNumberFromName(b) || a.localeCompare(b));
}

function rel(p) {
  return path.relative(DATASET, p);
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const colorMap = new Map();
for (const c of CLASS_CONFIGS) {
  const [r, g, b] = hexToRgb(c.color);
  colorMap.set(`${r},${g},${b}`, c.id);
}

function dist2(r1, g1, b1, r2, g2, b2) {
  return (r1-r2)**2 + (g1-g2)**2 + (b1-b2)**2;
}

function classify(r, g, b, a) {
  if (r === 0 && g === 0 && b === 0) {
    if (CLASS_BY_ID.has(a)) return a;
    return 0;
  }

  const exact = colorMap.get(`${r},${g},${b}`);
  if (exact) return exact;

  for (const v of [r, g, b, a]) {
    if (CLASS_BY_ID.has(v)) return v;
  }

  let bestId = 0;
  let best = Infinity;
  for (const c of CLASS_CONFIGS) {
    const [cr, cg, cb] = hexToRgb(c.color);
    const d = dist2(r, g, b, cr, cg, cb);
    if (d < best) {
      best = d;
      bestId = c.id;
    }
  }

  return best < 75 * 75 ? bestId : 0;
}

function inspectMask(file, maxPixels = 1920 * 1080) {
  const png = PNG.sync.read(fs.readFileSync(file));
  const counts = new Map();
  const rawColors = new Map();

  const total = png.width * png.height;
  const step = Math.max(1, Math.floor(total / maxPixels));

  for (let idx = 0; idx < total; idx += step) {
    const i = idx * 4;
    const r = png.data[i];
    const g = png.data[i + 1];
    const b = png.data[i + 2];
    const a = png.data[i + 3];

    const cid = classify(r, g, b, a);
    counts.set(cid, (counts.get(cid) || 0) + 1);

    const key = `${r},${g},${b},${a}`;
    rawColors.set(key, (rawColors.get(key) || 0) + 1);
  }

  const classRows = [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, n]) => ({
      id,
      label: id === 0 ? "background" : CLASS_BY_ID.get(id)?.label || `Class ${id}`,
      pixels: n,
    }));

  const rawRows = [...rawColors.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([rgba, n]) => ({ rgba, pixels: n }));

  return {
    width: png.width,
    height: png.height,
    classRows,
    rawRows,
  };
}

function inspectPoints() {
  const file = path.join(DATASET, "points.json");
  if (!fs.existsSync(file)) {
    return { exists: false };
  }

  const p = JSON.parse(fs.readFileSync(file, "utf8"));
  let totalZones = 0;
  let totalPolygons = 0;
  const freq = new Map();
  const firstFrames = [];
  let firstWithZones = null;

  for (const r of p) {
    const zones = r.zones || [];
    totalZones += zones.length;
    totalPolygons += zones.reduce((s, z) => s + (Array.isArray(z.points) ? z.points.length : 0), 0);

    if (firstFrames.length < 10) {
      firstFrames.push({
        seq: r.sequenceIndex,
        frame: r.frameNumber,
        image: r.image,
        mask: r.mask,
        json: r.json,
        zones: zones.length,
        labels: zones.map((z) => z.label),
      });
    }

    if (!firstWithZones && zones.length > 0) {
      firstWithZones = {
        seq: r.sequenceIndex,
        frame: r.frameNumber,
        image: r.image,
        mask: r.mask,
        json: r.json,
        zones: zones.length,
        labels: zones.map((z) => z.label),
      };
    }

    for (const z of zones) {
      freq.set(z.classId, (freq.get(z.classId) || 0) + 1);
    }
  }

  return {
    exists: true,
    records: p.length,
    totalZones,
    totalPolygons,
    firstFrames,
    firstWithZones,
    frequency: [...freq.entries()].sort((a, b) => a[0] - b[0]).map(([id, n]) => ({
      id,
      label: CLASS_BY_ID.get(id)?.label || `Class ${id}`,
      frames: n,
    })),
  };
}

function main() {
  console.log("====== TRACE export_vid1_full ======");
  console.log("Dataset:", DATASET);
  console.log("Dataset exists:", fs.existsSync(DATASET));

  const frames = walk(path.join(DATASET, "frames"), /\.(png|jpg|jpeg)$/i);
  console.log("\n[FRAMES]");
  console.log("count:", frames.length);
  console.log("first:", frames[0] ? rel(frames[0]) : "NONE");
  console.log("last:", frames.at(-1) ? rel(frames.at(-1)) : "NONE");

  const allPng = walk(DATASET, /\.png$/i).filter((f) => !rel(f).startsWith("frames/") && !rel(f).startsWith("_proxy_sequence/"));
  const allJson = walk(DATASET, /\.json$/i).filter((f) => !["points.json", "label_positions.json", "manifest.json"].includes(path.basename(f)));

  console.log("\n[CANDIDATE PNG MASKS]");
  console.log("count:", allPng.length);
  for (const f of allPng.slice(0, 20)) console.log("-", rel(f));

  console.log("\n[CANDIDATE JSON]");
  console.log("count:", allJson.length);
  for (const f of allJson.slice(0, 20)) console.log("-", rel(f));

  console.log("\n[POINTS.JSON]");
  const points = inspectPoints();
  console.log(JSON.stringify(points, null, 2));

  console.log("\n[MASK PIXEL INSPECTION]");
  const sampleMasks = allPng.slice(0, 5);
  if (!sampleMasks.length) {
    console.log("NO MASK PNG FOUND outside frames/_proxy_sequence.");
  }

  for (const f of sampleMasks) {
    console.log("\nMASK:", rel(f));
    try {
      const info = inspectMask(f);
      console.log("size:", `${info.width}x${info.height}`);
      console.log("classRows:", info.classRows);
      console.log("top raw RGBA:", info.rawRows);
    } catch (e) {
      console.log("FAILED:", e.message);
    }
  }

  console.log("\n[DIAGNOSIS]");
  if (!points.exists) {
    console.log("points.json does not exist -> build points first.");
  } else if (points.totalZones === 0) {
    console.log("points.json has ZERO zones.");
    console.log("Frontend cannot show overlay until build_export_vid1_full_points.js produces zones.");
    console.log("Look at MASK PIXEL INSPECTION:");
    console.log("- If classRows only has background, script is reading wrong PNG files or mask encoding is different.");
    console.log("- If classRows has class IDs > 0, contour extraction is broken.");
  } else {
    console.log("points.json has zones. If browser still shows no overlay, issue is TSX canvas/render/filtering/API.");
  }
}

main();
