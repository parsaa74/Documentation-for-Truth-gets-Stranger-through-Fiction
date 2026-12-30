#!/usr/bin/env python3
"""Clean flat baked 2D vehicles, debris piles, and harsh winter building shadows
from the 2025 Bremen DOP10 orthophoto textures while preserving authentic terrain,
paths, racecourse markings, and meadow texture.

Targets (in-place, backed up to scratch when --backup-dir is passed):
  - assets/geodata/site-orthophoto-2025-hd.jpg      (3200x2808, full 1.14x1.00 km site)
  - assets/reference/tower-orthophoto-2025-detail.jpg (2048x2030, tower/hotel precinct)
  - assets/reference/site-orthophoto-2025.jpg       (1600x1404, downscaled fallback)
"""
from __future__ import annotations

import argparse
import json
import math
import shutil
import struct
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]

# Exact georeferencing constants matching src/config/site.js
SITE = {"west": 8.885, "east": 8.902, "south": 53.069, "north": 53.078}
DETAIL = {"west": 8.8883, "east": 8.893, "south": 53.0712, "north": 53.074}
LAT0 = (SITE["south"] + SITE["north"]) / 2.0
LON0 = (SITE["west"] + SITE["east"]) / 2.0
METRES_LAT = 111320.0
METRES_LON = 111320.0 * math.cos(math.radians(LAT0))
GROUND_WIDTH = (SITE["east"] - SITE["west"]) * METRES_LON
GROUND_DEPTH = (SITE["north"] - SITE["south"]) * METRES_LAT
DETAIL_WIDTH = (DETAIL["east"] - DETAIL["west"]) * METRES_LON
DETAIL_DEPTH = (DETAIL["north"] - DETAIL["south"]) * METRES_LAT


def geo_to_world(lon: float, lat: float) -> tuple[float, float]:
    return (lon - LON0) * METRES_LON, (LAT0 - lat) * METRES_LAT


IMG_TOWER = geo_to_world(8.89055, 53.07258)
TOWER_POS = (IMG_TOWER[0] + 9.328, IMG_TOWER[1] + 10.138)
TOWER_ROT = math.radians(-21.95)
DETAIL_CENTER = geo_to_world(
    (DETAIL["west"] + DETAIL["east"]) / 2.0,
    (DETAIL["south"] + DETAIL["north"]) / 2.0,
)


def tower_to_world(lx: float, lz: float) -> tuple[float, float]:
    c = math.cos(TOWER_ROT)
    s = math.sin(TOWER_ROT)
    return (
        TOWER_POS[0] + lx * c + lz * s,
        TOWER_POS[1] - lx * s + lz * c,
    )


class OrthoMapper:
    """Maps world (wx, wz) meters to pixel (px, py) for either full or detail orthophoto."""

    def __init__(self, width_px: int, height_px: int, cx: float, cz: float, span_x: float, span_z: float):
        self.w = width_px
        self.h = height_px
        self.x0 = cx - span_x * 0.5
        self.z0 = cz - span_z * 0.5
        self.span_x = span_x
        self.span_z = span_z
        self.ppm = (width_px / span_x + height_px / span_z) * 0.5

    def w2p(self, wx: float, wz: float) -> tuple[float, float]:
        return (
            (wx - self.x0) / self.span_x * self.w,
            (wz - self.z0) / self.span_z * self.h,
        )

    def poly_mask(self, world_pts: list[tuple[float, float]]) -> np.ndarray:
        mask = Image.new("L", (self.w, self.h), 0)
        draw = ImageDraw.Draw(mask)
        pts = [self.w2p(x, z) for x, z in world_pts]
        draw.polygon(pts, fill=255)
        return np.array(mask, dtype=np.uint8)

    def rect_mask(self, x0: float, z0: float, x1: float, z1: float) -> np.ndarray:
        return self.poly_mask([(x0, z0), (x1, z0), (x1, z1), (x0, z1)])


def load_building_polygons() -> tuple[list[list[tuple[float, float]]], list[list[tuple[float, float]]]]:
    """Return (osm_polys, lod2_tris) in world (wx, wz) coordinates."""
    osm_polys: list[list[tuple[float, float]]] = []
    bdata = json.loads((ROOT / "assets/site-buildings.json").read_text())
    for feat in bdata.get("features", []):
        ring = feat.get("ring") or []
        if len(ring) >= 3:
            osm_polys.append([(p[0], p[1]) for p in ring])

    lod2_tris: list[list[tuple[float, float]]] = []
    glb_path = ROOT / "assets/models/commentator-tower-context-lod2.glb"
    if glb_path.exists():
        data = glb_path.read_bytes()
        json_len = struct.unpack_from("<I", data, 12)[0]
        gltf = json.loads(data[20 : 20 + json_len].decode("utf-8"))
        bin_data = data[20 + json_len + 8 :]

        def read_acc(idx: int) -> np.ndarray:
            acc = gltf["accessors"][idx]
            bv = gltf["bufferViews"][acc["bufferView"]]
            off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
            ctype = {5126: np.float32, 5123: np.uint16, 5125: np.uint32}[acc["componentType"]]
            dims = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[acc["type"]]
            arr = np.frombuffer(bin_data, dtype=ctype, count=acc["count"] * dims, offset=off)
            return arr.reshape(-1, dims) if dims > 1 else arr

        prim = gltf["meshes"][0]["primitives"][0]  # GroundSurface
        pos = read_acc(prim["attributes"]["POSITION"])
        idxs = read_acc(prim["indices"]) if "indices" in prim else np.arange(len(pos))
        ox = TOWER_POS[0] + (492645.793 - 492676.423)
        oz = TOWER_POS[1] - (5880324.5875 - 5880339.965)
        for t in range(0, len(idxs), 3):
            a, b, c = pos[idxs[t]], pos[idxs[t + 1]], pos[idxs[t + 2]]
            lod2_tris.append([
                (float(ox + a[0]), float(oz + a[2])),
                (float(ox + b[0]), float(oz + b[2])),
                (float(ox + c[0]), float(oz + c[2])),
            ])

    return osm_polys, lod2_tris


def build_building_mask(mapper: OrthoMapper, osm_polys, lod2_tris, dilate_m: float = 0.8) -> np.ndarray:
    im = Image.new("L", (mapper.w, mapper.h), 0)
    draw = ImageDraw.Draw(im)
    for poly in osm_polys:
        draw.polygon([mapper.w2p(x, z) for x, z in poly], fill=255)
    for tri in lod2_tris:
        draw.polygon([mapper.w2p(x, z) for x, z in tri], fill=255)
    # Also include the 6 missing south-boulevard commercial halls we are adding as 3D buildings
    extra_halls = [
        (-310.0, 365.0, -227.0, 500.0),
        (-328.0, 268.0, -293.0, 370.0),
        (-206.0, 394.0, -171.0, 425.0),
        (-266.0, 248.0, -250.0, 267.0),
        (-236.0, 251.0, -222.0, 268.0),
        (-26.0, 254.0, -5.0, 312.0),
    ]
    for x0, z0, x1, z1 in extra_halls:
        draw.polygon([mapper.w2p(x, z) for x, z in [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]], fill=255)
    arr = np.asarray(im, dtype=np.uint8)
    k = max(1, int(round(dilate_m * mapper.ppm)) * 2 + 1)
    return cv2.dilate(arr, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))


def synthesize_texture_from_patch(
    patch_rgb: np.ndarray,
    out_h: int,
    out_w: int,
    rng: np.random.Generator,
    tile_size: int | None = None,
) -> np.ndarray:
    """Create a non-repeating natural texture of size (out_h, out_w, 3) from a clean sample patch
    using overlapping rotated/flipped quilting with cosine feather weights (zero visible seams)."""
    ph, pw = patch_rgb.shape[:2]
    # Mirror-pad narrow patches (e.g., 3.5 m drive aisle at 2.8 px/m) so quilting tiles always fit cleanly
    while ph < 20 or pw < 20:
        if ph < 20:
            patch_rgb = np.concatenate([patch_rgb, patch_rgb[::-1, :]], axis=0)
        if pw < 20:
            patch_rgb = np.concatenate([patch_rgb, patch_rgb[:, ::-1]], axis=1)
        ph, pw = patch_rgb.shape[:2]
    ts = tile_size or min(ph, pw, 48)
    ts = max(8, min(ts, ph, pw))
    stride = max(4, ts // 2)

    wy = np.hanning(ts).reshape(-1, 1)
    wx = np.hanning(ts).reshape(1, -1)
    win = (wy * wx + 1e-4).astype(np.float32)[..., None]

    acc = np.zeros((out_h, out_w, 3), dtype=np.float32)
    wsum = np.zeros((out_h, out_w, 1), dtype=np.float32)

    for y in range(-stride, out_h, stride):
        for x in range(-stride, out_w, stride):
            sy = int(rng.integers(0, max(1, ph - ts + 1)))
            sx = int(rng.integers(0, max(1, pw - ts + 1)))
            tile = patch_rgb[sy : sy + ts, sx : sx + ts].astype(np.float32)
            # Random mirror/90-deg flips eliminate directional banding
            if rng.random() < 0.5:
                tile = tile[:, ::-1]
            if rng.random() < 0.5:
                tile = tile[::-1, :]
            if ts == tile.shape[0] == tile.shape[1] and rng.random() < 0.5:
                tile = np.transpose(tile, (1, 0, 2))

            y0 = max(0, y)
            x0 = max(0, x)
            y1 = min(out_h, y + ts)
            x1 = min(out_w, x + ts)
            if y1 <= y0 or x1 <= x0:
                continue
            ty0 = y0 - y
            tx0 = x0 - x
            ty1 = ty0 + (y1 - y0)
            tx1 = tx0 + (x1 - x0)
            w = win[ty0:ty1, tx0:tx1]
            acc[y0:y1, x0:x1] += tile[ty0:ty1, tx0:tx1] * w
            wsum[y0:y1, x0:x1] += w

    out = acc / np.maximum(wsum, 1e-5)
    return np.clip(out, 0, 255).astype(np.uint8)


def extract_clean_patch(img: np.ndarray, mapper: OrthoMapper, x0: float, z0: float, x1: float, z1: float) -> np.ndarray | None:
    p0 = mapper.w2p(x0, z0)
    p1 = mapper.w2p(x1, z1)
    ix0 = max(0, min(mapper.w - 1, int(round(min(p0[0], p1[0])))))
    ix1 = max(0, min(mapper.w, int(round(max(p0[0], p1[0])))))
    iy0 = max(0, min(mapper.h - 1, int(round(min(p0[1], p1[1])))))
    iy1 = max(0, min(mapper.h, int(round(max(p0[1], p1[1])))))
    if ix1 - ix0 < 8 or iy1 - iy0 < 8:
        return None
    return img[iy0:iy1, ix0:ix1].copy()


def blend_textured_fill(
    img: np.ndarray,
    mask: np.ndarray,
    sample_patch: np.ndarray,
    rng: np.random.Generator,
    feather_px: int = 7,
    tone_match_border: bool = True,
) -> np.ndarray:
    """Replace masked region with seamlessly quilted natural texture from sample_patch,
    smoothly feathered & matched in mean luminance to the clean border."""
    ys, xs = np.where(mask > 0)
    if ys.size == 0 or sample_patch is None:
        return img
    pad = feather_px + 8
    y0 = max(0, int(ys.min()) - pad)
    y1 = min(img.shape[0], int(ys.max()) + pad + 1)
    x0 = max(0, int(xs.min()) - pad)
    x1 = min(img.shape[1], int(xs.max()) + pad + 1)

    sub_mask = mask[y0:y1, x0:x1]
    synth = synthesize_texture_from_patch(sample_patch, y1 - y0, x1 - x0, rng)

    if tone_match_border:
        k_out = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
        ring = cv2.dilate(sub_mask, k_out) & (~(sub_mask > 0))
        if np.count_nonzero(ring) > 30:
            border_px = img[y0:y1, x0:x1][ring > 0].astype(np.float32)
            # Use robust median of neutral/non-black border pixels so dark shadows don't drag tone down
            luma = border_px.mean(axis=1)
            keep = (luma > np.percentile(luma, 30)) & (luma < np.percentile(luma, 85))
            if np.count_nonzero(keep) > 15:
                target_med = np.median(border_px[keep], axis=0)
                synth_med = np.median(synth.reshape(-1, 3), axis=0)
                # Gentle 45% tone pull keeps clean patch fidelity without shifting hue
                shift = (target_med - synth_med) * 0.45
                synth = np.clip(synth.astype(np.float32) + shift, 0, 255).astype(np.uint8)

    ksize = feather_px * 2 + 1
    alpha = cv2.GaussianBlur(sub_mask.astype(np.float32) / 255.0, (ksize, ksize), 0)[..., None]
    out = img.copy()
    roi = out[y0:y1, x0:x1].astype(np.float32)
    out[y0:y1, x0:x1] = np.clip(roi * (1.0 - alpha) + synth.astype(np.float32) * alpha, 0, 255).astype(np.uint8)
    return out


def inpaint_with_grain(
    img: np.ndarray,
    mask: np.ndarray,
    rng: np.random.Generator,
    inpaint_radius: int = 5,
    grain_sigma: float = 5.5,
) -> np.ndarray:
    """Inpaint masked vehicle blobs with Telea and restore crisp mineral asphalt/paver micro-grain."""
    if np.count_nonzero(mask) == 0:
        return img
    bgr = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
    filled_bgr = cv2.inpaint(bgr, mask, inpaint_radius, cv2.INPAINT_TELEA)
    filled = cv2.cvtColor(filled_bgr, cv2.COLOR_BGR2RGB).astype(np.float32)

    # Restore realistic mineral grain so inpainted asphalt never looks smooth or plasticky
    noise_fine = rng.normal(0.0, grain_sigma, size=filled.shape[:2]).astype(np.float32)
    noise_med = cv2.GaussianBlur(rng.normal(0.0, grain_sigma * 1.15, size=filled.shape[:2]).astype(np.float32), (5, 5), 0)
    grain = (noise_fine * 0.55 + noise_med * 0.45)[..., None]
    # Add subtle warm/cool mineral speckling
    chroma_jit = rng.normal(0.0, grain_sigma * 0.22, size=filled.shape).astype(np.float32)

    alpha = cv2.GaussianBlur((mask > 0).astype(np.float32), (5, 5), 0)[..., None]
    textured = np.clip(filled + grain + chroma_jit, 0, 255)
    out = img.astype(np.float32) * (1.0 - alpha) + textured * alpha
    return np.clip(out, 0, 255).astype(np.uint8)


def detect_and_clean_vehicles_in_zone(
    img: np.ndarray,
    mapper: OrthoMapper,
    zone_mask: np.ndarray,
    bldg_mask: np.ndarray,
    rng: np.random.Generator,
    min_area_m2: float = 2.0,
    max_area_m2: float = 160.0,
    dark_delta: float = 26.0,
    bright_delta: float = 28.0,
    sat_thresh: float = 24.0,
    dilate_m: float = 0.65,
) -> tuple[np.ndarray, int]:
    """Detect flat 2D vehicles (cars, vans, trucks, buses) inside hard-surface road/parking zones
    and cleanly inpaint them with local asphalt/paver micro-grain."""
    search = (zone_mask > 0) & (bldg_mask == 0)
    if np.count_nonzero(search) < 50:
        return img, 0

    lab = cv2.cvtColor(img, cv2.COLOR_RGB2LAB).astype(np.float32)
    hsv = cv2.cvtColor(img, cv2.COLOR_RGB2HSV).astype(np.float32)
    luma = lab[..., 0]  # 0..255
    sat = hsv[..., 1]   # 0..255
    hue = hsv[..., 0]   # 0..179 (green turf ~ 30..85)
    # Local clean road background via broad median/blur (~7m)
    k_bg = max(11, int(round(7.5 * mapper.ppm)) | 1)
    k_bg = min(k_bg, 61)
    # Compute masked local background of neutral pavement pixels so clusters of parked cars don't bias bg
    neutral = search & (sat < 36) & (luma > 88) & (luma < 192)
    bg_num = cv2.GaussianBlur(np.where(neutral, luma, 0.0), (k_bg, k_bg), 0)
    bg_den = cv2.GaussianBlur(neutral.astype(np.float32), (k_bg, k_bg), 0)
    fallback_luma = float(np.median(luma[neutral])) if np.count_nonzero(neutral) > 50 else 138.0
    bg_luma = np.where(bg_den > 0.08, bg_num / np.maximum(bg_den, 1e-4), fallback_luma)

    # Also compute true RGB chroma to catch red, blue, yellow, burgundy car paint cleanly
    rgb_f = img.astype(np.float32)
    chroma = rgb_f.max(axis=2) - rgb_f.min(axis=2)
    is_foliage_hue = (hue >= 22) & (hue <= 86) & (sat < 90)

    cand = search & (
        (luma < bg_luma - dark_delta)
        | (luma > bg_luma + bright_delta)
        | ((chroma > sat_thresh) & (~is_foliage_hue) & (luma > 35))
    )

    # Morphological open slightly to drop 1-px lane markings / noise, then close to merge car roof+windshield+shadow
    k_open = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    k_close_px = max(3, int(round(0.85 * mapper.ppm)) | 1)
    k_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_close_px, k_close_px))
    cand_u8 = cand.astype(np.uint8) * 255
    cand_u8 = cv2.morphologyEx(cand_u8, cv2.MORPH_OPEN, k_open)
    cand_u8 = cv2.morphologyEx(cand_u8, cv2.MORPH_CLOSE, k_close)

    # Connected component filtering by real physical vehicle area (m^2)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(cand_u8, connectivity=8)
    px_per_m2 = mapper.ppm * mapper.ppm
    min_px = max(12, int(round(min_area_m2 * px_per_m2)))
    max_px = int(round(max_area_m2 * px_per_m2))

    clean_mask = np.zeros_like(cand_u8)
    kept = 0
    for lbl in range(1, num_labels):
        area = stats[lbl, cv2.CC_STAT_AREA]
        bw = stats[lbl, cv2.CC_STAT_WIDTH]
        bh = stats[lbl, cv2.CC_STAT_HEIGHT]
        if area < min_px or area > max_px:
            continue
        # Reject huge long narrow road shadows / curbs (> 22 m long and razor thin)
        max_dim_m = max(bw, bh) / mapper.ppm
        min_dim_m = min(bw, bh) / mapper.ppm
        if max_dim_m > 26.0 and min_dim_m < 1.3:
            continue
        clean_mask[labels == lbl] = 255
        kept += 1

    if kept == 0:
        return img, 0

    k_dil = max(3, int(round(dilate_m * mapper.ppm)) * 2 + 1)
    clean_mask = cv2.dilate(clean_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_dil, k_dil)))
    clean_mask[bldg_mask > 0] = 0

    inpaint_r = max(4, min(11, int(round(1.6 * mapper.ppm))))
    out = inpaint_with_grain(img, clean_mask, rng, inpaint_radius=inpaint_r, grain_sigma=5.2)
    return out, kept


def clean_single_orthophoto(
    img_rgb: np.ndarray,
    mapper: OrthoMapper,
    nature: dict,
    osm_polys,
    lod2_tris,
    is_detail: bool,
) -> np.ndarray:
    rng = np.random.default_rng(20261228 if is_detail else 20261229)
    out = img_rgb.copy()
    bldg_mask = build_building_mask(mapper, osm_polys, lod2_tris, dilate_m=0.6)

    # =========================================================================
    # PASS 1: SURGICAL HERO PARKING LOTS & DEBRIS (TEXTURED CLEAN-PATCH FILL)
    # =========================================================================

    # 1A. ATLANTIC Hotel West Car Park (exact user screenshot spot!)
    #     Verified 100% spotless clean empty drive-aisle pavement from right between the two car rows!
    west_aisle_patch = extract_clean_patch(out, mapper, -313.5, 31.0, -310.2, 62.0)
    if west_aisle_patch is not None:
        # Mask strictly the two parked car columns (excluding LoD2 carport/shed)
        west_cars_mask = np.zeros((mapper.h, mapper.w), dtype=np.uint8)
        west_cars_mask |= mapper.rect_mask(-321.5, 26.0, -313.8, 66.2)  # West column north of carport
        west_cars_mask |= mapper.rect_mask(-310.0, 26.5, -301.4, 85.0)  # East column along hotel lawn
        west_cars_mask |= mapper.rect_mask(-334.0, 26.0, -326.5, 33.5)  # 1 car at north entrance
        west_cars_mask[bldg_mask > 0] = 0
        out = blend_textured_fill(out, west_cars_mask, west_aisle_patch, rng, feather_px=max(4, int(round(0.9 * mapper.ppm))))
    # Clean the 2 dark cars parked on the grass/earth verge west of the driveway using matching verge turf!
    verge_patch = extract_clean_patch(out, mapper, -342.0, 44.0, -330.0, 62.0)
    if verge_patch is not None:
        verge_cars = mapper.rect_mask(-337.0, 65.5, -328.8, 80.5)
        verge_cars[bldg_mask > 0] = 0
        out = blend_textured_fill(out, verge_cars, verge_patch, rng, feather_px=max(4, int(round(1.0 * mapper.ppm))))

    # 1B. ATLANTIC Hotel South Car Park (3 angled rows of ~20 flat cars!)
    #     Trimmed tightly to the exact paved parking lot perimeter (never touches the west service lane!)
    south_aisle_patch = west_aisle_patch
    south_lot_poly = [
        tower_to_world(-118.5, 31.0),
        tower_to_world(-78.5, 31.0),
        tower_to_world(-78.5, 70.5),
        tower_to_world(-118.5, 70.5),
    ]
    south_lot_mask = mapper.poly_mask(south_lot_poly)
    south_lot_mask[bldg_mask > 0] = 0
    if np.count_nonzero(south_lot_mask) > 50 and south_aisle_patch is not None:
        out = blend_textured_fill(out, south_lot_mask, south_aisle_patch, rng, feather_px=max(4, int(round(0.9 * mapper.ppm))))

    # 1C. Ludwig-Roselius-Allee South Parking Bay (row of ~10 vans/cars + white box trailer + east curb bays!)
    lra_asphalt_patch = extract_clean_patch(out, mapper, -265.0, 206.0, -215.0, 210.5)
    if lra_asphalt_patch is not None:
        lra_bay_mask = mapper.rect_mask(-318.0, 219.5, -198.0, 234.0)
        lra_bay_mask[bldg_mask > 0] = 0
        out, _ = detect_and_clean_vehicles_in_zone(
            out, mapper, lra_bay_mask, bldg_mask, rng,
            min_area_m2=1.4, max_area_m2=180.0, dark_delta=18.0, bright_delta=18.0, sat_thresh=16.0, dilate_m=1.05,
        )
        # Explicitly clean the full south parking bay band (covers the white trailer + entire row of vans/cars!)
        shoulder_band = mapper.rect_mask(-316.0, 222.0, -204.0, 233.2)
        shoulder_band[bldg_mask > 0] = 0
        out = blend_textured_fill(out, shoulder_band, lra_asphalt_patch, rng, feather_px=max(4, int(round(0.85 * mapper.ppm))))
        # Also clean the east-south LRA curb parking bays visible in detail & full orthophoto
        east_curb_band = mapper.rect_mask(-105.0, 215.0, -34.0, 226.5)
        east_curb_band[bldg_mask > 0] = 0
        out, _ = detect_and_clean_vehicles_in_zone(
            out, mapper, east_curb_band, bldg_mask, rng,
            min_area_m2=1.4, max_area_m2=120.0, dark_delta=16.0, bright_delta=18.0, sat_thresh=16.0, dilate_m=0.9,
        )
        out = blend_textured_fill(out, east_curb_band, lra_asphalt_patch, rng, feather_px=max(4, int(round(0.8 * mapper.ppm))))

    # 1D. White construction rubble / spoil piles (SW field north of oval building & south of LRA)
    if not is_detail:
        # SW spoil pile north of the oval complex (-478..-416, 48..112)
        meadow_sw_patch = extract_clean_patch(out, mapper, -412.0, 62.0, -372.0, 98.0)
        if meadow_sw_patch is not None:
            spoil_mask = mapper.rect_mask(-478.0, 48.0, -416.0, 112.0)
            spoil_mask[bldg_mask > 0] = 0
            out = blend_textured_fill(out, spoil_mask, meadow_sw_patch, rng, feather_px=max(6, int(round(2.4 * mapper.ppm))))

        # South-of-LRA demolition rubble & pallet stacks (-360..-210, 232..385 outside buildings)
        yard_clean_patch = extract_clean_patch(out, mapper, -200.0, 445.0, -152.0, 485.0)
        if yard_clean_patch is not None:
            demol_mask = mapper.rect_mask(-360.0, 232.0, -210.0, 385.0)
            demol_mask[bldg_mask > 0] = 0
            luma_yard = cv2.cvtColor(out, cv2.COLOR_RGB2LAB)[..., 0]
            sat_yard = cv2.cvtColor(out, cv2.COLOR_RGB2HSV)[..., 1]
            clutter = (demol_mask > 0) & ((luma_yard > 180) | (luma_yard < 82) | (sat_yard > 45))
            k_cl = max(5, int(round(2.4 * mapper.ppm)) | 1)
            clutter_u8 = cv2.dilate((clutter.astype(np.uint8) * 255), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_cl, k_cl)))
            clutter_u8[bldg_mask > 0] = 0
            out = blend_textured_fill(out, clutter_u8, yard_clean_patch, rng, feather_px=max(5, int(round(1.4 * mapper.ppm))))
    else:
        # Clean the south-edge rubble strip at the very bottom-left of tower-orthophoto-2025-detail.jpg
        # using spotless LRA asphalt/concrete patch (zero stripes/rubble inside sample!)
        yard_det_patch = lra_asphalt_patch if lra_asphalt_patch is not None else west_aisle_patch
        if yard_det_patch is not None:
            bot_rubble = mapper.rect_mask(-348.0, 232.5, -255.0, 260.0)
            bot_rubble[bldg_mask > 0] = 0
            out = blend_textured_fill(out, bot_rubble, yard_det_patch, rng, feather_px=max(5, int(round(1.4 * mapper.ppm))))

    # =========================================================================
    # PASS 2: SITE-WIDE ROAD & PARKING LOT VEHICLE REMOVAL (1.14 x 1.00 KM!)
    # =========================================================================
    road_im = Image.new("L", (mapper.w, mapper.h), 0)
    rdraw = ImageDraw.Draw(road_im)
    for rd in nature.get("roads", []):
        pts = rd.get("points") or []
        if len(pts) < 2:
            continue
        kind = rd.get("kind", "service")
        name = rd.get("name", "")
        # Wide corridor catches moving cars + all flanking street parking bays
        half_m = 13.5 if ("Ludwig-Roselius" in name or "Vahrer" in name or kind == "secondary") else 9.0
        px_w = max(6, int(round(half_m * 2.0 * mapper.ppm)))
        ppts = [mapper.w2p(x, z) for x, z in pts]
        rdraw.line(ppts, fill=255, width=px_w, joint="curve")

    # Add explicit neighborhood & commercial parking lot zones across the full site
    extra_lots = [
        # South commercial lots & supermarket parking south of Ludwig-Roselius-Allee
        (-395.0, 225.0, 120.0, 498.0),
        # West Riding Stables courtyard & driveway
        (-420.0, -255.0, -275.0, -140.0),
        # North Vahr & NE Vahr apartment street parking lots
        (-560.0, -498.0, 560.0, -235.0),
        # Southwest Vahr commercial/residential streets & yards
        (-565.0, 180.0, -395.0, 498.0),
        # East Osterholzer Landstraße corridor
        (515.0, -498.0, 568.0, 498.0),
    ]
    for x0, z0, x1, z1 in extra_lots:
        rdraw.polygon([mapper.w2p(x, z) for x, z in [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]], fill=255)

    road_zone = np.array(road_im, dtype=np.uint8)
    # Exclude the open green racecourse infield/meadow so we never touch bushes/bunkers/golf greens
    infield_excl = Image.new("L", (mapper.w, mapper.h), 0)
    idraw = ImageDraw.Draw(infield_excl)
    idraw.polygon([mapper.w2p(x, z) for x, z in [
        (-285.0, -210.0), (505.0, -135.0), (505.0, 175.0), (-95.0, 145.0), (-265.0, 40.0),
    ]], fill=255)
    road_zone[np.asarray(infield_excl, dtype=np.uint8) > 0] = 0

    out, n_site = detect_and_clean_vehicles_in_zone(
        out, mapper, road_zone, bldg_mask, rng,
        min_area_m2=1.6, max_area_m2=180.0, dark_delta=21.0, bright_delta=24.0, sat_thresh=21.0, dilate_m=0.72,
    )
    print(f"  [{'detail' if is_detail else 'full  '}] auto-cleaned {n_site} flat vehicles across roads & parking lots")

    # =========================================================================
    # PASS 3: NEUTRALIZE HARSH PITCH-BLACK BAKED WINTER BUILDING SHADOWS
    #         (North side of ATLANTIC Hotel, Commentator Tower & 1907 Grandstand!)
    # =========================================================================
    # Sample 100% pure uniform rail-free sunlit infield turf (zero rails, trees, bushes, or shadows!)
    sunlit_turf_patch = extract_clean_patch(out, mapper, -155.0, 22.0, -100.0, 46.0)
    if sunlit_turf_patch is not None:
        # Polygon spanning the entire north shadow apron of ATLANTIC Hotel (incl. west tip) + Tower + Grandstand
        shadow_zone_poly = [
            tower_to_world(-134.0, -38.0),
            tower_to_world(76.0, -26.0),
            tower_to_world(76.0, 6.0),
            tower_to_world(-134.0, 14.0),
        ]
        sz_mask = mapper.poly_mask(shadow_zone_poly)
        # Keep strictly outside 3D building footprints (zero dark rim at base of wall)
        bldg_tight = build_building_mask(mapper, osm_polys, lod2_tris, dilate_m=0.0)
        sz_mask[bldg_tight > 0] = 0
        # Keep the cleaned West Car Park asphalt untouched
        west_lot_keep = mapper.rect_mask(-323.0, 25.0, -301.2, 86.0)
        sz_mask[west_lot_keep > 0] = 0

        lab_out = cv2.cvtColor(out, cv2.COLOR_RGB2LAB).astype(np.float32)
        luma = lab_out[..., 0]
        ref_luma = float(np.median(cv2.cvtColor(sunlit_turf_patch, cv2.COLOR_RGB2LAB)[..., 0]))

        # Dark winter shadow pixels sit well below sunlit turf (luma ~ 30..96 vs sunlit ~ 128..148)
        dark_score = np.clip((ref_luma * 0.84 - luma) / max(1.0, ref_luma * 0.40), 0.0, 1.0)
        shadow_alpha = dark_score * (sz_mask.astype(np.float32) / 255.0)
        k_sh = max(5, int(round(1.8 * mapper.ppm)) | 1)
        shadow_alpha = cv2.morphologyEx(shadow_alpha, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_sh, k_sh)))
        k_blur = max(7, int(round(2.2 * mapper.ppm)) | 1)
        shadow_alpha = cv2.GaussianBlur(shadow_alpha, (k_blur, k_blur), 0)
        shadow_alpha = np.clip(shadow_alpha * 1.18, 0.0, 1.0)

        ys, xs = np.where(shadow_alpha > 0.02)
        if ys.size > 0:
            y0, y1 = int(ys.min()), int(ys.max()) + 1
            x0, x1 = int(xs.min()), int(xs.max()) + 1
            synth_turf = synthesize_texture_from_patch(sunlit_turf_patch, y1 - y0, x1 - x0, rng, tile_size=40)
            a = shadow_alpha[y0:y1, x0:x1][..., None]
            roi = out[y0:y1, x0:x1].astype(np.float32)
            out[y0:y1, x0:x1] = np.clip(roi * (1.0 - a) + synth_turf.astype(np.float32) * a, 0, 255).astype(np.uint8)
            print(f"  [{'detail' if is_detail else 'full  '}] lifted baked winter building shadow ({int((shadow_alpha > 0.25).sum())} px)")

    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Clean flat baked cars, debris & shadows from Bremen DOP10 orthophotos.")
    parser.add_argument("--source-dir", type=Path, default=None, help="Read pristine originals from this dir (defaults to assets/).")
    parser.add_argument("--backup-dir", type=Path, default=None, help="Optional directory to save pristine originals before first edit.")
    args = parser.parse_args()

    nature = json.loads((ROOT / "assets/geodata/site-nature.json").read_text())
    osm_polys, lod2_tris = load_building_polygons()

    hd_target = ROOT / "assets/geodata/site-orthophoto-2025-hd.jpg"
    det_target = ROOT / "assets/reference/tower-orthophoto-2025-detail.jpg"
    fb_target = ROOT / "assets/reference/site-orthophoto-2025.jpg"

    if args.backup_dir:
        args.backup_dir.mkdir(parents=True, exist_ok=True)
        for p in (hd_target, det_target, fb_target):
            dst = args.backup_dir / p.name
            if not dst.exists():
                shutil.copy2(p, dst)

    hd_src = (args.source_dir / hd_target.name) if args.source_dir else hd_target
    det_src = (args.source_dir / det_target.name) if args.source_dir else det_target

    print("Cleaning full site orthophoto:", hd_src)
    hd_im = np.asarray(Image.open(hd_src).convert("RGB"))
    hd_mapper = OrthoMapper(hd_im.shape[1], hd_im.shape[0], 0.0, 0.0, GROUND_WIDTH, GROUND_DEPTH)
    hd_clean = clean_single_orthophoto(hd_im, hd_mapper, nature, osm_polys, lod2_tris, is_detail=False)
    Image.fromarray(hd_clean, mode="RGB").save(hd_target, quality=92, subsampling=1, optimize=True)
    # Keep 1600x1404 fallback synchronized with cleaned HD orthophoto
    Image.fromarray(hd_clean, mode="RGB").resize((1600, 1404), Image.Resampling.LANCZOS).save(
        fb_target, quality=90, subsampling=1, optimize=True
    )

    print("Cleaning tower precinct detail orthophoto:", det_src)
    det_im = np.asarray(Image.open(det_src).convert("RGB"))
    det_mapper = OrthoMapper(det_im.shape[1], det_im.shape[0], DETAIL_CENTER[0], DETAIL_CENTER[1], DETAIL_WIDTH, DETAIL_DEPTH)
    det_clean = clean_single_orthophoto(det_im, det_mapper, nature, osm_polys, lod2_tris, is_detail=True)
    Image.fromarray(det_clean, mode="RGB").save(det_target, quality=92, subsampling=1, optimize=True)

    print("Done! Saved cleaned orthophotos:")
    for p in (hd_target, det_target, fb_target):
        print(f"  {p.relative_to(ROOT)} ({p.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
