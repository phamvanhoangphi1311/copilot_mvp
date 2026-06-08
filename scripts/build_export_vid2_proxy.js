#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const DATASET = path.join(ROOT, "export_vid2_p1");
const FRAMES_DIR = path.join(DATASET, "frames");
const OUT_FILE = path.join(DATASET, "export_vid2_p1_fps21_proxy.mp4");

function parseArgs(argv) {
  const opts = {
    fps: 21,
    crf: 18,
    preset: "slow",
    out: OUT_FILE,
  };

  for (const arg of argv) {
    if (arg.startsWith("--fps=")) opts.fps = Number(arg.split("=")[1]);
    else if (arg.startsWith("--crf=")) opts.crf = Number(arg.split("=")[1]);
    else if (arg.startsWith("--preset=")) opts.preset = arg.split("=")[1];
    else if (arg.startsWith("--out=")) opts.out = path.resolve(arg.split("=")[1]);
  }

  return opts;
}

function frameNumberFromFile(file) {
  const match = file.match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

function escapeConcatPath(filePath) {
  return filePath.replace(/'/g, "'\\''");
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const files = fs.readdirSync(FRAMES_DIR)
    .filter((file) => /^frame_\d+\.png$/i.test(file))
    .sort((a, b) => frameNumberFromFile(a) - frameNumberFromFile(b));

  if (!files.length) throw new Error(`No frame_*.png found in ${FRAMES_DIR}`);

  const listFile = path.join(os.tmpdir(), `export_vid2_frames_${Date.now()}.txt`);
  fs.writeFileSync(
    listFile,
    files.map((file) => `file '${escapeConcatPath(path.join(FRAMES_DIR, file))}'`).join("\n"),
  );

  fs.mkdirSync(path.dirname(opts.out), { recursive: true });

  const args = [
    "-y",
    "-r", String(opts.fps),
    "-f", "concat",
    "-safe", "0",
    "-i", listFile,
    "-an",
    "-vf", "scale=1920:1080:flags=lanczos,format=yuv420p",
    "-c:v", "libx264",
    "-preset", opts.preset,
    "-crf", String(opts.crf),
    "-movflags", "+faststart",
    opts.out,
  ];

  console.log(`Frames: ${files.length}`);
  console.log(`FPS: ${opts.fps}`);
  console.log(`Output: ${opts.out}`);
  console.log(`ffmpeg ${args.join(" ")}`);

  const result = spawnSync("ffmpeg", args, { stdio: "inherit" });
  fs.rmSync(listFile, { force: true });

  if (result.status !== 0) {
    throw new Error("ffmpeg failed. Check that ffmpeg is installed and frame files are readable.");
  }

  console.log(`Saved video -> ${opts.out}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exit(1);
}
