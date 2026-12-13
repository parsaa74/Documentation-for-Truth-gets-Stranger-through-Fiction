#!/usr/bin/env bash
# End-to-end 3D Gaussian Splatting training pipeline for Galopprennbahn Bremen.
# Produces a compressed web-ready .ply/.spz ready for assets/splats/.
#
# Prerequisites:
#   - colmap (Structure-from-Motion camera poses)
#   - brush_app (https://github.com/ArthurBrussee/brush — runs on AMD Vulkan/WGPU or CUDA!)
#     OR nerfstudio (`ns-train splatfacto`)
#   - Optional: spz-converter / SuperSplat CLI to compress .ply -> .spz (~10x smaller for web)
set -euo pipefail

WORK_DIR="${1:-scripts/splat_pipeline/work}"
IMAGES_DIR="$WORK_DIR/images"
DB="$WORK_DIR/colmap.db"
SPARSE="$WORK_DIR/sparse"
OUT_PLY="assets/splats/galopprennbahn-tower.ply"

if [[ ! -d "$IMAGES_DIR" ]]; then
  echo "Missing $IMAGES_DIR. Run extract_frames.py first." >&2
  exit 1
fi

mkdir -p "$SPARSE" "$(dirname "$OUT_PLY")"

echo "1/3 Running COLMAP SfM camera alignment..."
colmap feature_extractor \
  --database_path "$DB" \
  --image_path "$IMAGES_DIR" \
  --ImageReader.single_camera 1 \
  --ImageReader.camera_model OPENCV

colmap exhaustive_matcher --database_path "$DB"
colmap mapper --database_path "$DB" --image_path "$IMAGES_DIR" --output_path "$SPARSE"

echo "2/3 Training 3D Gaussian Splat..."
if command -v brush_app >/dev/null 2>&1; then
  brush_app "$WORK_DIR" --total-steps 20000 --export-path "$(dirname "$OUT_PLY")" --export-name "$(basename "$OUT_PLY")"
elif command -v ns-train >/dev/null 2>&1; then
  ns-train splatfacto --data "$WORK_DIR" --output-dir "$WORK_DIR/ns" --max-num-iterations 20000
  echo "Export with: ns-export gaussian-splat --load-config $WORK_DIR/ns/.../config.yml --output-dir assets/splats"
else
  echo "Neither brush_app nor ns-train found on PATH."
  echo "Install Brush (works on AMD Vulkan/WGPU & CUDA): https://github.com/ArthurBrussee/brush"
  echo "Or upload $WORK_DIR (images/ + sparse/0/) to a Colab GPU / PostShot / SuperSplat."
  exit 0
fi

echo "3/3 Done! Drop $OUT_PLY (or convert to .spz via SuperSplat) into the app's 3DGS Studio drawer to calibrate."
