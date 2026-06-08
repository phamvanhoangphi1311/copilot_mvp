#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const os = require("os");
const path = require("path");
const sharp = require("sharp");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid1");
const WIDTH = 1920;
const HEIGHT = 1080;
const WORK_WIDTH = WIDTH;
const WORK_HEIGHT = HEIGHT;
const OUT_DIR = path.join(DATASET_ROOT, "overlay_frames");
const LABEL_POSITIONS_FILE = path.join(DATASET_ROOT, "label_positions.json");

const CLASSES = new Map([
  [1, { label: "Phrenic nerve", short: "PN", color: [255, 30, 0], role: "danger" }],
  [2, { label: "Pericardium", short: "PC", color: [0, 224, 0], role: "context" }],
  [3, { label: "Epicardial adipose tissue", short: "EAT", color: [255, 165, 0], role: "context" }],
  [4, { label: "Epicardial fat on aortic", short: "EF", color: [212, 215, 0], role: "caution" }],
  [5, { label: "Aortic root", short: "AR", color: [40, 216, 74], role: "target", reticle: true }],
  [6, { label: "Right atrium", short: "RA", color: [208, 112, 255], role: "danger" }],
  [7, { label: "Pericardium boundary", short: "PB", color: [168, 160, 255], role: "context" }],
  [8, { label: "Needle holders", short: "NH", color: [168, 240, 255], role: "tool" }],
  [9, { label: "Cardioplegia cannula", short: "CC", color: [216, 160, 255], role: "tool" }],
  [10, { label: "Surgical pledget", short: "SP", color: [0, 151, 167], role: "tool" }],
  [11, { label: "Electrocautery", short: "EC", color: [200, 160, 0], role: "tool" }],
  [12, { label: "Chitwood aortic cross-clamp", short: "CA", color: [65, 105, 225], role: "tool" }],
  [13, { label: "Left suction tube", short: "LS", color: [255, 90, 0], role: "tool" }],
  [14, { label: "Snare tubing", short: "ST", color: [255, 210, 127], role: "tool" }],
  [15, { label: "Right ventricle", short: "RV", color: [255, 106, 92], role: "danger" }],
  [16, { label: "Long forceps", short: "LF", color: [90, 90, 90], role: "tool" }],
]);

function styleFor(config) {
  if (config.role === "target") {
    return { fill: 42, halo: 76, glow: 220, core: 245, edgeWidth: 2 };
  }
  if (config.role === "danger") {
    return { fill: 28, halo: 54, glow: 178, core: 205, edgeWidth: 1 };
  }
  if (config.role === "caution") {
    return { fill: 24, halo: 48, glow: 166, core: 195, edgeWidth: 1 };
  }
  if (config.role === "tool") {
    return { fill: 20, halo: 38, glow: 142, core: 178, edgeWidth: 1 };
  }
  return { fill: 16, halo: 30, glow: 116, core: 152, edgeWidth: 1 };
}

function parseArgs(argv) {
  const options = {
    outDir: OUT_DIR,
    start: 0,
    frames: Number.POSITIVE_INFINITY,
    workers: Math.max(1, Math.min(12, os.cpus().length)),
    force: false,
  };
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "out" || key === "out-dir") options.outDir = path.resolve(rawValue);
    if (key === "start") options.start = Number(rawValue);
    if (key === "frames") options.frames = Number(rawValue);
    if (key === "workers") options.workers = Math.max(1, Number(rawValue));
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
        image: file,
        maskPath: path.join(DATASET_ROOT, "masks", "semantic", `pred_${String(frameNumber).padStart(6, "0")}.png`),
      };
    });
}

function displayLabel(config) {
  return config.short;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function readMask(maskPath) {
  const { data, info } = await sharp(maskPath)
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== WORK_WIDTH || info.height !== WORK_HEIGHT) {
    throw new Error(`Expected ${WORK_WIDTH}x${WORK_HEIGHT} mask, got ${info.width}x${info.height}: ${maskPath}`);
  }
  return { data, channels: info.channels };
}

function makeTargetReticleSvg(anchor, frameIndex) {
  if (!anchor) return "";
  const pulse = Math.sin(frameIndex / 6);
  const outerRadius = 22 + pulse * 2;
  const innerRadius = 12 + pulse * 1.2;
  return [
    `<g transform="translate(${anchor.x.toFixed(1)} ${anchor.y.toFixed(1)})" filter="url(#target-glow)">`,
    `<circle r="${outerRadius.toFixed(1)}" fill="rgba(22,163,74,0.18)" stroke="#16A34A" stroke-width="2.4"/>`,
    `<circle r="${innerRadius.toFixed(1)}" fill="none" stroke="#dcfce7" stroke-width="1.6" opacity="0.95"/>`,
    '<line x1="-36" y1="0" x2="-16" y2="0" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>',
    '<line x1="16" y1="0" x2="36" y2="0" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>',
    '<line x1="0" y1="-36" x2="0" y2="-16" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>',
    '<line x1="0" y1="16" x2="0" y2="36" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>',
    '<circle r="5.2" fill="#dcfce7" stroke="#16A34A" stroke-width="2.2"/>',
    '<circle r="1.8" fill="#052e16"/>',
    "</g>",
  ].join("\n");
}

function makeLabelSvg(framePositions, frameIndex) {
  const pieces = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
    "<defs>",
    '<filter id="label-shadow" x="-40%" y="-80%" width="180%" height="260%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000" flood-opacity="0.65"/></filter>',
    '<filter id="target-glow" x="-80%" y="-80%" width="260%" height="260%"><feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="#16A34A" flood-opacity="0.9"/></filter>',
    "</defs>",
  ];

  for (const [classIdText, point] of Object.entries(framePositions ?? {})) {
    const config = CLASSES.get(Number(classIdText));
    if (!config || !Array.isArray(point)) continue;
    const text = escapeXml(displayLabel(config));
    const [r, g, b] = config.color;
    const fontSize = config.reticle ? 18 : 16;
    const estimatedWidth = Math.max(44, text.length * fontSize * 0.58 + 22);
    const boxHeight = fontSize + 13;
    const x = point[0] * WIDTH;
    const y = point[1] * HEIGHT + (config.reticle ? -34 : 0);
    const boxX = Math.max(10, Math.min(WIDTH - estimatedWidth - 10, x - estimatedWidth / 2));
    const boxY = Math.max(10, Math.min(HEIGHT - boxHeight - 10, y - boxHeight / 2));
    const fill = config.reticle ? "#dcfce7" : "#fff";
    pieces.push('<g filter="url(#label-shadow)">');
    pieces.push(`<rect x="${boxX.toFixed(1)}" y="${boxY.toFixed(1)}" width="${estimatedWidth.toFixed(1)}" height="${boxHeight}" fill="rgba(0,0,0,0.76)" stroke="rgb(${r},${g},${b})" stroke-width="${config.reticle ? 2 : 1.4}"/>`);
    pieces.push(`<text x="${(boxX + estimatedWidth / 2).toFixed(1)}" y="${(boxY + boxHeight / 2 + 1).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="700" fill="${fill}">${text}</text>`);
    pieces.push("</g>");
  }

  for (const [classIdText, point] of Object.entries(framePositions ?? {})) {
    const config = CLASSES.get(Number(classIdText));
    if (!config?.reticle || !Array.isArray(point)) continue;
    pieces.push(makeTargetReticleSvg({ x: point[0] * WIDTH, y: point[1] * HEIGHT }, frameIndex));
  }

  pieces.push("</svg>");
  return Buffer.from(pieces.join("\n"));
}

function buildOverlayBuffers(mask, frameIndex) {
  const pixelCount = WORK_WIDTH * WORK_HEIGHT;
  const fill = Buffer.alloc(pixelCount * 4);
  const glow = Buffer.alloc(pixelCount * 4);
  const core = Buffer.alloc(pixelCount * 4);
  const halo = Buffer.alloc(pixelCount * 4);
  const highlight = Buffer.alloc(pixelCount * 4);

  for (let y = 0; y < WORK_HEIGHT; y += 1) {
    for (let x = 0; x < WORK_WIDTH; x += 1) {
      const sourceIndex = (y * WORK_WIDTH + x) * mask.channels;
      const classId = mask.data[sourceIndex];
      const config = CLASSES.get(classId);
      if (!config) continue;

      const outputIndex = (y * WORK_WIDTH + x) * 4;
      const style = styleFor(config);
      const [r, g, b] = config.color;
      fill[outputIndex] = r;
      fill[outputIndex + 1] = g;
      fill[outputIndex + 2] = b;
      fill[outputIndex + 3] = style.fill;

      const left = x > 0 ? mask.data[(y * WORK_WIDTH + x - 1) * mask.channels] : 0;
      const right = x < WORK_WIDTH - 1 ? mask.data[(y * WORK_WIDTH + x + 1) * mask.channels] : 0;
      const up = y > 0 ? mask.data[((y - 1) * WORK_WIDTH + x) * mask.channels] : 0;
      const down = y < WORK_HEIGHT - 1 ? mask.data[((y + 1) * WORK_WIDTH + x) * mask.channels] : 0;
      if (left === classId && right === classId && up === classId && down === classId) continue;
      if (((x + y + frameIndex * 2) % 38) >= 24) continue;

      halo[outputIndex] = r;
      halo[outputIndex + 1] = g;
      halo[outputIndex + 2] = b;
      halo[outputIndex + 3] = style.halo;

      glow[outputIndex] = r;
      glow[outputIndex + 1] = g;
      glow[outputIndex + 2] = b;
      glow[outputIndex + 3] = style.glow;

      core[outputIndex] = config.reticle ? 220 : 255;
      core[outputIndex + 1] = config.reticle ? 252 : 255;
      core[outputIndex + 2] = config.reticle ? 231 : 255;
      core[outputIndex + 3] = style.core;

      highlight[outputIndex] = 255;
      highlight[outputIndex + 1] = 255;
      highlight[outputIndex + 2] = 255;
      highlight[outputIndex + 3] = config.role === "target" ? 70 : 42;
    }
  }

  return { fill, halo, glow, core, highlight };
}

async function renderOverlayFrame(frame, outputPath, frameIndex, labelPositions) {
  const mask = await readMask(frame.maskPath);
  const overlay = buildOverlayBuffers(mask, frameIndex);
  const fillPng = await sharp(overlay.fill, {
    raw: { width: WORK_WIDTH, height: WORK_HEIGHT, channels: 4 },
  }).png().toBuffer();
  const haloPng = await sharp(overlay.halo, {
    raw: { width: WORK_WIDTH, height: WORK_HEIGHT, channels: 4 },
  }).blur(3.5).png().toBuffer();
  const glowPng = await sharp(overlay.glow, {
    raw: { width: WORK_WIDTH, height: WORK_HEIGHT, channels: 4 },
  }).blur(0.9).png().toBuffer();
  const corePng = await sharp(overlay.core, {
    raw: { width: WORK_WIDTH, height: WORK_HEIGHT, channels: 4 },
  }).dilate(2).png().toBuffer();
  const highlightPng = await sharp(overlay.highlight, {
    raw: { width: WORK_WIDTH, height: WORK_HEIGHT, channels: 4 },
  }).dilate(1).png().toBuffer();
  const labelSvg = makeLabelSvg(labelPositions[String(frame.frameNumber)], frameIndex);

  await sharp({
    create: {
      width: WIDTH,
      height: HEIGHT,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([
      { input: fillPng, blend: "over" },
      { input: haloPng, blend: "over" },
      { input: glowPng, blend: "over" },
      { input: corePng, blend: "over" },
      { input: highlightPng, blend: "over" },
      { input: labelSvg, blend: "over" },
    ])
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
  console.log(`Rendering overlay frames ${start + 1}-${end + 1}/${frames.length}`);
  console.log(`Workers: ${options.workers}`);
  console.log(`Output: ${options.outDir}`);

  const started = Date.now();
  let cursor = start;
  let done = 0;
  const total = end - start + 1;

  async function workerLoop() {
    while (cursor <= end) {
      const index = cursor;
      cursor += 1;
      const frame = frames[index];
      const outputPath = path.join(options.outDir, `overlay_${String(frame.frameNumber).padStart(6, "0")}.png`);
      if (options.force || !fs.existsSync(outputPath)) {
        await renderOverlayFrame(frame, outputPath, index, labelPositions);
      }
      done += 1;
      if (done % 10 === 0 || done === total) {
        const fps = done / ((Date.now() - started) / 1000);
        process.stdout.write(`\r${done}/${total} frames — ${fps.toFixed(1)} fps`);
      }
    }
  }

  await Promise.all(Array.from(
    { length: Math.min(options.workers, total) },
    () => workerLoop(),
  ));
  process.stdout.write("\nDone.\n");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
