# Galopprennbahn Bremen — 3D Gaussian Splatting (3DGS) Pipeline

This folder turns your on-site Galopprennbahn Lumix/Sony photos or walkaround videos (e.g. from Google Drive `Laptop Archive/Truth gets Strangert through fiction/Galopprennbahn-SD2` or `Lumix Card Dump 2026-09-23`) into a web-streamable `.spz` or `.ply` Gaussian Splat that mounts directly into the WebGPU open world.

## Step 1 — Extract sharp frames from walkaround clips

```bash
python3 scripts/splat_pipeline/extract_frames.py \
  /path/to/tower_walkaround_1.MOV /path/to/tower_walkaround_2.MOV \
  --fps 1.5 --max-frames 260
```

Best capture tips for the commentator tower:
- Shoot on an **overcast Bremen day** (flat diffuse lighting gives the cleanest relightable splat).
- Walk a full 360° loop around the tower + a second wider loop including the arched glass link, side stair, and adjacent grandstand eaves.

## Step 2 — Train & export `.ply` / `.spz`

```bash
chmod +x scripts/splat_pipeline/train_splat.sh
bash scripts/splat_pipeline/train_splat.sh
```

- **Local AMD / Linux GPU:** [Brush](https://github.com/ArthurBrussee/brush) runs via Vulkan/WGPU without needing NVIDIA CUDA.
- **Fastest web delivery:** Open the exported `.ply` in [SuperSplat](https://superspl.at/editor), trim floating sky artifacts and clear out the 3 window glass panes (so the live 3-floor Muybridge rear-projection shines cleanly through the splat!), and export as compressed **`.spz`** (~5–15 MB instead of 100+ MB).

## Step 3 — Align & lock into the open world

1. Open the app (`npm run dev`), open the **World & 3DGS** drawer, and drag-and-drop your `.spz` / `.ply` / `.ksplat` file onto the canvas or picker.
2. Adjust **Offset X/Y/Z**, **Yaw**, **Scale**, and **Flip Y** until the splat aligns with the live 3-floor projection windows and Rapier stair colliders.
3. Click **Copy manifest JSON**, save your file to `assets/splats/`, and paste the JSON into `assets/splats/manifest.json` with `"enabled": true`.
