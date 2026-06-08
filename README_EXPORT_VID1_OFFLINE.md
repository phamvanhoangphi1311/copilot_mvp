# export_vid1 offline video renderer

## Install

```bash
cd ~/copilot_mvp
python3 -m venv .venv_export
source .venv_export/bin/activate
pip install -r requirements_export_vid1.txt
sudo apt-get update && sudo apt-get install -y ffmpeg
```

## Render final video

```bash
python scripts/render_export_vid1_final_video.py
```

Output:

```text
public/export_vid1_final/export_vid1_overlay_final.mp4
public/export_vid1_final/render_report.csv
public/export_vid1_final/manifest.json
```

## Render first 100 frames for quick check

```bash
python scripts/render_export_vid1_final_video.py --max-frames 100 --keep-frames
```

## Strict full class / full label mode

Default already keeps labels for all classes that exist in the mask. If you want to be even stricter:

```bash
python scripts/render_export_vid1_final_video.py \
  --min-component-area 1 \
  --min-label-pixels 1 \
  --keep-frames
```

## Install simple video-only Next page

```bash
bash scripts/install_export_vid1_final_player.sh
pnpm dev
```

Then open:

```text
http://localhost:3000/final
```

## Important design choices

- No centroid.
- Label anchor = `cv2.distanceTransform` pole inside the mask.
- Labels are not hidden because of overlap. They are nudged and connected by a leader line.
- Overlay is burned into a normal `.mp4`, so no React/canvas flicker.
