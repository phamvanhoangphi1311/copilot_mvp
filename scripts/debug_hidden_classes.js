#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("fs");
const path = require("path");
const { PNG } = require("pngjs");

const ROOT = process.cwd();
const CLASS_CONFIGS = new Map([
  [1, "Phrenic nerve"],
  [2, "Pericardium"],
  [3, "Epicardial adipose tissue"],
  [4, "Epicardial fat on aortic"],
  [5, "Aortic root"],
  [6, "Right atrium"],
  [7, "Pericardium boundary"],
  [8, "Needle holders"],
  [9, "Cardioplegia cannula"],
  [10, "Surgical pledget"],
  [11, "Electrocautery"],
  [12, "Chitwood aortic cross clamp"],
  [13, "Left suction tube"],
  [14, "Snare tubing"],
  [15, "Right ventricle"],
  [16, "Long forceps"],
]);

function argValue(name) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : null;
}
function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
}
function frameNumFromSeq(seq, manifest) {
  const frame = manifest.frames[seq - 1];
  if (!frame) throw new Error(`No seq ${seq}`);
  return Number(frame.frameNumber);
}
const manifest = readJson("export_vid1/manifest.json");
const points = readJson("export_vid1/points.json");
const labelPositions = readJson("export_vid1/label_positions.json");
const frameNumber = Number(argValue("--frame") ?? frameNumFromSeq(Number(argValue("--seq") ?? 1), manifest));
const frame = manifest.frames.find((f) => Number(f.frameNumber) === frameNumber);
if (!frame) throw new Error(`No frame ${frameNumber} in manifest`);

const maskPath = path.join(ROOT, "export_vid1", "masks", "semantic", `pred_${String(frameNumber).padStart(6, "0")}.png`);
const png = PNG.sync.read(fs.readFileSync(maskPath));
const counts = new Map();
for (let i = 0; i < png.width * png.height; i += 1) {
  const cid = png.data[i * 4];
  if (cid > 0) counts.set(cid, (counts.get(cid) ?? 0) + 1);
}
const rec = points.find((r) => r.image === frame.frameFile || r.frameNum === frameNumber);
const zones = new Map();
for (const z of rec?.zones ?? []) zones.set(z.label, z);
const framePos = labelPositions[String(frameNumber)] ?? {};

const rows = [...counts.entries()].sort((a,b)=>a[0]-b[0]).map(([id, pixels]) => {
  const label = CLASS_CONFIGS.get(id) ?? `class ${id}`;
  const zone = zones.get(label);
  return {
    id,
    label,
    maskPixels: pixels,
    inPointsJson: !!zone,
    polygonCount: zone ? (Array.isArray(zone.points?.[0]) && !('x' in zone.points[0]) ? zone.points.length : 1) : 0,
    hasLabelPosition: !!framePos[String(id)],
    status: !zone ? "HIDDEN_BY_POINTS_BUILD" : !framePos[String(id)] ? "NO_LABEL_ANCHOR" : "OK",
  };
});
console.log(`Frame ${frameNumber} / seq ${manifest.frames.indexOf(frame)+1}`);
console.table(rows);
