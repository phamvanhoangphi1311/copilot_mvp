#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Build a clean 16:9 H.264 proxy video for export_vid2_p2 from frames/.
 * This uses an internal _proxy_sequence folder instead of ffmpeg concat, so it avoids DTS/PTS warnings.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const DATASET = "export_vid2_p2";
const DATASET_ROOT = path.join(ROOT, DATASET);
const FRAMES_DIR = path.join(DATASET_ROOT, "frames");
const SEQUENCE_DIR = path.join(DATASET_ROOT, "_proxy_sequence");
const WIDTH = 1920;
const HEIGHT = 1080;

function parseArgs(argv) {
  const options = { fps: 21, crf: 18, preset: "slow", rebuildSequence: true };
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, rawValue = "true"] = arg.slice(2).split("=");
    if (key === "fps") options.fps = Number(rawValue);
    else if (key === "crf") options.crf = Number(rawValue);
    else if (key === "preset") options.preset = rawValue;
    else if (key === "keep-sequence") options.rebuildSequence = false;
  }
  if (!Number.isFinite(options.fps) || options.fps <= 0) options.fps = 21;
  if (!Number.isFinite(options.crf) || options.crf < 0) options.crf = 18;
  return options;
}

function frameNumberFromName(file) {
  const match = path.basename(file).match(/(\d+)/g);
  if (!match?.length) return 0;
  return Number(match[match.length - 1]);
}

function pad6(value) {
  return String(value).padStart(6, "0");
}

function listFrames() {
  if (!fs.existsSync(FRAMES_DIR)) throw new Error(`Missing frames directory: ${FRAMES_DIR}`);
  const frames = fs.readdirSync(FRAMES_DIR)
    .filter((file) => /^frame_\d+\.(png|jpg|jpeg)$/i.test(file))
    .sort((a, b) => frameNumberFromName(a) - frameNumberFromName(b));
  if (!frames.length) throw new Error(`No frame_*.png/jpg files found in ${FRAMES_DIR}`);
  return frames;
}

function recreateSequence(frames) {
  fs.rmSync(SEQUENCE_DIR, { recursive: true, force: true });
  fs.mkdirSync(SEQUENCE_DIR, { recursive: true });

  for (let i = 0; i < frames.length; i += 1) {
    const source = path.join(FRAMES_DIR, frames[i]);
    const target = path.join(SEQUENCE_DIR, `frame_${pad6(i)}.png`);
    try {
      fs.symlinkSync(source, target);
    } catch {
      fs.copyFileSync(source, target);
    }
  }
}

function writeManifest(frames, fps, outputFile) {
  const manifestFrames = frames.map((file, sequenceIndex) => {
    const frameNumber = frameNumberFromName(file);
    const padded = pad6(frameNumber);
    return {
      sequenceIndex,
      timeSeconds: sequenceIndex / fps,
      frameNumber,
      frameFile: file,
      semanticFile: `pred_${padded}.png`,
      jsonFile: `ann_${padded}.json`,
    };
  });

  const manifest = {
    dataset: DATASET,
    fps,
    width: WIDTH,
    height: HEIGHT,
    frameCount: frames.length,
    durationSeconds: frames.length / fps,
    firstFrameNumber: manifestFrames[0]?.frameNumber ?? null,
    lastFrameNumber: manifestFrames.at(-1)?.frameNumber ?? null,
    proxyVideoFile: path.basename(outputFile),
    hasProxyVideo: fs.existsSync(outputFile),
    frames: manifestFrames,
  };

  fs.writeFileSync(path.join(DATASET_ROOT, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const frames = listFrames();
  const outputFile = path.join(DATASET_ROOT, `export_vid2_p2_fps${options.fps}_proxy.mp4`);

  if (options.rebuildSequence) recreateSequence(frames);

  console.log(`Dataset: ${DATASET_ROOT}`);
  console.log(`Frames:  ${frames.length}`);
  console.log(`FPS:     ${options.fps}`);
  console.log(`Output:  ${outputFile}`);

  const inputPattern = path.join(SEQUENCE_DIR, "frame_%06d.png");
  const args = [
    "-y",
    "-hide_banner",
    "-loglevel", "warning",
    "-framerate", String(options.fps),
    "-start_number", "0",
    "-i", inputPattern,
    "-frames:v", String(frames.length),
    "-an",
    "-vf", `scale=${WIDTH}:${HEIGHT}:flags=lanczos,format=yuv420p`,
    "-c:v", "libx264",
    "-preset", options.preset,
    "-crf", String(options.crf),
    "-movflags", "+faststart",
    outputFile,
  ];

  const result = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);

  writeManifest(frames, options.fps, outputFile);
  const sizeMb = fs.statSync(outputFile).size / 1024 / 1024;
  console.log(`Saved -> ${outputFile}`);
  console.log(`Size:  ${sizeMb.toFixed(1)} MB`);
  console.log(`Manifest -> ${path.join(DATASET_ROOT, "manifest.json")}`);
}

main();
