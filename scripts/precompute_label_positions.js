#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * precompute_label_positions.js
 *
 * Đọc TẤT CẢ mask PNG (export_vid1/masks/semantic/pred_*.png) và compute
 * pole of inaccessibility cho mỗi class trong mỗi frame, song song hóa
 * bằng worker threads để tận dụng nhiều CPU.
 *
 * Output: export_vid1/label_positions.json
 *   {
 *     "2451": { "4": [0.31, 0.52], "5": [0.48, 0.51], ... },
 *     "2452": { ... },
 *     ...
 *   }
 *
 * Vị trí (x, y) là chuẩn hóa [0, 1] = pixel xa biên nhất của class trong
 * frame đó. Runtime nhân với canvas width/height để ra tọa độ pixel.
 *
 * USAGE:
 *   node scripts/precompute_label_positions.js
 *   node scripts/precompute_label_positions.js --workers=16
 *   node scripts/precompute_label_positions.js --frames=100   # test trước
 *   node scripts/precompute_label_positions.js --min-pixels=1 # giữ mọi class có pixel thật
 *   node scripts/precompute_label_positions.js --no-pretty    # output compact (file nhỏ hơn)
 *
 * Yêu cầu: pnpm add -D pngjs   (đã có)
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { Worker } = require("worker_threads");

const ROOT = path.resolve(__dirname, "..");
const DATASET = path.join(ROOT, "export_vid1");
const MASKS_DIR = path.join(DATASET, "masks", "semantic");
const OUT_FILE = path.join(DATASET, "label_positions.json");
const WORKER_FILE = path.join(__dirname, "label_position_worker.js");

function parseArgs(argv) {
  const opts = {
    workers: Math.max(1, Math.min(32, os.cpus().length)),
    frames: Infinity,
    minPixels: 1,
    pretty: true,
    out: OUT_FILE,
  };
  for (const arg of argv) {
    if (arg.startsWith("--workers=")) opts.workers = Math.max(1, Number(arg.split("=")[1]));
    else if (arg.startsWith("--frames=")) opts.frames = Number(arg.split("=")[1]);
    else if (arg.startsWith("--min-pixels=")) opts.minPixels = Math.max(1, Number(arg.split("=")[1]));
    else if (arg === "--no-pretty") opts.pretty = false;
    else if (arg.startsWith("--out=")) opts.out = path.resolve(arg.split("=")[1]);
  }
  return opts;
}

function frameNumberFromFile(file) {
  const m = file.match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(MASKS_DIR)) {
    console.error(`ERROR: masks dir not found: ${MASKS_DIR}`);
    process.exit(1);
  }
  if (!fs.existsSync(WORKER_FILE)) {
    console.error(`ERROR: worker file not found: ${WORKER_FILE}`);
    console.error(`       (phải có label_position_worker.js cùng folder)`);
    process.exit(1);
  }

  const allFiles = fs.readdirSync(MASKS_DIR)
    .filter((f) => /^pred_\d+\.png$/i.test(f))
    .sort()
    .slice(0, opts.frames);

  if (allFiles.length === 0) {
    console.error(`No pred_*.png in ${MASKS_DIR}`);
    process.exit(1);
  }

  console.error(`Found ${allFiles.length} mask files`);
  console.error(`Workers: ${opts.workers}`);
  console.error(`Min pixels per class: ${opts.minPixels}`);
  console.error(`Output:  ${opts.out}`);
  console.error("");

  // Queue
  let cursor = 0;
  const total = allFiles.length;
  const results = {}; // frameNumber → classes map
  let done = 0;
  let errors = 0;
  const startTime = Date.now();
  // Stats
  const classFrequency = new Map();

  const workers = [];
  const workerActive = new Set();

  function logProgress() {
    const elapsed = (Date.now() - startTime) / 1000;
    const fps = done / elapsed;
    const eta = fps > 0 ? ((total - done) / fps).toFixed(0) : "?";
    process.stderr.write(
      `\r  ${done}/${total} (${(done / total * 100).toFixed(1)}%) — ${fps.toFixed(1)} frames/s — ETA ${eta}s   `,
    );
  }

  function dispatchNext(worker) {
    if (cursor >= total) {
      // No more work — release this worker
      workerActive.delete(worker);
      if (workerActive.size === 0) finalize();
      return;
    }
    const file = allFiles[cursor++];
    const frameNumber = frameNumberFromFile(file);
    if (frameNumber == null) {
      // Skip
      setImmediate(() => dispatchNext(worker));
      return;
    }
    worker.postMessage({
      maskPath: path.join(MASKS_DIR, file),
      frameNumber,
      minPixels: opts.minPixels,
    });
  }

  let finalized = false;
  function finalize() {
    if (finalized) return;
    finalized = true;

    process.stderr.write("\n\n");

    // Compose final JSON: { frame: { classId: [x, y] } }  (chỉ x, y để file nhỏ)
    const out = {};
    const frames = Object.keys(results).map(Number).sort((a, b) => a - b);
    for (const f of frames) {
      const classes = results[f];
      out[f] = {};
      for (const [cid, pos] of Object.entries(classes)) {
        out[f][cid] = [pos.x, pos.y];
        classFrequency.set(cid, (classFrequency.get(cid) || 0) + 1);
      }
    }

    const json = opts.pretty
      ? JSON.stringify(out, null, 2)
      : JSON.stringify(out);
    fs.writeFileSync(opts.out, json);

    // Shutdown workers
    for (const w of workers) w.postMessage("shutdown");

    const elapsed = (Date.now() - startTime) / 1000;
    console.error("═══════════ DONE ═══════════");
    console.error(`Frames processed:    ${done}`);
    console.error(`Errors:              ${errors}`);
    console.error(`Time:                ${elapsed.toFixed(1)}s (${(done / elapsed).toFixed(1)} frames/s)`);
    console.error(`Output size:         ${fmtBytes(json.length)}`);
    console.error(`Saved →              ${opts.out}`);
    console.error("");
    console.error("Class frequency (frames a class appears in):");
    const sortedClasses = [...classFrequency.entries()].sort((a, b) => b[1] - a[1]);
    for (const [cid, n] of sortedClasses) {
      console.error(`  class ${String(cid).padStart(2)}  →  ${n} frames`);
    }
  }

  for (let i = 0; i < opts.workers; i += 1) {
    const w = new Worker(WORKER_FILE);
    workers.push(w);
    workerActive.add(w);
    w.on("message", (msg) => {
      done += 1;
      if (msg.ok) {
        results[msg.frameNumber] = msg.classes;
      } else {
        errors += 1;
        if (errors <= 5) {
          process.stderr.write(`\n  ERROR frame ${msg.frameNumber}: ${msg.error}\n`);
        }
      }
      if (done % 25 === 0 || done === total) logProgress();
      dispatchNext(w);
    });
    w.on("error", (err) => {
      console.error(`\nWorker error: ${err.message}`);
      errors += 1;
      workerActive.delete(w);
      if (workerActive.size === 0) finalize();
    });
    w.on("exit", (code) => {
      if (code !== 0 && !finalized) {
        console.error(`\nWorker exited code ${code}`);
      }
    });
    // Prime each worker
    dispatchNext(w);
  }
}

main().catch((err) => {
  console.error(`Fatal: ${err.stack || err.message}`);
  process.exit(1);
});
