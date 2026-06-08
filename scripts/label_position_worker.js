#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * label_position_worker.js
 *
 * Worker thread cho precompute_label_positions.js.
 * Nhận 1 mask file path, trả về { classId: [x_norm, y_norm], ... }.
 *
 * Thuật toán: Pole of Inaccessibility — tìm điểm bên trong polygon class
 * xa biên nhất. Đảm bảo label nằm trên pixel thật của class đó (không bao
 * giờ rơi vào vùng trống ở giữa vành khuyên), và 2 class luôn ở 2 nơi
 * khác nhau (mask không cho phép pixel chung class).
 *
 * Implementation: 2-pass distance transform (Chamfer 3-4 approximation) —
 * O(W·H), nhanh & chính xác đủ cho mục đích label placement.
 */

const { parentPort, workerData } = require("worker_threads");
const fs = require("fs");
const { PNG } = require("pngjs");

/**
 * Compute pole of inaccessibility cho 1 class trên mask.
 *
 * Bước 1: tạo binary mask cho class (1 = pixel của class, 0 = khác).
 * Bước 2: 2-pass distance transform — mỗi cell = khoảng cách Chamfer đến
 *   biên (= pixel không thuộc class, kể cả ngoài image).
 * Bước 3: argmax của distance map = pole = điểm xa biên nhất.
 *
 * @returns {[x, y, pixelCount] | null} hoặc null nếu class không đủ pixel
 */
function poleOfInaccessibility(maskData, W, H, classId, minPixels) {
  // Bước 1: binary mask + count pixels
  // dist[i] = INF nếu pixel thuộc class (sẽ relax), 0 nếu không
  // Dùng Uint32Array để có range đủ rộng cho Chamfer (×3, ×4)
  const dist = new Uint32Array(W * H);
  const INF = 0xfffffff;
  let pixelCount = 0;
  for (let i = 0; i < W * H; i += 1) {
    if (maskData[i * 4] === classId) {
      dist[i] = INF;
      pixelCount += 1;
    } else {
      dist[i] = 0;
    }
  }
  if (pixelCount < minPixels) return null;

  // Bước 2: forward pass (top-left → bottom-right)
  // Chamfer 3-4: horizontal/vertical neighbor = +3, diagonal = +4
  // (xấp xỉ Euclidean với sai số ~5%)
  const A = 3; // ngang/dọc
  const B = 4; // chéo

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      // Top-left diag
      if (x > 0 && y > 0) {
        const v = dist[(y - 1) * W + (x - 1)] + B;
        if (v < d) d = v;
      }
      // Top
      if (y > 0) {
        const v = dist[(y - 1) * W + x] + A;
        if (v < d) d = v;
      }
      // Top-right diag
      if (x < W - 1 && y > 0) {
        const v = dist[(y - 1) * W + (x + 1)] + B;
        if (v < d) d = v;
      }
      // Left
      if (x > 0) {
        const v = dist[y * W + (x - 1)] + A;
        if (v < d) d = v;
      }
      dist[i] = d;
    }
  }

  // Bước 2b: backward pass (bottom-right → top-left)
  let bestDist = 0;
  let bestX = -1;
  let bestY = -1;
  for (let y = H - 1; y >= 0; y -= 1) {
    for (let x = W - 1; x >= 0; x -= 1) {
      const i = y * W + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      // Right
      if (x < W - 1) {
        const v = dist[y * W + (x + 1)] + A;
        if (v < d) d = v;
      }
      // Bottom-left diag
      if (x > 0 && y < H - 1) {
        const v = dist[(y + 1) * W + (x - 1)] + B;
        if (v < d) d = v;
      }
      // Bottom
      if (y < H - 1) {
        const v = dist[(y + 1) * W + x] + A;
        if (v < d) d = v;
      }
      // Bottom-right diag
      if (x < W - 1 && y < H - 1) {
        const v = dist[(y + 1) * W + (x + 1)] + B;
        if (v < d) d = v;
      }
      dist[i] = d;
      // Track argmax trong cùng pass này
      if (d > bestDist) {
        bestDist = d;
        bestX = x;
        bestY = y;
      }
    }
  }

  if (bestX < 0) return null;
  return [bestX, bestY, pixelCount];
}

function processOne(maskPath, options = {}) {
  const minPixels = Math.max(1, Number(options.minPixels ?? 1));
  const data = fs.readFileSync(maskPath);
  const png = PNG.sync.read(data);
  const W = png.width;
  const H = png.height;
  const pixels = png.data;

  // Liệt kê tất cả class IDs xuất hiện trong mask (R channel)
  const classIds = new Set();
  for (let i = 0; i < W * H; i += 1) {
    const cid = pixels[i * 4];
    if (cid > 0) classIds.add(cid);
  }

  const result = {};
  for (const classId of classIds) {
    const pole = poleOfInaccessibility(pixels, W, H, classId, minPixels);
    if (!pole) continue;
    const [px, py, count] = pole;
    // Normalize [0,1] from pixel center, not top-left corner.
    result[classId] = {
      x: Number(((px + 0.5) / W).toFixed(6)),
      y: Number(((py + 0.5) / H).toFixed(6)),
      n: count,
    };
  }

  return { width: W, height: H, classes: result };
}

// Main: worker nhận message {maskPath, frameNumber}, gửi lại kết quả
parentPort.on("message", (msg) => {
  if (msg === "shutdown") {
    parentPort.close();
    return;
  }
  try {
    const out = processOne(msg.maskPath, { minPixels: msg.minPixels });
    parentPort.postMessage({ ok: true, frameNumber: msg.frameNumber, ...out });
  } catch (err) {
    parentPort.postMessage({ ok: false, frameNumber: msg.frameNumber, error: err.message });
  }
});

// Touch workerData để tránh lint warning unused
void workerData;
