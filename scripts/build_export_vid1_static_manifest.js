#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DATASET_ROOT = path.join(ROOT, "export_vid1");
const PUBLIC_ROOT = path.join(ROOT, "public", "export_vid1");
const FPS = 10;
const WIDTH = 1920;
const HEIGHT = 1080;

function ensureSymlink(target, linkPath) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  fs.rmSync(linkPath, { force: true, recursive: true });
  const relativeTarget = path.relative(path.dirname(linkPath), target);
  fs.symlinkSync(relativeTarget, linkPath);
}

function getFrames() {
  const frameDir = path.join(DATASET_ROOT, "frames");
  return fs.readdirSync(frameDir)
    .filter((file) => /^frame_\d+\.png$/i.test(file))
    .sort()
    .map((file, sequenceIndex) => {
      const frameNumber = Number(file.match(/(\d+)/)?.[1] ?? sequenceIndex);
      return {
        sequenceIndex,
        frameNumber,
        timeSeconds: sequenceIndex / FPS,
        overlayFile: `overlay_${String(frameNumber).padStart(6, "0")}.png`,
      };
    });
}

const frames = getFrames();
const manifest = {
  dataset: "export_vid1",
  buildId: String(Date.now()),
  fps: FPS,
  width: WIDTH,
  height: HEIGHT,
  frameCount: frames.length,
  durationSeconds: frames.length / FPS,
  firstFrameNumber: frames[0]?.frameNumber ?? null,
  lastFrameNumber: frames.at(-1)?.frameNumber ?? null,
  videoSrc: "/export_vid1/video.mp4",
  overlayBasePath: "/export_vid1/overlay_frames",
  frames,
};

fs.mkdirSync(PUBLIC_ROOT, { recursive: true });
fs.writeFileSync(path.join(PUBLIC_ROOT, "manifest.json"), JSON.stringify(manifest));
ensureSymlink(path.join(DATASET_ROOT, "export_vid1_fps10_proxy.mp4"), path.join(PUBLIC_ROOT, "video.mp4"));
ensureSymlink(path.join(DATASET_ROOT, "overlay_frames"), path.join(PUBLIC_ROOT, "overlay_frames"));

console.log(`Static manifest: ${path.join(PUBLIC_ROOT, "manifest.json")}`);
console.log(`Video symlink:    ${path.join(PUBLIC_ROOT, "video.mp4")}`);
console.log(`Overlay symlink:  ${path.join(PUBLIC_ROOT, "overlay_frames")}`);
console.log(`Frames:           ${frames.length}`);
