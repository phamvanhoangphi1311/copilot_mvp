#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid1_full");
const FRAMES_DIR = path.join(DATASET_ROOT, "frames");

function parseArgs(argv) {
  const opts = {
    fps: 10,
    crf: 18,
    preset: "slow",
    width: 1920,
    height: 1080,
    out: path.join(DATASET_ROOT, "export_vid1_full_fps10_proxy.mp4"),
  };

  for (const arg of argv) {
    if (arg.startsWith("--fps=")) opts.fps = Number(arg.split("=")[1]);
    else if (arg.startsWith("--crf=")) opts.crf = Number(arg.split("=")[1]);
    else if (arg.startsWith("--preset=")) opts.preset = arg.split("=")[1];
    else if (arg.startsWith("--width=")) opts.width = Number(arg.split("=")[1]);
    else if (arg.startsWith("--height=")) opts.height = Number(arg.split("=")[1]);
    else if (arg.startsWith("--out=")) opts.out = path.resolve(arg.split("=")[1]);
  }

  opts.out = path.join(DATASET_ROOT, `export_vid1_full_fps${opts.fps}_proxy.mp4`);
  return opts;
}

function frameNumberFromFile(file) {
  const match = file.match(/^frame_(\d+)\.(png|jpg|jpeg)$/i);
  return match ? Number(match[1]) : null;
}

function ensureCleanDir(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function linkOrCopy(src, dst) {
  try {
    fs.symlinkSync(src, dst);
  } catch {
    fs.copyFileSync(src, dst);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(FRAMES_DIR)) {
    throw new Error(`Missing frames dir: ${FRAMES_DIR}`);
  }

  const files = fs.readdirSync(FRAMES_DIR)
    .filter((file) => /^frame_\d+\.(png|jpg|jpeg)$/i.test(file))
    .sort((a, b) => frameNumberFromFile(a) - frameNumberFromFile(b));

  if (!files.length) {
    throw new Error(`No frame_*.png/jpg found in ${FRAMES_DIR}`);
  }

  const workDir = path.join(DATASET_ROOT, "_proxy_sequence");
  ensureCleanDir(workDir);

  const ext = path.extname(files[0]).toLowerCase() || ".png";

  files.forEach((file, idx) => {
    const dst = path.join(workDir, `frame_${String(idx).padStart(6, "0")}${ext}`);
    linkOrCopy(path.join(FRAMES_DIR, file), dst);
  });

  if (fs.existsSync(opts.out)) fs.rmSync(opts.out, { force: true });

  const inputPattern = path.join(workDir, `frame_%06d${ext}`);

  const args = [
    "-y",
    "-hide_banner",
    "-loglevel", "warning",
    "-framerate", String(opts.fps),
    "-start_number", "0",
    "-i", inputPattern,
    "-frames:v", String(files.length),
    "-an",
    "-vf", `scale=${opts.width}:${opts.height}:flags=lanczos,format=yuv420p`,
    "-c:v", "libx264",
    "-preset", opts.preset,
    "-crf", String(opts.crf),
    "-movflags", "+faststart",
    opts.out,
  ];

  console.log(`Dataset: ${DATASET_ROOT}`);
  console.log(`Frames:  ${files.length}`);
  console.log(`FPS:     ${opts.fps}`);
  console.log(`Output:  ${opts.out}`);
  console.log(`ffmpeg ${args.join(" ")}`);

  const result = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error("ffmpeg failed.");
  }

  const manifest = {
    dataset: "export_vid1_full",
    fps: opts.fps,
    width: opts.width,
    height: opts.height,
    frameCount: files.length,
    durationSeconds: files.length / opts.fps,
    proxyVideoFile: path.basename(opts.out),
    firstFrameNumber: frameNumberFromFile(files[0]),
    lastFrameNumber: frameNumberFromFile(files[files.length - 1]),
  };

  fs.writeFileSync(path.join(DATASET_ROOT, "manifest.json"), JSON.stringify(manifest, null, 2));
  fs.rmSync(workDir, { recursive: true, force: true });

  const stat = fs.statSync(opts.out);
  console.log(`Saved -> ${opts.out}`);
  console.log(`Size:  ${(stat.size / 1024 / 1024).toFixed(1)} MB`);
  console.log(`Manifest -> ${path.join(DATASET_ROOT, "manifest.json")}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exit(1);
}
