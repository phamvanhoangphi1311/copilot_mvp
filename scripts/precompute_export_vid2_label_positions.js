#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { Worker } = require("worker_threads");

const ROOT = path.resolve(__dirname, "..");
const DATASET = path.join(ROOT, "export_vid2_p1");
const MASKS_DIR = path.join(DATASET, "masks", "semantic");
const OUT_FILE = path.join(DATASET, "label_positions.json");
const WORKER_FILE = path.join(__dirname, "label_position_worker.js");

function parseArgs(argv) {
  const opts = {
    workers: Math.max(1, Math.min(32, os.cpus().length)),
    frames: Infinity,
    start: 0,
    minPixels: 1,
    pretty: true,
    out: OUT_FILE,
  };

  for (const arg of argv) {
    if (arg.startsWith("--workers=")) opts.workers = Math.max(1, Number(arg.split("=")[1]));
    else if (arg.startsWith("--frames=")) opts.frames = Number(arg.split("=")[1]);
    else if (arg.startsWith("--start=")) opts.start = Math.max(0, Number(arg.split("=")[1]));
    else if (arg.startsWith("--min-pixels=")) opts.minPixels = Math.max(1, Number(arg.split("=")[1]));
    else if (arg === "--no-pretty") opts.pretty = false;
    else if (arg === "--pretty") opts.pretty = true;
    else if (arg.startsWith("--out=")) opts.out = path.resolve(arg.split("=")[1]);
  }

  return opts;
}

function frameNumberFromFile(file) {
  const match = file.match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(WORKER_FILE)) {
    throw new Error(`Missing ${WORKER_FILE}. Keep your existing scripts/label_position_worker.js from export_vid1.`);
  }

  const allFiles = fs.readdirSync(MASKS_DIR)
    .filter((file) => /^pred_\d+\.png$/i.test(file))
    .sort((a, b) => (frameNumberFromFile(a) ?? 0) - (frameNumberFromFile(b) ?? 0))
    .slice(opts.start, Number.isFinite(opts.frames) ? opts.start + opts.frames : undefined);

  let cursor = 0;
  let done = 0;
  let errors = 0;
  let finalized = false;
  const total = allFiles.length;
  const results = {};
  const workers = [];
  const workerActive = new Set();
  const startTime = Date.now();

  function dispatchNext(worker) {
    if (cursor >= total) {
      workerActive.delete(worker);
      if (workerActive.size === 0) finalize();
      return;
    }

    const file = allFiles[cursor++];
    const frameNumber = frameNumberFromFile(file);
    worker.postMessage({
      maskPath: path.join(MASKS_DIR, file),
      frameNumber,
      minPixels: opts.minPixels,
    });
  }

  function logProgress() {
    const elapsed = (Date.now() - startTime) / 1000;
    const fps = done / Math.max(0.001, elapsed);
    const eta = ((total - done) / Math.max(0.001, fps)).toFixed(0);
    process.stderr.write(`\r  ${done}/${total} (${(done / total * 100).toFixed(1)}%) - ${fps.toFixed(1)} frames/s - ETA ${eta}s   `);
  }

  function finalize() {
    if (finalized) return;
    finalized = true;

    const out = {};
    for (const frame of Object.keys(results).map(Number).sort((a, b) => a - b)) {
      out[frame] = {};
      for (const [cid, pos] of Object.entries(results[frame])) {
        out[frame][cid] = [pos.x, pos.y];
      }
    }

    fs.mkdirSync(path.dirname(opts.out), { recursive: true });
    fs.writeFileSync(opts.out, opts.pretty ? JSON.stringify(out, null, 2) : JSON.stringify(out));
    for (const worker of workers) worker.postMessage("shutdown");
    process.stderr.write(`\nSaved ${Object.keys(out).length} frames to ${opts.out}; errors=${errors}\n`);
  }

  if (total === 0) {
    throw new Error(`No mask files found in ${MASKS_DIR}`);
  }

  console.error(`Found ${total} mask files`);
  console.error(`Workers: ${opts.workers}`);
  console.error(`Output:  ${opts.out}`);

  for (let i = 0; i < Math.min(opts.workers, total); i += 1) {
    const worker = new Worker(WORKER_FILE);
    workers.push(worker);
    workerActive.add(worker);

    worker.on("message", (msg) => {
      done += 1;
      if (msg.ok) {
        results[msg.frameNumber] = msg.classes;
      } else {
        errors += 1;
        if (errors <= 5) process.stderr.write(`\nERROR frame ${msg.frameNumber}: ${msg.error}\n`);
      }
      if (done % 25 === 0 || done === total) logProgress();
      dispatchNext(worker);
    });

    worker.on("error", (error) => {
      errors += 1;
      process.stderr.write(`\nWorker error: ${error.message}\n`);
      workerActive.delete(worker);
      if (workerActive.size === 0) finalize();
    });

    dispatchNext(worker);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exit(1);
});
