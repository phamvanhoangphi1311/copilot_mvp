#!/usr/bin/env python3
"""
render_export_vid1_final_video.py

Offline renderer for export_vid1 surgical awareness demo.

Goal:
  - Read original frames + semantic masks directly.
  - Burn overlay + full labels into every frame.
  - Export a stable MP4 that can be played like a normal video.

This script intentionally does NOT use centroid and does NOT hide labels because
of overlap. Label anchor = distance-transform pole inside the segmentation mask.
If labels collide, they are nudged and connected by a leader line, but still drawn.

Expected project layout:
  copilot_mvp/
    export_vid1/
      frames/frame_002450.png
      masks/semantic/pred_002450.png
    public/

Output default:
  public/export_vid1_final/export_vid1_overlay_final.mp4
  public/export_vid1_final/render_report.csv
  public/export_vid1_final/manifest.json

Usage:
  python scripts/render_export_vid1_final_video.py
  python scripts/render_export_vid1_final_video.py --keep-frames
  python scripts/render_export_vid1_final_video.py --max-frames 100
  python scripts/render_export_vid1_final_video.py --min-component-area 1 --min-label-pixels 1
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

import cv2
import numpy as np

Point = Tuple[int, int]
BBox = Tuple[int, int, int, int]


@dataclass(frozen=True)
class ClassConfig:
    label: str
    short: str
    role: str
    color_hex: str
    fill_alpha: float
    line_width: int = 2
    reticle: bool = False

    @property
    def bgr(self) -> Tuple[int, int, int]:
        value = self.color_hex.lstrip("#")
        r = int(value[0:2], 16)
        g = int(value[2:4], 16)
        b = int(value[4:6], 16)
        return (b, g, r)


# Style close to the existing Feature-3 / vector overlay look:
# light transparent fill, dashed contour, black label badge, green target reticle.
CLASSES: Dict[int, ClassConfig] = {
    1: ClassConfig("Phrenic nerve", "PN", "danger", "#38BDF8", 0.055, 2),
    2: ClassConfig("Pericardium", "PC", "context", "#22C55E", 0.045, 2),
    3: ClassConfig("Epicardial adipose tissue", "EAT", "context", "#F97316", 0.040, 2),
    4: ClassConfig("Epicardial fat on aortic", "EF", "caution", "#F59E0B", 0.060, 2),
    5: ClassConfig("Aortic root", "AR", "target", "#16A34A", 0.075, 2, True),
    6: ClassConfig("Right atrium", "RA", "avoid", "#EF4444", 0.060, 2),
    7: ClassConfig("Pericardium boundary", "PB", "caution", "#A3E635", 0.050, 2),
    8: ClassConfig("Needle holders", "NH", "tool", "#88EEFF", 0.045, 2),
    9: ClassConfig("Cardioplegia cannula", "CC", "tool", "#60A5FA", 0.045, 2),
    10: ClassConfig("Surgical pledget", "SP", "tool", "#FDE047", 0.050, 2),
    11: ClassConfig("Electrocautery", "EC", "tool", "#FB7185", 0.045, 2),
    12: ClassConfig("Chitwood aortic cross clamp", "CAC", "tool", "#C084FC", 0.045, 2),
    13: ClassConfig("Left suction tube", "LS", "tool", "#67E8F9", 0.045, 2),
    14: ClassConfig("Snare tubing", "ST", "tool", "#F0ABFC", 0.045, 2),
    15: ClassConfig("Right ventricle", "RV", "avoid", "#F43F5E", 0.060, 2),
    16: ClassConfig("Long forceps", "LF", "tool", "#93C5FD", 0.045, 2),
}

ROLE_DRAW_ORDER = {
    "context": 0,
    "tool": 1,
    "caution": 2,
    "avoid": 3,
    "danger": 3,
    "target": 4,
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Render export_vid1 overlay into a final MP4.")
    parser.add_argument("--root", default=".", help="Project root. Default: current directory.")
    parser.add_argument("--dataset", default="export_vid1", help="Dataset folder under root. Default: export_vid1.")
    parser.add_argument("--frames-dir", default=None, help="Override frames directory.")
    parser.add_argument("--masks-dir", default=None, help="Override semantic masks directory.")
    parser.add_argument("--out-dir", default="public/export_vid1_final", help="Output directory.")
    parser.add_argument("--out-video", default="export_vid1_overlay_final.mp4", help="Output MP4 filename.")
    parser.add_argument("--fps", type=float, default=10.0, help="Output FPS. Default: 10.")
    parser.add_argument("--start-frame", type=int, default=None, help="First real frame number to render, e.g. 2450.")
    parser.add_argument("--end-frame", type=int, default=None, help="Last real frame number to render, inclusive.")
    parser.add_argument("--max-frames", type=int, default=None, help="Debug only: render first N matched frames.")
    parser.add_argument("--min-component-area", type=float, default=1.0, help="Small component cutoff in pixels. Default 1 = keep almost everything.")
    parser.add_argument("--min-label-pixels", type=int, default=1, help="Class must have at least this many pixels to label. Default 1.")
    parser.add_argument("--dash-length", type=float, default=12.0, help="Dashed contour dash length in pixels.")
    parser.add_argument("--gap-length", type=float, default=7.0, help="Dashed contour gap length in pixels.")
    parser.add_argument("--label-font-scale", type=float, default=0.52, help="OpenCV font scale for labels.")
    parser.add_argument("--label-thickness", type=int, default=1, help="OpenCV text thickness.")
    parser.add_argument("--no-anchor-ema", action="store_true", help="Disable temporal smoothing of label anchors.")
    parser.add_argument("--ema", type=float, default=0.72, help="Previous-anchor weight for EMA. Higher = smoother. Default 0.72.")
    parser.add_argument("--crf", type=int, default=18, help="ffmpeg H.264 CRF. Lower = higher quality. Default 18.")
    parser.add_argument("--preset", default="medium", help="ffmpeg x264 preset. Default: medium.")
    parser.add_argument("--ffmpeg", default="ffmpeg", help="ffmpeg executable path. Default: ffmpeg.")
    parser.add_argument("--keep-frames", action="store_true", help="Keep rendered frames under out-dir/frames for debugging.")
    parser.add_argument("--frame-ext", choices=["jpg", "png"], default="jpg", help="Temp/debug frame format. Default jpg for speed/size.")
    parser.add_argument("--jpg-quality", type=int, default=96, help="JPEG quality when --frame-ext jpg. Default 96.")
    parser.add_argument("--no-video", action="store_true", help="Render frames/report only, skip ffmpeg MP4 creation.")
    return parser.parse_args()


def frame_number_from_name(path: Path) -> Optional[int]:
    m = re.search(r"(\d+)", path.name)
    if not m:
        return None
    return int(m.group(1))


def discover_frames(frames_dir: Path, masks_dir: Path, args: argparse.Namespace) -> List[Tuple[int, Path, Path]]:
    if not frames_dir.exists():
        raise FileNotFoundError(f"Frames dir not found: {frames_dir}")
    if not masks_dir.exists():
        raise FileNotFoundError(f"Masks dir not found: {masks_dir}")

    frame_files = sorted([p for p in frames_dir.iterdir() if p.is_file() and re.match(r"frame_\d+\.(png|jpg|jpeg)$", p.name, re.I)])
    records: List[Tuple[int, Path, Path]] = []
    for frame_path in frame_files:
        frame_number = frame_number_from_name(frame_path)
        if frame_number is None:
            continue
        if args.start_frame is not None and frame_number < args.start_frame:
            continue
        if args.end_frame is not None and frame_number > args.end_frame:
            continue
        mask_path = masks_dir / f"pred_{frame_number:06d}.png"
        if not mask_path.exists():
            continue
        records.append((frame_number, frame_path, mask_path))

    if args.max_frames is not None:
        records = records[: args.max_frames]
    if not records:
        raise RuntimeError(f"No matched frame/mask pairs found in {frames_dir} and {masks_dir}")
    return records


def read_class_map(mask_path: Path, size_wh: Tuple[int, int]) -> np.ndarray:
    mask = cv2.imread(str(mask_path), cv2.IMREAD_UNCHANGED)
    if mask is None:
        raise RuntimeError(f"Cannot read mask: {mask_path}")
    if mask.ndim == 3:
        # Dataset uses class id in the first channel. For OpenCV-loaded PNG this is channel 0.
        class_map = mask[:, :, 0]
    else:
        class_map = mask
    target_w, target_h = size_wh
    if class_map.shape[1] != target_w or class_map.shape[0] != target_h:
        class_map = cv2.resize(class_map, (target_w, target_h), interpolation=cv2.INTER_NEAREST)
    return class_map.astype(np.uint8, copy=False)


def binary_for_class(class_map: np.ndarray, class_id: int) -> np.ndarray:
    return (class_map == class_id).astype(np.uint8) * 255


def find_contours(binary: np.ndarray, min_area: float) -> List[np.ndarray]:
    contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    kept: List[np.ndarray] = []
    for contour in contours:
        area = cv2.contourArea(contour)
        # For very thin labels/lines, contourArea can be 0 although pixels exist.
        if area >= min_area or len(contour) >= 2:
            kept.append(contour)
    return kept


def pole_anchor(binary: np.ndarray, min_pixels: int) -> Optional[Tuple[float, float, int, float]]:
    pixel_count = int(cv2.countNonZero(binary))
    if pixel_count < min_pixels:
        return None
    dist = cv2.distanceTransform(binary, cv2.DIST_L2, 5)
    _, max_val, _, max_loc = cv2.minMaxLoc(dist)
    if max_loc is None:
        return None
    x, y = max_loc
    return float(x), float(y), pixel_count, float(max_val)


def ema_point(prev: Optional[Tuple[float, float]], cur: Tuple[float, float], weight_prev: float) -> Tuple[float, float]:
    if prev is None:
        return cur
    a = max(0.0, min(0.98, weight_prev))
    return (prev[0] * a + cur[0] * (1.0 - a), prev[1] * a + cur[1] * (1.0 - a))


def blend_fill(img: np.ndarray, contours: Sequence[np.ndarray], color: Tuple[int, int, int], alpha: float) -> np.ndarray:
    if not contours or alpha <= 0:
        return img
    layer = img.copy()
    cv2.drawContours(layer, list(contours), -1, color, thickness=cv2.FILLED, lineType=cv2.LINE_AA)
    return cv2.addWeighted(layer, alpha, img, 1.0 - alpha, 0)


def draw_dashed_line(
    img: np.ndarray,
    p1: Tuple[float, float],
    p2: Tuple[float, float],
    color: Tuple[int, int, int],
    thickness: int,
    dash_len: float,
    gap_len: float,
) -> None:
    x1, y1 = p1
    x2, y2 = p2
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    if length < 1e-6:
        return
    ux, uy = dx / length, dy / length
    period = max(1.0, dash_len + gap_len)
    t = 0.0
    while t < length:
        start = t
        end = min(t + dash_len, length)
        sx, sy = x1 + ux * start, y1 + uy * start
        ex, ey = x1 + ux * end, y1 + uy * end
        cv2.line(
            img,
            (int(round(sx)), int(round(sy))),
            (int(round(ex)), int(round(ey))),
            color,
            thickness,
            lineType=cv2.LINE_AA,
        )
        t += period


def draw_dashed_contour(
    img: np.ndarray,
    contour: np.ndarray,
    color: Tuple[int, int, int],
    thickness: int,
    dash_len: float,
    gap_len: float,
) -> None:
    if contour is None or len(contour) < 2:
        return
    peri = cv2.arcLength(contour, True)
    epsilon = max(0.8, min(3.0, 0.0025 * peri))
    approx = cv2.approxPolyDP(contour, epsilon, True)
    pts = approx.reshape(-1, 2).astype(float)
    if len(pts) < 2:
        return
    for i in range(len(pts)):
        p1 = tuple(pts[i])
        p2 = tuple(pts[(i + 1) % len(pts)])
        draw_dashed_line(img, p1, p2, color, thickness, dash_len, gap_len)


def draw_contour_style(
    img: np.ndarray,
    contours: Sequence[np.ndarray],
    cfg: ClassConfig,
    dash_len: float,
    gap_len: float,
) -> np.ndarray:
    if not contours:
        return img
    color = cfg.bgr

    # Soft glow layer, then crisp dashed contour.
    glow = img.copy()
    for contour in contours:
        draw_dashed_contour(glow, contour, color, cfg.line_width + 4, dash_len, gap_len)
    img = cv2.addWeighted(glow, 0.22, img, 0.78, 0)

    for contour in contours:
        draw_dashed_contour(img, contour, color, cfg.line_width, dash_len, gap_len)
    return img


def bbox_overlap(a: BBox, b: BBox, pad: int = 4) -> bool:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    return not (ax2 + pad < bx1 or bx2 + pad < ax1 or ay2 + pad < by1 or by2 + pad < ay1)


def overlap_area(a: BBox, b: BBox) -> int:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    x1, y1 = max(ax1, bx1), max(ay1, by1)
    x2, y2 = min(ax2, bx2), min(ay2, by2)
    if x2 <= x1 or y2 <= y1:
        return 0
    return (x2 - x1) * (y2 - y1)


def clamp_label_box(x: int, y: int, w: int, h: int, image_w: int, image_h: int) -> Tuple[int, int, BBox]:
    x = max(4, min(x, image_w - w - 4))
    y = max(4, min(y, image_h - h - 4))
    return x, y, (x, y, x + w, y + h)


def choose_label_box(
    anchor: Tuple[float, float],
    label_w: int,
    label_h: int,
    placed: Sequence[BBox],
    image_w: int,
    image_h: int,
) -> Tuple[int, int, BBox]:
    ax, ay = anchor
    # First candidate: centered slightly above anchor. Then a deterministic radial search.
    offsets: List[Tuple[int, int]] = [(int(-label_w / 2), -label_h - 12)]
    radii = [12, 26, 44, 64, 86, 112, 144]
    angles = [-90, -45, 0, 45, 90, 135, 180, -135]
    for r in radii:
        for deg in angles:
            rad = math.radians(deg)
            offsets.append((int(math.cos(rad) * r - label_w / 2), int(math.sin(rad) * r - label_h / 2)))

    best: Optional[Tuple[int, int, BBox, int]] = None
    for ox, oy in offsets:
        x, y, box = clamp_label_box(int(round(ax + ox)), int(round(ay + oy)), label_w, label_h, image_w, image_h)
        score = sum(overlap_area(box, existing) for existing in placed)
        if score == 0:
            return x, y, box
        if best is None or score < best[3]:
            best = (x, y, box, score)
    assert best is not None
    return best[0], best[1], best[2]


def draw_label_badge(
    img: np.ndarray,
    text: str,
    anchor: Tuple[float, float],
    color: Tuple[int, int, int],
    placed: List[BBox],
    font_scale: float,
    text_thickness: int,
) -> BBox:
    image_h, image_w = img.shape[:2]
    font = cv2.FONT_HERSHEY_SIMPLEX
    (tw, th), baseline = cv2.getTextSize(text, font, font_scale, text_thickness)
    pad_x, pad_y = 8, 5
    label_w = tw + pad_x * 2 + 5
    label_h = th + baseline + pad_y * 2
    x, y, box = choose_label_box(anchor, label_w, label_h, placed, image_w, image_h)

    ax, ay = int(round(anchor[0])), int(round(anchor[1]))
    cx, cy = x + label_w // 2, y + label_h // 2
    if math.hypot(cx - ax, cy - ay) > 28:
        cv2.line(img, (ax, ay), (cx, cy), color, 1, lineType=cv2.LINE_AA)

    # Shadow
    cv2.rectangle(img, (x + 2, y + 2), (x + label_w + 2, y + label_h + 2), (0, 0, 0), -1, lineType=cv2.LINE_AA)
    # Badge body
    cv2.rectangle(img, (x, y), (x + label_w, y + label_h), (4, 8, 12), -1, lineType=cv2.LINE_AA)
    cv2.rectangle(img, (x, y), (x + label_w, y + label_h), color, 1, lineType=cv2.LINE_AA)
    # Left accent bar
    cv2.rectangle(img, (x, y), (x + 4, y + label_h), color, -1, lineType=cv2.LINE_AA)
    # Text
    text_org = (x + pad_x + 4, y + pad_y + th)
    cv2.putText(img, text, text_org, font, font_scale, (255, 255, 255), text_thickness, lineType=cv2.LINE_AA)

    placed.append(box)
    return box


def draw_target_reticle(img: np.ndarray, center: Tuple[float, float], color: Tuple[int, int, int]) -> None:
    x, y = int(round(center[0])), int(round(center[1]))
    # Glow
    cv2.circle(img, (x, y), 24, color, 2, lineType=cv2.LINE_AA)
    cv2.circle(img, (x, y), 36, color, 1, lineType=cv2.LINE_AA)
    # Crosshair gaps
    for r1, r2 in [(10, 32)]:
        cv2.line(img, (x - r2, y), (x - r1, y), color, 2, lineType=cv2.LINE_AA)
        cv2.line(img, (x + r1, y), (x + r2, y), color, 2, lineType=cv2.LINE_AA)
        cv2.line(img, (x, y - r2), (x, y - r1), color, 2, lineType=cv2.LINE_AA)
        cv2.line(img, (x, y + r1), (x, y + r2), color, 2, lineType=cv2.LINE_AA)
    cv2.circle(img, (x, y), 4, (245, 255, 245), -1, lineType=cv2.LINE_AA)
    cv2.circle(img, (x, y), 4, color, 1, lineType=cv2.LINE_AA)


def render_one_frame(
    frame: np.ndarray,
    class_map: np.ndarray,
    args: argparse.Namespace,
    anchor_state: Dict[int, Tuple[float, float]],
) -> Tuple[np.ndarray, List[Dict[str, object]]]:
    out = frame.copy()
    h, w = out.shape[:2]
    present_ids = [int(v) for v in np.unique(class_map) if int(v) != 0]
    present_ids.sort(key=lambda cid: (ROLE_DRAW_ORDER.get(CLASSES.get(cid, ClassConfig(f"Class {cid}", str(cid), "context", "#FFFFFF", 0)).role, 0), cid))

    records: List[Dict[str, object]] = []
    per_class: Dict[int, Dict[str, object]] = {}

    for cid in present_ids:
        cfg = CLASSES.get(cid, ClassConfig(f"Class {cid}", str(cid), "context", "#FFFFFF", 0.040, 2))
        binary = binary_for_class(class_map, cid)
        contours = find_contours(binary, args.min_component_area)
        anchor_info = pole_anchor(binary, args.min_label_pixels)
        pixel_count = int(cv2.countNonZero(binary))
        per_class[cid] = {
            "cfg": cfg,
            "binary": binary,
            "contours": contours,
            "anchor_info": anchor_info,
            "pixel_count": pixel_count,
        }

        # Fill first, class-by-class, so all classes present are visible.
        if contours:
            out = blend_fill(out, contours, cfg.bgr, cfg.fill_alpha)

    # Contours after all fills.
    for cid in present_ids:
        item = per_class[cid]
        cfg: ClassConfig = item["cfg"]  # type: ignore[assignment]
        contours: Sequence[np.ndarray] = item["contours"]  # type: ignore[assignment]
        if contours:
            out = draw_contour_style(out, contours, cfg, args.dash_length, args.gap_length)

    # Reticles and labels. Never hide by overlap; nudge if necessary.
    placed: List[BBox] = []
    for cid in present_ids:
        item = per_class[cid]
        cfg: ClassConfig = item["cfg"]  # type: ignore[assignment]
        anchor_info = item["anchor_info"]
        pixel_count: int = item["pixel_count"]  # type: ignore[assignment]
        contours: Sequence[np.ndarray] = item["contours"]  # type: ignore[assignment]
        label_status = "drawn"

        if anchor_info is None:
            label_status = "no_anchor"
            anchor_xy = None
        else:
            raw_x, raw_y, _, distance = anchor_info
            cur = (float(raw_x), float(raw_y))
            if args.no_anchor_ema:
                anchor_xy = cur
            else:
                anchor_xy = ema_point(anchor_state.get(cid), cur, args.ema)
            anchor_state[cid] = anchor_xy

            if cfg.reticle:
                draw_target_reticle(out, anchor_xy, cfg.bgr)
            draw_label_badge(out, cfg.label, anchor_xy, cfg.bgr, placed, args.label_font_scale, args.label_thickness)

        records.append({
            "class_id": cid,
            "label": cfg.label,
            "role": cfg.role,
            "pixels": pixel_count,
            "contours": len(contours),
            "label_status": label_status,
            "anchor_x": None if anchor_xy is None else round(float(anchor_xy[0]), 2),
            "anchor_y": None if anchor_xy is None else round(float(anchor_xy[1]), 2),
        })

    # Remove anchors for classes absent in this frame to avoid dragging future re-entries too much.
    for cid in list(anchor_state.keys()):
        if cid not in present_ids:
            del anchor_state[cid]

    return out, records


def write_frame(path: Path, image: np.ndarray, args: argparse.Namespace) -> None:
    if args.frame_ext == "jpg":
        ok = cv2.imwrite(str(path), image, [int(cv2.IMWRITE_JPEG_QUALITY), int(args.jpg_quality)])
    else:
        ok = cv2.imwrite(str(path), image, [int(cv2.IMWRITE_PNG_COMPRESSION), 3])
    if not ok:
        raise RuntimeError(f"Cannot write frame: {path}")


def run_ffmpeg(frames_dir: Path, out_video: Path, fps: float, args: argparse.Namespace) -> None:
    pattern = str(frames_dir / f"frame_%06d.{args.frame_ext}")
    cmd = [
        args.ffmpeg,
        "-y",
        "-framerate",
        str(fps),
        "-i",
        pattern,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        str(args.crf),
        "-preset",
        args.preset,
        "-movflags",
        "+faststart",
        str(out_video),
    ]
    print("\nFFmpeg:")
    print(" ".join(cmd))
    subprocess.run(cmd, check=True)


def main() -> int:
    args = parse_args()
    root = Path(args.root).resolve()
    dataset_root = root / args.dataset
    frames_dir = Path(args.frames_dir).resolve() if args.frames_dir else dataset_root / "frames"
    masks_dir = Path(args.masks_dir).resolve() if args.masks_dir else dataset_root / "masks" / "semantic"
    out_dir = (root / args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    out_video = out_dir / args.out_video
    report_path = out_dir / "render_report.csv"
    manifest_path = out_dir / "manifest.json"

    records = discover_frames(frames_dir, masks_dir, args)
    print(f"Matched frames: {len(records)}")
    print(f"Frames dir:     {frames_dir}")
    print(f"Masks dir:      {masks_dir}")
    print(f"Out dir:        {out_dir}")
    print(f"Out video:      {out_video}")

    temp_ctx = None
    if args.keep_frames:
        render_frames_dir = out_dir / "frames"
        if render_frames_dir.exists():
            shutil.rmtree(render_frames_dir)
        render_frames_dir.mkdir(parents=True, exist_ok=True)
    else:
        temp_ctx = tempfile.TemporaryDirectory(prefix="export_vid1_render_")
        render_frames_dir = Path(temp_ctx.name)

    anchor_state: Dict[int, Tuple[float, float]] = {}
    report_rows: List[Dict[str, object]] = []
    start = time.time()
    width = height = None

    for idx, (frame_number, frame_path, mask_path) in enumerate(records):
        frame = cv2.imread(str(frame_path), cv2.IMREAD_COLOR)
        if frame is None:
            raise RuntimeError(f"Cannot read frame: {frame_path}")
        height, width = frame.shape[:2]
        class_map = read_class_map(mask_path, (width, height))
        rendered, frame_class_records = render_one_frame(frame, class_map, args, anchor_state)
        out_frame_path = render_frames_dir / f"frame_{idx:06d}.{args.frame_ext}"
        write_frame(out_frame_path, rendered, args)

        for row in frame_class_records:
            report_rows.append({
                "sequence_index": idx,
                "frame_number": frame_number,
                "frame_file": frame_path.name,
                **row,
            })

        if idx == 0 or (idx + 1) % 25 == 0 or (idx + 1) == len(records):
            elapsed = time.time() - start
            rate = (idx + 1) / elapsed if elapsed > 0 else 0
            eta = (len(records) - idx - 1) / rate if rate > 0 else 0
            print(f"\rRendered {idx + 1}/{len(records)} ({(idx + 1) / len(records) * 100:.1f}%) — {rate:.1f} fps — ETA {eta:.0f}s", end="", flush=True)
    print("\n")

    # Write CSV report for quick debugging: every class that was present is listed.
    with report_path.open("w", newline="", encoding="utf-8") as f:
        fieldnames = [
            "sequence_index", "frame_number", "frame_file", "class_id", "label", "role",
            "pixels", "contours", "label_status", "anchor_x", "anchor_y",
        ]
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(report_rows)

    if not args.no_video:
        if shutil.which(args.ffmpeg) is None:
            raise RuntimeError(f"ffmpeg not found: {args.ffmpeg}. Install ffmpeg or pass --no-video.")
        run_ffmpeg(render_frames_dir, out_video, args.fps, args)

    manifest = {
        "dataset": args.dataset,
        "renderer": "render_export_vid1_final_video.py",
        "fps": args.fps,
        "width": width,
        "height": height,
        "frameCount": len(records),
        "durationSeconds": len(records) / args.fps,
        "firstFrameNumber": records[0][0],
        "lastFrameNumber": records[-1][0],
        "videoSrc": f"/{Path(args.out_dir).as_posix().replace('public/', '')}/{args.out_video}",
        "report": "render_report.csv",
        "fullLabels": True,
        "usesCentroid": False,
        "labelAnchor": "cv2.distanceTransform pole-of-inaccessibility",
    }
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    print("DONE")
    print(f"Video:   {out_video}")
    print(f"Report:  {report_path}")
    print(f"Manifest:{manifest_path}")
    if args.keep_frames:
        print(f"Frames:  {render_frames_dir}")

    if temp_ctx is not None:
        temp_ctx.cleanup()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
