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
const OVERLAY_WIDTH = 960;
const OVERLAY_HEIGHT = 540;
const FPS = 10;
const OUTPUT = path.join(DATASET_ROOT, "export_vid1_fps10_overlay_composite.mp4");

const CLASSES = new Map([
  [1, { label: "Phrenic nerve", short: "PN", color: [56, 189, 248], role: "danger" }],
  [4, { label: "Epicardial fat on aortic", short: "EF", color: [245, 158, 11], role: "avoid" }],
  [5, { label: "Aortic root", short: "AR", color: [22, 163, 74], role: "target" }],
  [6, { label: "Right atrium", short: "RA", color: [239, 68, 68], role: "danger" }],
  [7, { label: "Pericardium boundary", short: "PB", color: [163, 230, 53], role: "avoid" }],
  [15, { label: "Right ventricle", short: "RV", color: [244, 63, 94], role: "danger" }],
]);

function parseArgs(argv) {
  const options = {
    output: OUTPUT,
    start: 0,
    end: Number.POSITIVE_INFINITY,
    crf: 12,
    preset: "veryfast",
    keepFrames: false,
  };

  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "output") options.output = path.resolve(rawValue);
    if (key === "start") options.start = Number(rawValue);
    if (key === "end") options.end = Number(rawValue);
    if (key === "crf") options.crf = Number(rawValue);
    if (key === "preset") options.preset = rawValue;
    if (key === "keep-frames") options.keepFrames = rawValue !== "false";
  }

  if (!Number.isFinite(options.start) || options.start < 0) {
    throw new Error("--start must be a non-negative number");
  }
  if (!Number.isFinite(options.crf) || options.crf < 0 || options.crf > 51) {
    throw new Error("--crf must be from 0 to 51");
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

function fillAlpha(role) {
  if (role === "target") return 48;
  if (role === "danger") return 36;
  if (role === "avoid") return 32;
  return 24;
}

function displayLabel(config) {
  return config.role === "target" || config.role === "danger" || config.role === "avoid"
    ? config.label
    : config.short;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function makeLabelSvg(labels, targetAnchor, frameIndex) {
  const pieces = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
    "<defs>",
    '<filter id="label-shadow" x="-40%" y="-80%" width="180%" height="260%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000" flood-opacity="0.65"/></filter>',
    '<filter id="target-glow" x="-80%" y="-80%" width="260%" height="260%"><feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="#16A34A" flood-opacity="0.9"/></filter>',
    "</defs>",
  ];

  if (targetAnchor) {
    const pulse = Math.sin(frameIndex / 6);
    const x = targetAnchor.x;
    const y = targetAnchor.y;
    const outerRadius = 22 + pulse * 2;
    const innerRadius = 12 + pulse * 1.2;
    pieces.push(`<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})" filter="url(#target-glow)">`);
    pieces.push(`<circle r="${outerRadius.toFixed(1)}" fill="rgba(22,163,74,0.18)" stroke="#16A34A" stroke-width="2.4"/>`);
    pieces.push(`<circle r="${innerRadius.toFixed(1)}" fill="none" stroke="#dcfce7" stroke-width="1.6" opacity="0.95"/>`);
    pieces.push('<line x1="-36" y1="0" x2="-16" y2="0" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>');
    pieces.push('<line x1="16" y1="0" x2="36" y2="0" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>');
    pieces.push('<line x1="0" y1="-36" x2="0" y2="-16" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>');
    pieces.push('<line x1="0" y1="16" x2="0" y2="36" stroke="#16A34A" stroke-width="3" stroke-linecap="round"/>');
    pieces.push('<circle r="5.2" fill="#dcfce7" stroke="#16A34A" stroke-width="2.2"/>');
    pieces.push('<circle r="1.8" fill="#052e16"/>');
    pieces.push("</g>");
  }

  for (const label of labels) {
    const text = escapeXml(displayLabel(label.config));
    const [r, g, b] = label.config.color;
    const fontSize = label.config.role === "target" ? 18 : 16;
    const estimatedWidth = Math.max(44, text.length * fontSize * 0.58 + 22);
    const boxHeight = fontSize + 13;
    const boxX = Math.max(10, Math.min(WIDTH - estimatedWidth - 10, label.x - estimatedWidth / 2));
    const boxY = Math.max(10, Math.min(HEIGHT - boxHeight - 10, label.y - boxHeight / 2));
    const fill = label.config.role === "target" ? "#dcfce7" : "#fff";
    pieces.push(`<g filter="url(#label-shadow)">`);
    pieces.push(`<rect x="${boxX.toFixed(1)}" y="${boxY.toFixed(1)}" width="${estimatedWidth.toFixed(1)}" height="${boxHeight}" fill="rgba(0,0,0,0.76)" stroke="rgb(${r},${g},${b})" stroke-width="${label.config.role === "target" ? 2 : 1.4}"/>`);
    pieces.push(`<text x="${(boxX + estimatedWidth / 2).toFixed(1)}" y="${(boxY + boxHeight / 2 + 1).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="700" fill="${fill}">${text}</text>`);
    pieces.push("</g>");
  }

  pieces.push("</svg>");
  return Buffer.from(pieces.join("\n"));
}

async function readMask(maskPath) {
  const { data, info } = await sharp(maskPath)
    .resize(OVERLAY_WIDTH, OVERLAY_HEIGHT, { kernel: "nearest" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  return { data, channels: info.channels };
}

function buildOverlay(mask, frameIndex) {
  const pixelCount = OVERLAY_WIDTH * OVERLAY_HEIGHT;
  const fill = Buffer.alloc(pixelCount * 4);
  const glow = Buffer.alloc(pixelCount * 4);
  const core = Buffer.alloc(pixelCount * 4);
  const stats = new Map();

  for (let y = 0; y < OVERLAY_HEIGHT; y += 1) {
    for (let x = 0; x < OVERLAY_WIDTH; x += 1) {
      const sourceIndex = (y * OVERLAY_WIDTH + x) * mask.channels;
      const classId = mask.data[sourceIndex];
      const config = CLASSES.get(classId);
      if (!config) continue;

      const outputIndex = (y * OVERLAY_WIDTH + x) * 4;
      const [r, g, b] = config.color;
      fill[outputIndex] = r;
      fill[outputIndex + 1] = g;
      fill[outputIndex + 2] = b;
      fill[outputIndex + 3] = fillAlpha(config.role);

      if (x % 9 === 0 && y % 9 === 0) {
        const item = stats.get(classId) ?? { count: 0, x: 0, y: 0, config };
        item.count += 1;
        item.x += x;
        item.y += y;
        stats.set(classId, item);
      }

      const left = x > 0 ? mask.data[(y * OVERLAY_WIDTH + x - 1) * mask.channels] : 0;
      const right = x < OVERLAY_WIDTH - 1 ? mask.data[(y * OVERLAY_WIDTH + x + 1) * mask.channels] : 0;
      const up = y > 0 ? mask.data[((y - 1) * OVERLAY_WIDTH + x) * mask.channels] : 0;
      const down = y < OVERLAY_HEIGHT - 1 ? mask.data[((y + 1) * OVERLAY_WIDTH + x) * mask.channels] : 0;
      const isEdge = left !== classId || right !== classId || up !== classId || down !== classId;
      if (!isEdge) continue;

      const dashed = ((x + y + frameIndex) % 14) < 7;
      if (!dashed) continue;

      glow[outputIndex] = r;
      glow[outputIndex + 1] = g;
      glow[outputIndex + 2] = b;
      glow[outputIndex + 3] = config.role === "target" ? 235 : 205;

      core[outputIndex] = config.role === "target" ? 220 : 255;
      core[outputIndex + 1] = config.role === "target" ? 252 : 255;
      core[outputIndex + 2] = config.role === "target" ? 231 : 255;
      core[outputIndex + 3] = config.role === "target" ? 240 : 205;
    }
  }

  const labels = [];
  let targetAnchor = null;
  for (const [classId, item] of stats.entries()) {
    if (item.count < 8) continue;
    const anchor = {
      x: (item.x / item.count) * (WIDTH / OVERLAY_WIDTH),
      y: (item.y / item.count) * (HEIGHT / OVERLAY_HEIGHT),
    };
    labels.push({ ...anchor, config: item.config });
    if (classId === 5) targetAnchor = anchor;
  }

  return { fill, glow, core, labels, targetAnchor };
}

async function renderFrame(frame, outputPath, sequenceIndex) {
  const mask = await readMask(frame.maskPath);
  const overlay = buildOverlay(mask, sequenceIndex);

  const fillPng = await sharp(overlay.fill, {
    raw: { width: OVERLAY_WIDTH, height: OVERLAY_HEIGHT, channels: 4 },
  }).resize(WIDTH, HEIGHT, { kernel: "nearest" }).png().toBuffer();

  const glowPng = await sharp(overlay.glow, {
    raw: { width: OVERLAY_WIDTH, height: OVERLAY_HEIGHT, channels: 4 },
  }).blur(4).resize(WIDTH, HEIGHT, { kernel: "nearest" }).png().toBuffer();

  const corePng = await sharp(overlay.core, {
    raw: { width: OVERLAY_WIDTH, height: OVERLAY_HEIGHT, channels: 4 },
  }).resize(WIDTH, HEIGHT, { kernel: "nearest" }).png().toBuffer();

  const labelSvg = makeLabelSvg(overlay.labels, overlay.targetAnchor, sequenceIndex);

  await sharp(frame.framePath)
    .resize(WIDTH, HEIGHT, { fit: "fill" })
    .composite([
      { input: fillPng, blend: "over" },
      { input: glowPng, blend: "over" },
      { input: corePng, blend: "over" },
      { input: labelSvg, blend: "over" },
    ])
    .png()
    .toFile(outputPath);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const frames = getFrameFiles();
  const start = Math.min(Math.round(options.start), frames.length - 1);
  const end = Math.min(Math.round(options.end), frames.length - 1);
  if (end < start) throw new Error("--end must be greater than or equal to --start");

  const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), "export-vid1-composite-"));
  try {
    console.log(`Rendering composite frames ${start + 1}-${end + 1}/${frames.length}`);
    for (let index = start; index <= end; index += 1) {
      const outputPath = path.join(frameDir, `frame_${String(index - start + 1).padStart(6, "0")}.png`);
      await renderFrame(frames[index], outputPath, index);
      if ((index - start + 1) % FPS === 0 || index === end) {
        process.stdout.write(`\r${index - start + 1}/${end - start + 1} frames`);
      }
    }
    process.stdout.write("\n");

    fs.mkdirSync(path.dirname(options.output), { recursive: true });
    const ffmpeg = spawnSync("ffmpeg", [
      "-y",
      "-framerate",
      String(FPS),
      "-i",
      path.join(frameDir, "frame_%06d.png"),
      "-c:v",
      "libx264",
      "-preset",
      options.preset,
      "-crf",
      String(options.crf),
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      options.output,
    ], { stdio: "inherit" });

    if (ffmpeg.status !== 0) {
      throw new Error("ffmpeg failed while encoding composite video");
    }

    console.log(`Composite video saved: ${options.output}`);
  } finally {
    if (options.keepFrames) {
      console.log(`Kept frames at ${frameDir}`);
    } else {
      fs.rmSync(frameDir, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
