#!/usr/bin/env python3
from __future__ import annotations

import argparse, json, math, os, re, shutil, subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

Point = Tuple[float, float]

@dataclass(frozen=True)
class ClassConfig:
    id: int
    label: str
    short: str
    role: str
    color: str
    interest: bool

# Colors tuned to follow the user's legend intent. If exact hex needs tuning,
# edit only this table.
CLASS_CONFIGS: List[ClassConfig] = [
    ClassConfig(1,  "Phrenic nerve",                 "PN",  "danger",  "#FF4D4F", True),
    ClassConfig(2,  "Pericardium",                   "PC",  "context", "#4ADE80", True),
    ClassConfig(3,  "Epicardial adipose tissue",     "EAT", "context", "#FACC15", False),
    ClassConfig(4,  "Epicardial fat on aortic",      "EFA", "caution", "#F59E0B", False),
    ClassConfig(5,  "Aortic root",                   "AR",  "target",  "#22C55E", False),
    ClassConfig(6,  "Auricles",                      "AU",  "danger",  "#FB7185", False),
    ClassConfig(7,  "Pericardium boundary",          "PB",  "caution", "#A855F7", True),
    ClassConfig(8,  "Needle holders",                "NH",  "tool",    "#60A5FA", True),
    ClassConfig(9,  "Cardioplegia cannula",          "CC",  "tool",    "#06B6D4", True),
    ClassConfig(10, "Surgical pledget",              "SP",  "tool",    "#FDE047", True),
    ClassConfig(11, "Electrocautery",                "EC",  "tool",    "#3B82F6", True),
    ClassConfig(12, "Chitwood aortic cross-clamp",   "CA",  "tool",    "#7DD3FC", True),
    ClassConfig(13, "Left suction tube",             "LS",  "tool",    "#A3E635", True),
    ClassConfig(14, "Snare tubing",                  "ST",  "tool",    "#F472B6", True),
    ClassConfig(15, "Right ventricle",               "RV",  "danger",  "#F43F5E", False),
    ClassConfig(16, "Long forceps",                  "LF",  "tool",    "#67E8F9", True),
]
CLASS_BY_ID = {c.id: c for c in CLASS_CONFIGS}
CLASS_BY_LABEL = {c.label: c for c in CLASS_CONFIGS}
CLASS_BY_LABEL["Right atrium"] = CLASS_BY_ID[6]


def parse_hex(hex_color: str):
    h = hex_color.lstrip('#')
    return int(h[0:2],16), int(h[2:4],16), int(h[4:6],16)

def rgba(hex_color: str, a: float):
    r,g,b = parse_hex(hex_color)
    return (r,g,b,max(0,min(255,int(round(a*255)))))

def load_json(p: Path):
    with p.open('r', encoding='utf-8') as f:
        return json.load(f)

def normalize_polygons(points_obj: object) -> List[List[dict]]:
    if not isinstance(points_obj, list) or not points_obj:
        return []
    first = points_obj[0]
    if isinstance(first, dict) and 'x' in first and 'y' in first:
        return [points_obj]
    return [poly for poly in points_obj if isinstance(poly, list) and poly]

def polygon_to_pixels(poly: Sequence[dict], w: int, h: int, aa: int) -> List[Point]:
    pts = []
    for p in poly:
        try:
            pts.append((float(p['x'])*w*aa, float(p['y'])*h*aa))
        except Exception:
            pass
    return pts

def polygon_area(poly: Sequence[dict]) -> float:
    pts = [(float(p.get('x',0)), float(p.get('y',0))) for p in poly]
    if len(pts) < 3:
        return 0.0
    a = 0.0
    for i,(x1,y1) in enumerate(pts):
        x2,y2 = pts[(i+1)%len(pts)]
        a += x1*y2 - x2*y1
    return abs(a)/2

def point_in_poly(x: float, y: float, pts: Sequence[Tuple[float,float]]) -> bool:
    inside = False
    j = len(pts)-1
    for i in range(len(pts)):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if ((yi > y) != (yj > y)) and (x < (xj-xi)*(y-yi)/((yj-yi) or 1e-9)+xi):
            inside = not inside
        j = i
    return inside

def distance_to_edges(x: float, y: float, pts: Sequence[Tuple[float,float]]) -> float:
    best = float('inf')
    for a,b in zip(pts, list(pts[1:]) + [pts[0]]):
        ax,ay = a; bx,by = b
        dx,dy = bx-ax, by-ay
        denom = dx*dx + dy*dy
        if denom <= 1e-9:
            d = math.hypot(x-ax, y-ay)
        else:
            t = max(0.0,min(1.0,((x-ax)*dx + (y-ay)*dy)/denom))
            px,py = ax + t*dx, ay + t*dy
            d = math.hypot(x-px, y-py)
        best = min(best, d)
    return best

def fallback_polylabel(zone: dict) -> Optional[Tuple[float,float]]:
    polys = normalize_polygons(zone.get('points'))
    if not polys:
        return None
    poly = max(polys, key=polygon_area)
    pts = [(float(p.get('x',0)), float(p.get('y',0))) for p in poly if 'x' in p and 'y' in p]
    if len(pts) < 3:
        return None
    minx,maxx = min(x for x,_ in pts), max(x for x,_ in pts)
    miny,maxy = min(y for _,y in pts), max(y for _,y in pts)
    best = None
    for grid in [16,16,16]:
        if best is None:
            xs = np.linspace(minx,maxx,grid)
            ys = np.linspace(miny,maxy,grid)
        else:
            cx,cy,_ = best
            sx = max((maxx-minx)/grid, 1e-4)
            sy = max((maxy-miny)/grid, 1e-4)
            xs = np.linspace(max(minx,cx-sx), min(maxx,cx+sx), grid)
            ys = np.linspace(max(miny,cy-sy), min(maxy,cy+sy), grid)
        for yy in ys:
            for xx in xs:
                if not point_in_poly(float(xx), float(yy), pts):
                    continue
                d = distance_to_edges(float(xx), float(yy), pts)
                if best is None or d > best[2]:
                    best = (float(xx), float(yy), d)
    return None if best is None else (best[0], best[1])

def stable_anchor(last: Dict[int, Tuple[float,float]], key: int, x: float, y: float) -> Tuple[float,float]:
    prev = last.get(key)
    if prev is None:
        last[key]=(x,y)
        return x,y
    dist = math.hypot(prev[0]-x, prev[1]-y)
    if dist > 240:
        out = (x,y)
    else:
        out = (prev[0]*0.72 + x*0.28, prev[1]*0.72 + y*0.28)
    last[key]=out
    return out

def load_font(size: int, bold: bool=True):
    candidates = [
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' if bold else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
        '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf' if bold else '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf',
    ]
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size=size)
    return ImageFont.load_default()

def config_for_zone(zone: dict) -> ClassConfig:
    label = str(zone.get('label','Unknown'))
    cfg = CLASS_BY_LABEL.get(label)
    if cfg:
        return cfg
    role = str(zone.get('role','context'))
    short = ''.join([w[:1].upper() for w in label.split()[:2]]) or label[:2].upper()
    return ClassConfig(-1, label, short, role, '#FFFFFF', False)

def fill_alpha(cfg: ClassConfig) -> float:
    # High transparency = mostly see-through. Around 90% transparent fill.
    if cfg.role == 'target':
        return 0.11
    if cfg.interest:
        return 0.10
    return 0.08

def draw_dashed_polyline(draw: ImageDraw.ImageDraw, pts: Sequence[Point], fill, width: int, dash: float, gap: float, closed: bool=True):
    if len(pts) < 2:
        return
    seq = list(pts)
    if closed:
        seq.append(seq[0])
    for a,b in zip(seq[:-1], seq[1:]):
        x1,y1 = a; x2,y2 = b
        dx,dy = x2-x1, y2-y1
        length = math.hypot(dx,dy)
        if length <= 1e-6:
            continue
        ux,uy = dx/length, dy/length
        pos = 0.0
        while pos < length:
            end = min(pos+dash, length)
            sx,sy = x1 + ux*pos, y1 + uy*pos
            ex,ey = x1 + ux*end, y1 + uy*end
            draw.line((sx,sy,ex,ey), fill=fill, width=width)
            pos += dash + gap

def style_for(cfg: ClassConfig, aa: int):
    if cfg.role == 'target':
        return dict(glow=rgba(cfg.color,0.95), core=(255,255,255,245), glow_w=max(1,int(5*aa)), core_w=max(1,int(2*aa)), dash=8*aa, gap=6*aa)
    if cfg.interest:
        return dict(glow=rgba(cfg.color,0.92), core=(255,255,255,235), glow_w=max(1,int(4*aa)), core_w=max(1,int(2*aa)), dash=8*aa, gap=6*aa)
    return dict(glow=rgba(cfg.color,0.78), core=(255,255,255,220), glow_w=max(1,int(3*aa)), core_w=max(1,int(1.6*aa)), dash=7*aa, gap=6*aa)

def draw_target_reticle(layer: Image.Image, cfg: ClassConfig, x: float, y: float, aa: int):
    glow = Image.new('RGBA', layer.size, (0,0,0,0))
    gd = ImageDraw.Draw(glow)
    color = rgba(cfg.color, 1.0)
    outer = 20*aa; inner = 10*aa; long = 34*aa; short = 15*aa; dot = 4*aa
    gd.ellipse((x-outer,y-outer,x+outer,y+outer), fill=rgba(cfg.color,0.16), outline=rgba(cfg.color,0.75), width=max(1,int(2*aa)))
    gd.line((x-long,y, x-short,y), fill=rgba(cfg.color,0.72), width=max(1,int(3*aa)))
    gd.line((x+short,y, x+long,y), fill=rgba(cfg.color,0.72), width=max(1,int(3*aa)))
    gd.line((x,y-long, x,y-short), fill=rgba(cfg.color,0.72), width=max(1,int(3*aa)))
    gd.line((x,y+short, x,y+long), fill=rgba(cfg.color,0.72), width=max(1,int(3*aa)))
    glow = glow.filter(ImageFilter.GaussianBlur(3*aa))
    layer.alpha_composite(glow)
    d = ImageDraw.Draw(layer)
    d.ellipse((x-outer,y-outer,x+outer,y+outer), fill=rgba(cfg.color,0.16), outline=color, width=max(1,int(2*aa)))
    d.ellipse((x-inner,y-inner,x+inner,y+inner), outline=(255,255,255,220), width=max(1,int(1.5*aa)))
    d.ellipse((x-dot,y-dot,x+dot,y+dot), fill=(255,255,255,255), outline=color, width=max(1,int(1.2*aa)))

def draw_abbrev_label(draw: ImageDraw.ImageDraw, cfg: ClassConfig, x: float, y: float, w: int, h: int, aa: int):
    label = cfg.short
    important = cfg.interest or cfg.role == 'target'
    fs = int((17 if important else 14) * aa)
    font = load_font(fs, bold=True)
    bbox = draw.textbbox((0,0), label, font=font)
    tw, th = bbox[2]-bbox[0], bbox[3]-bbox[1]
    pad_x = int((10 if important else 8) * aa)
    pad_y = int((6 if important else 5) * aa)
    box_w = tw + pad_x*2
    box_h = th + pad_y*2
    bx = max(int(10*aa), min(w*aa - box_w - int(10*aa), int(x - box_w/2)))
    by = max(int(10*aa), min(h*aa - box_h - int(10*aa), int(y - box_h/2)))
    shadow = int(2*aa)
    draw.rounded_rectangle((bx+shadow, by+shadow, bx+box_w+shadow, by+box_h+shadow), radius=int(6*aa), fill=(0,0,0,90))
    fill_bg = (8,10,16, 190 if important else 155)
    border = rgba(cfg.color, 0.95 if important else 0.85)
    draw.rounded_rectangle((bx, by, bx+box_w, by+box_h), radius=int(6*aa), fill=fill_bg, outline=border, width=max(1,int((2 if important else 1.5)*aa)))
    tx = bx + box_w/2
    ty = by + box_h/2 - th/2 - bbox[1]
    draw.text((tx,ty), label, font=font, fill=(255,255,255,255), anchor='ma')

def draw_legend(base: Image.Image, present_ids: List[int], aa: int, mode: str='all'):
    if mode == 'present':
        items = [CLASS_BY_ID[i] for i in CLASS_BY_ID if i in present_ids]
    else:
        items = CLASS_CONFIGS
    if not items:
        return
    layer = Image.new('RGBA', base.size, (0,0,0,0))
    d = ImageDraw.Draw(layer)
    W,H = base.size
    font_title = load_font(16*aa, bold=True)
    font_item = load_font(13*aa, bold=False)
    font_abbr = load_font(13*aa, bold=True)
    col_count = 2
    row_h = int(17*aa)
    title_h = int(26*aa)
    sw = int(10*aa)
    gap = int(8*aa)
    inner_pad = int(12*aa)
    col_w = int(210*aa)
    rows = math.ceil(len(items)/col_count)
    box_w = inner_pad*2 + col_count*col_w + (col_count-1)*int(10*aa)
    box_h = inner_pad*2 + title_h + rows*row_h + int(8*aa)
    x2 = W - int(18*aa)
    y2 = H - int(18*aa)
    x1 = x2 - box_w
    y1 = y2 - box_h
    d.rounded_rectangle((x1+int(3*aa), y1+int(3*aa), x2+int(3*aa), y2+int(3*aa)), radius=int(12*aa), fill=(0,0,0,70))
    d.rounded_rectangle((x1,y1,x2,y2), radius=int(12*aa), fill=(8,10,16,165), outline=(255,255,255,60), width=max(1,int(1.2*aa)))
    d.text((x1+inner_pad, y1+inner_pad-2*aa), 'Legend', font=font_title, fill=(255,255,255,240))
    start_y = y1 + inner_pad + title_h
    for idx,cfg in enumerate(items):
        col = idx // rows
        row = idx % rows
        cx = x1 + inner_pad + col*(col_w + int(10*aa))
        cy = start_y + row*row_h
        d.rectangle((cx, cy + int(3*aa), cx+sw, cy+int(3*aa)+sw), fill=rgba(cfg.color,0.95), outline=(255,255,255,80))
        d.text((cx+sw+gap, cy), cfg.short, font=font_abbr, fill=(255,255,255,255))
        d.text((cx+sw+gap+int(24*aa), cy), cfg.label, font=font_item, fill=(230,233,240,230))
    base.alpha_composite(layer)

def find_frames_dir(root: Path) -> Path:
    for p in [root/'export_vid1'/'frames', root/'public'/'export_vid1'/'frames']:
        if p.exists(): return p
    raise FileNotFoundError('Cannot find export_vid1/frames')

def build_video(frame_dir: Path, out_video: Path, fps: float):
    if shutil.which('ffmpeg') is None:
        raise RuntimeError('ffmpeg not found. Install: sudo apt-get install -y ffmpeg')
    out_video.parent.mkdir(parents=True, exist_ok=True)
    cmd = ['ffmpeg','-y','-framerate',str(fps),'-i',str(frame_dir/'frame_%06d.png'),'-c:v','libx264','-preset','medium','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',str(out_video)]
    subprocess.run(cmd, check=True)

def render_frame(frame_path: Path, record: dict, label_positions: dict, last_anchors: Dict[int,Tuple[float,float]], aa: int, legend_mode: str='all') -> Image.Image:
    base = Image.open(frame_path).convert('RGB')
    w,h = base.size
    hi = base.resize((w*aa,h*aa), Image.Resampling.LANCZOS).convert('RGBA')

    fill_layer = Image.new('RGBA', hi.size, (0,0,0,0))
    glow_layer = Image.new('RGBA', hi.size, (0,0,0,0))
    core_layer = Image.new('RGBA', hi.size, (0,0,0,0))
    fd = ImageDraw.Draw(fill_layer, 'RGBA')
    gd = ImageDraw.Draw(glow_layer, 'RGBA')
    cd = ImageDraw.Draw(core_layer, 'RGBA')

    zones = list(record.get('zones', []))
    zones.sort(key=lambda z: 1 if config_for_zone(z).role == 'target' else 0)
    present_ids: List[int] = []

    # Overlay for ALL zones in points.json.
    for zone in zones:
        cfg = config_for_zone(zone)
        if cfg.id >= 0:
            present_ids.append(cfg.id)
        sty = style_for(cfg, aa)
        for poly in normalize_polygons(zone.get('points')):
            pts = polygon_to_pixels(poly, w, h, aa)
            if len(pts) < 3:
                continue
            fd.polygon(pts, fill=rgba(cfg.color, fill_alpha(cfg)))
            draw_dashed_polyline(gd, pts, fill=sty['glow'], width=sty['glow_w'], dash=sty['dash'], gap=sty['gap'])
            draw_dashed_polyline(cd, pts, fill=sty['core'], width=sty['core_w'], dash=sty['dash'], gap=sty['gap'])

    hi.alpha_composite(fill_layer)
    hi.alpha_composite(glow_layer.filter(ImageFilter.GaussianBlur(max(1,int(2*aa)))))
    hi.alpha_composite(core_layer)

    label_layer = Image.new('RGBA', hi.size, (0,0,0,0))
    ld = ImageDraw.Draw(label_layer, 'RGBA')
    frame_num = int(record.get('frameNum') or int(re.search(r'(\d+)', record.get('image','0')).group(1)))
    frame_pos = label_positions.get(str(frame_num), {}) if isinstance(label_positions, dict) else {}

    # One badge per zone/class entry; no hiding by overlap policy.
    for phase in ['reticle','label']:
        for zone in zones:
            cfg = config_for_zone(zone)
            if cfg.id >= 0 and str(cfg.id) in frame_pos:
                nx,ny = map(float, frame_pos[str(cfg.id)])
            else:
                fb = fallback_polylabel(zone)
                if fb is None:
                    continue
                nx,ny = fb
            x,y = nx*w*aa, ny*h*aa
            key = cfg.id if cfg.id >= 0 else abs(hash(cfg.label))%100000
            x,y = stable_anchor(last_anchors, key, x, y)
            if phase == 'reticle' and cfg.role == 'target':
                draw_target_reticle(label_layer, cfg, x, y, aa)
            elif phase == 'label':
                y_shift = 32*aa if cfg.role == 'target' else 0
                draw_abbrev_label(ld, cfg, x, y - y_shift, w, h, aa)

    hi.alpha_composite(label_layer)
    draw_legend(hi, sorted(set(present_ids)), aa, mode=legend_mode)
    return hi.resize((w,h), Image.Resampling.LANCZOS).convert('RGB')

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.')
    ap.add_argument('--points', default='export_vid1/points.json')
    ap.add_argument('--label-positions', default='export_vid1/label_positions.json')
    ap.add_argument('--frames-dir', default=None)
    ap.add_argument('--out', default='public/export_vid1_final_points/export_vid1_points_style_final_v2.mp4')
    ap.add_argument('--work-dir', default='public/export_vid1_final_points/frames_v2')
    ap.add_argument('--fps', type=float, default=10)
    ap.add_argument('--start', type=int, default=0)
    ap.add_argument('--max-frames', type=int, default=100)
    ap.add_argument('--aa', type=int, default=2)
    ap.add_argument('--keep-frames', action='store_true')
    ap.add_argument('--legend-mode', choices=['all','present'], default='all')
    args = ap.parse_args()

    root = Path(args.root).expanduser().resolve()
    points = load_json((root/args.points).resolve())
    label_positions = load_json((root/args.label_positions).resolve())
    frames_dir = Path(args.frames_dir).expanduser().resolve() if args.frames_dir else find_frames_dir(root)
    out_video = (root/args.out).resolve()
    work_dir = (root/args.work_dir).resolve()
    start = max(0,args.start)
    end = len(points) if args.max_frames <= 0 else min(len(points), start+args.max_frames)
    subset = points[start:end]
    if work_dir.exists():
        shutil.rmtree(work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)

    print(f'Rendering {len(subset)} frames')
    report = ['seq,frameNum,image,zones,labels_drawn,missing_labelpos\n']
    last_anchors: Dict[int,Tuple[float,float]] = {}
    for out_idx, record in enumerate(subset):
        img_name = record.get('image')
        frame_path = frames_dir / img_name
        if not frame_path.exists():
            frame_num = int(record.get('frameNum') or re.search(r'(\d+)', img_name).group(1))
            frame_path = frames_dir / f'frame_{frame_num:06d}.png'
        if not frame_path.exists():
            raise FileNotFoundError(frame_path)
        img = render_frame(frame_path, record, label_positions, last_anchors, max(1,args.aa), legend_mode=args.legend_mode)
        out_path = work_dir / f'frame_{out_idx:06d}.png'
        img.save(out_path, compress_level=1)
        frame_num = record.get('frameNum','')
        frame_pos = label_positions.get(str(frame_num), {}) if isinstance(label_positions, dict) else {}
        missing = 0
        labels_drawn = 0
        for z in record.get('zones',[]):
            cfg = config_for_zone(z)
            labels_drawn += 1
            if cfg.id >= 0 and str(cfg.id) not in frame_pos:
                missing += 1
        report.append(f"{out_idx},{frame_num},{img_name},{len(record.get('zones',[]))},{labels_drawn},{missing}\n")
        if (out_idx+1)%25 == 0 or out_idx+1 == len(subset):
            print(f'  {out_idx+1}/{len(subset)}')
    out_video.parent.mkdir(parents=True, exist_ok=True)
    report_path = out_video.parent / 'render_points_style_report_v2.csv'
    report_path.write_text(''.join(report), encoding='utf-8')
    build_video(work_dir, out_video, args.fps)
    print(f'Saved video:  {out_video}')
    print(f'Saved report: {report_path}')
    if not args.keep_frames:
        shutil.rmtree(work_dir)
    else:
        print(f'Kept frames:  {work_dir}')
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
