#!/usr/bin/env python3
"""Generate AAA-grade botanical tree/scrub GLBs, species leaf atlases, tileable PBR normal maps,
and ecologically filtered Bremen Galopprennbahn vegetation data (zero external binary deps).

Outputs:
  assets/models/trees/{bremen-oak,silver-birch,pond-willow,hawthorn-scrub}.glb
  assets/textures/foliage/{oak,birch,willow,scrub}-leaves.png
  assets/textures/pbr/{turf-normal,sand-normal,asphalt-normal,bark-normal}.png
  assets/textures/pbr/{bark-oak,bark-birch}.jpg
  assets/geodata/site-nature.json (refined building/road/oval exclusion + ecology + undergrowth scrub)
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / "assets" / "models" / "trees"
FOLIAGE_DIR = ROOT / "assets" / "textures" / "foliage"
PBR_DIR = ROOT / "assets" / "textures" / "pbr"
GEODATA_DIR = ROOT / "assets" / "geodata"

# Site georeferencing constants (matching src/config/site.js)
BOUNDS = {"west": 8.885, "east": 8.902, "south": 53.069, "north": 53.078}
LAT0 = (BOUNDS["south"] + BOUNDS["north"]) * 0.5
LON0 = (BOUNDS["west"] + BOUNDS["east"]) * 0.5
METRES_LAT = 111320.0
METRES_LON = 111320.0 * math.cos(math.radians(LAT0))
GROUND_WIDTH = (BOUNDS["east"] - BOUNDS["west"]) * METRES_LON
GROUND_DEPTH = (BOUNDS["north"] - BOUNDS["south"]) * METRES_LAT

TOWER_WX = (8.89055 - LON0) * METRES_LON + 9.328
TOWER_WZ = (LAT0 - 53.07258) * METRES_LAT + 10.138
TRACK_ROT = math.radians(-10.3)
OVAL = {"cx": 292.0, "cz": -172.0, "straightHalf": 250.0, "rOuter": 148.0, "rInner": 124.0, "rSandOuter": 155.0}


def oval_radial(wx: float, wz: float) -> float:
    rx = wx - TOWER_WX
    rz = wz - TOWER_WZ
    c = math.cos(-TRACK_ROT)
    s = math.sin(-TRACK_ROT)
    tx = rx * c + rz * s
    tz = -rx * s + rz * c
    dx = max(0.0, abs(tx - OVAL["cx"]) - OVAL["straightHalf"])
    dz = tz - OVAL["cz"]
    return math.hypot(dx, dz)


# ---------------------------------------------------------------------------
# 1. Tileable Procedural PBR Normal & Bark Texture Generator
# ---------------------------------------------------------------------------
def tileable_fbm(size: int, octaves: list[tuple[int, float]], seed: int) -> np.ndarray:
    """Periodic multi-octave value noise in [0, 1] that tiles seamlessly across edges."""
    rng = np.random.default_rng(seed)
    out = np.zeros((size, size), dtype=np.float32)
    total_amp = 0.0
    y_grid, x_grid = np.mgrid[0:size, 0:size].astype(np.float32) / size
    for freq, amp in octaves:
        grid = rng.random((freq, freq), dtype=np.float32)
        fx = x_grid * freq
        fy = y_grid * freq
        x0 = np.floor(fx).astype(np.int32) % freq
        y0 = np.floor(fy).astype(np.int32) % freq
        x1 = (x0 + 1) % freq
        y1 = (y0 + 1) % freq
        tx = fx - np.floor(fx)
        ty = fy - np.floor(fy)
        ux = tx * tx * (3.0 - 2.0 * tx)
        uy = ty * ty * (3.0 - 2.0 * ty)
        v00 = grid[y0, x0]
        v10 = grid[y0, x1]
        v01 = grid[y1, x0]
        v11 = grid[y1, x1]
        interp = (v00 * (1.0 - ux) + v10 * ux) * (1.0 - uy) + (v01 * (1.0 - ux) + v11 * ux) * uy
        out += interp * amp
        total_amp += amp
    return out / max(1e-6, total_amp)


def height_to_normal(height: np.ndarray, strength: float = 2.4) -> Image.Image:
    """Convert periodic heightfield [0,1] into tangent-space RGB normal map."""
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dx
    ny = -dy
    nz = np.ones_like(height)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([
        (nx * inv_len * 0.5 + 0.5) * 255.0,
        (ny * inv_len * 0.5 + 0.5) * 255.0,
        (nz * inv_len * 0.5 + 0.5) * 255.0,
    ], axis=-1)
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode="RGB")


def generate_pbr_maps() -> None:
    PBR_DIR.mkdir(parents=True, exist_ok=True)
    S = 512

    # Turf micro-relief normal map (clumps + fine organic soil/blade grain)
    turf_h = tileable_fbm(S, [(8, 0.35), (24, 0.30), (64, 0.22), (128, 0.13)], seed=101)
    height_to_normal(turf_h, strength=5.5).save(PBR_DIR / "turf-normal.png", optimize=True)

    # Sandbahn normal map (compacted sand grit + subtle directional harrow/hoof grooves)
    sand_h = tileable_fbm(S, [(12, 0.25), (32, 0.25), (96, 0.30), (192, 0.20)], seed=202)
    y_idx = np.linspace(0, 2 * math.pi * 14, S, endpoint=False, dtype=np.float32)[:, None]
    grooves = 0.08 * np.sin(y_idx + sand_h * 4.0)
    height_to_normal(sand_h + grooves, strength=6.2).save(PBR_DIR / "sand-normal.png", optimize=True)

    # Asphalt / compacted gravel trail normal map (crisp mineral aggregate)
    asph_h = tileable_fbm(S, [(16, 0.18), (64, 0.32), (160, 0.34), (256, 0.16)], seed=303)
    height_to_normal(asph_h, strength=4.8).save(PBR_DIR / "asphalt-normal.png", optimize=True)

    # Vertically fissured oak/linden bark albedo + normal map
    y_grid, x_grid = np.mgrid[0:S, 0:S].astype(np.float32) / S
    bark_warp = tileable_fbm(S, [(6, 0.6), (16, 0.4)], seed=404)
    ridge = np.sin((x_grid * 22.0 + bark_warp * 1.9) * 2.0 * math.pi) * 0.5 + 0.5
    fissures = np.power(ridge, 0.65) * 0.62 + tileable_fbm(S, [(16, 0.4), (64, 0.4), (128, 0.2)], seed=405) * 0.38
    height_to_normal(fissures, strength=7.5).save(PBR_DIR / "bark-normal.png", optimize=True)

    moss = np.clip((tileable_fbm(S, [(8, 0.6), (24, 0.4)], seed=406) - 0.56) * 3.0, 0.0, 1.0)
    oak_r = np.clip((38 + fissures * 54) * (1.0 - moss * 0.25) + moss * 44, 0, 255)
    oak_g = np.clip((32 + fissures * 45) * (1.0 - moss * 0.15) + moss * 58, 0, 255)
    oak_b = np.clip((25 + fissures * 35) * (1.0 - moss * 0.30) + moss * 26, 0, 255)
    Image.fromarray(np.stack([oak_r, oak_g, oak_b], axis=-1).astype(np.uint8)).save(
        PBR_DIR / "bark-oak.jpg", quality=88
    )

    # Silver birch papery white bark with dark horizontal lenticels + basal charcoal fissures
    birch_noise = tileable_fbm(S, [(8, 0.5), (32, 0.3), (96, 0.2)], seed=505)
    lenticel_band = tileable_fbm(S, [(4, 0.2), (12, 0.35), (48, 0.45)], seed=506)
    # Stretch horizontally for birch lenticels
    lent_stretch = np.roll(lenticel_band, 0, axis=1)
    # Use high-Y frequency, low-X frequency noise for horizontal dashes
    rng = np.random.default_rng(507)
    birch_img = Image.new("RGB", (S, S), (218, 214, 206))
    b_arr = np.asarray(birch_img, dtype=np.float32)
    b_arr[..., 0] = np.clip(206 + (birch_noise - 0.5) * 42, 160, 240)
    b_arr[..., 1] = np.clip(202 + (birch_noise - 0.5) * 40, 155, 236)
    b_arr[..., 2] = np.clip(192 + (birch_noise - 0.5) * 38, 146, 228)
    birch_img = Image.fromarray(b_arr.astype(np.uint8))
    bdraw = ImageDraw.Draw(birch_img)
    for _ in range(420):
        lx = int(rng.integers(0, S))
        ly = int(rng.integers(0, S))
        lw = int(rng.integers(14, 64))
        lh = int(rng.integers(2, 6))
        shade = int(rng.integers(32, 76))
        col = (shade + 6, shade + 2, shade - 4)
        for wrap_x in (-S, 0, S):
            bdraw.rounded_rectangle([lx + wrap_x, ly, lx + wrap_x + lw, ly + lh], radius=2, fill=col)
    # Darker rugged corky base near bottom of UV (v -> 0)
    birch_arr = np.asarray(birch_img, dtype=np.float32)
    base_mask = np.clip((y_grid - 0.78) / 0.22, 0.0, 1.0)[:, :, None]
    birch_arr = birch_arr * (1.0 - base_mask * 0.72) + np.array([46, 42, 38], dtype=np.float32) * (base_mask * 0.72)
    Image.fromarray(np.clip(birch_arr, 0, 255).astype(np.uint8)).save(PBR_DIR / "bark-birch.jpg", quality=88)


# ---------------------------------------------------------------------------
# 2. High-Resolution 512x512 Species-Specific Botanical Leaf Sprig Atlases
# ---------------------------------------------------------------------------
def draw_oak_leaf(draw: ImageDraw.ImageDraw, cx: float, cy: float, ang: float, scale: float, fill: tuple[int, int, int, int]) -> None:
    """Draw a lobed North-German Quercus robur oak leaf silhouette."""
    ca, sa = math.cos(ang), math.sin(ang)
    # 7-lobed oak contour in local space (length ~ 1.0, width ~ 0.55)
    local_pts = [
        (0.0, 0.0), (0.14, 0.09), (0.22, 0.22), (0.34, 0.16), (0.45, 0.30),
        (0.58, 0.21), (0.72, 0.31), (0.85, 0.18), (0.98, 0.08), (1.04, 0.0),
        (0.98, -0.08), (0.85, -0.18), (0.72, -0.31), (0.58, -0.21), (0.45, -0.30),
        (0.34, -0.16), (0.22, -0.22), (0.14, -0.09),
    ]
    pts = [(cx + (px * ca - py * sa) * scale, cy + (px * sa + py * ca) * scale) for px, py in local_pts]
    draw.polygon(pts, fill=fill)
    # Central midrib vein
    vein = (max(0, fill[0] - 18), max(0, fill[1] - 14), max(0, fill[2] - 10), 220)
    draw.line([(cx, cy), (cx + ca * scale * 0.92, cy + sa * scale * 0.92)], fill=vein, width=2)


def draw_birch_leaf(draw: ImageDraw.ImageDraw, cx: float, cy: float, ang: float, scale: float, fill: tuple[int, int, int, int]) -> None:
    """Draw a pointed diamond/ovate Betula pendula silver birch leaf."""
    ca, sa = math.cos(ang), math.sin(ang)
    local_pts = [
        (0.0, 0.0), (0.18, 0.22), (0.32, 0.26), (0.42, 0.32), (0.56, 0.24),
        (0.72, 0.16), (0.88, 0.07), (1.02, 0.0),
        (0.88, -0.07), (0.72, -0.16), (0.56, -0.24), (0.42, -0.32), (0.32, -0.26), (0.18, -0.22),
    ]
    pts = [(cx + (px * ca - py * sa) * scale, cy + (px * sa + py * ca) * scale) for px, py in local_pts]
    draw.polygon(pts, fill=fill)


def draw_willow_leaf(draw: ImageDraw.ImageDraw, cx: float, cy: float, ang: float, scale: float, fill: tuple[int, int, int, int]) -> None:
    """Draw a slender drooping lanceolate Salix willow leaf."""
    ca, sa = math.cos(ang), math.sin(ang)
    local_pts = [
        (0.0, 0.0), (0.20, 0.07), (0.50, 0.085), (0.80, 0.055), (1.05, 0.0),
        (0.80, -0.055), (0.50, -0.085), (0.20, -0.07),
    ]
    pts = [(cx + (px * ca - py * sa) * scale, cy + (px * sa + py * ca) * scale) for px, py in local_pts]
    draw.polygon(pts, fill=fill)


def generate_foliage_atlases() -> None:
    FOLIAGE_DIR.mkdir(parents=True, exist_ok=True)
    S = 512

    # 1. Oak sprig atlas (rich deep olive-green with September golden highlights)
    rng = np.random.default_rng(701)
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    # Woody bough twigs radiating from bottom-center
    twigs = [
        [(256, 488), (252, 330), (262, 160), (248, 56)],
        [(253, 370), (168, 286), (92, 224)],
        [(256, 340), (350, 266), (424, 198)],
        [(258, 224), (174, 152), (118, 108)],
        [(260, 208), (344, 144), (398, 96)],
    ]
    for path in twigs:
        draw.line(path, fill=(64, 52, 38, 255), width=6)
    for path in twigs:
        for i in range(len(path) - 1):
            x0, y0 = path[i]
            x1, y1 = path[i + 1]
            base_ang = math.atan2(y1 - y0, x1 - x0)
            for k in range(14):
                u = rng.uniform(0.08, 1.0)
                bx = x0 + (x1 - x0) * u + rng.uniform(-16, 16)
                by = y0 + (y1 - y0) * u + rng.uniform(-16, 16)
                ang = base_ang + rng.uniform(-1.35, 1.35)
                sc = rng.uniform(44, 78)
                shade = rng.uniform(0.72, 1.18)
                warm = rng.uniform(0, 26) if rng.random() > 0.78 else 0.0
                col = (
                    int(np.clip((62 + warm) * shade, 24, 210)),
                    int(np.clip((98 + warm * 0.45) * shade, 36, 210)),
                    int(np.clip(42 * shade, 18, 140)),
                    255,
                )
                draw_oak_leaf(draw, bx, by, ang, sc, col)
    img.save(FOLIAGE_DIR / "oak-leaves.png", optimize=True)

    # 2. Silver Birch airy spring/late-summer sprig atlas (lighter fresh chartreuse-green + yellow gold)
    rng = np.random.default_rng(702)
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    twigs = [
        [(256, 486), (254, 300), (260, 120), (252, 42)],
        [(254, 360), (170, 260), (96, 180)],
        [(256, 330), (346, 238), (416, 152)],
        [(258, 210), (166, 130), (108, 86)],
        [(258, 194), (350, 118), (404, 78)],
    ]
    for path in twigs:
        draw.line(path, fill=(92, 82, 70, 235), width=3)
    for path in twigs:
        for i in range(len(path) - 1):
            x0, y0 = path[i]
            x1, y1 = path[i + 1]
            base_ang = math.atan2(y1 - y0, x1 - x0)
            for k in range(18):
                u = rng.uniform(0.05, 1.0)
                bx = x0 + (x1 - x0) * u + rng.uniform(-22, 22)
                by = y0 + (y1 - y0) * u + rng.uniform(-22, 22)
                ang = base_ang + rng.uniform(-1.5, 1.5)
                sc = rng.uniform(28, 52)
                shade = rng.uniform(0.76, 1.18)
                gold = rng.uniform(18, 48) if rng.random() > 0.72 else 0.0
                col = (
                    int(np.clip((86 + gold) * shade, 36, 228)),
                    int(np.clip((124 + gold * 0.55) * shade, 54, 228)),
                    int(np.clip(52 * shade, 22, 150)),
                    255,
                )
                draw_birch_leaf(draw, bx, by, ang, sc, col)
    img.save(FOLIAGE_DIR / "birch-leaves.png", optimize=True)

    # 3. Pond Willow drooping curtain fronds (cascading vertical shoots + silver-green leaves)
    rng = np.random.default_rng(703)
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    for strand in range(9):
        sx = 68 + strand * 47 + rng.uniform(-10, 10)
        sy = 26 + abs(strand - 4) * 14
        strand_len = rng.uniform(350, 445)
        pts = []
        for s_i in range(10):
            t = s_i / 9.0
            px = sx + math.sin(t * 2.2 + strand) * 14.0
            py = sy + t * strand_len
            pts.append((px, py))
        draw.line(pts, fill=(84, 92, 54, 240), width=3)
        for s_i in range(len(pts) - 1):
            x0, y0 = pts[s_i]
            x1, y1 = pts[s_i + 1]
            for k in range(5):
                u = k / 5.0
                bx = x0 + (x1 - x0) * u
                by = y0 + (y1 - y0) * u
                for side in (-1, 1):
                    ang = math.pi * 0.5 + side * rng.uniform(0.32, 0.78)
                    sc = rng.uniform(38, 66)
                    shade = rng.uniform(0.75, 1.15)
                    col = (
                        int(np.clip(78 * shade, 32, 190)),
                        int(np.clip(112 * shade, 50, 210)),
                        int(np.clip(64 * shade, 28, 160)),
                        255,
                    )
                    draw_willow_leaf(draw, bx, by, ang, sc, col)
    img.save(FOLIAGE_DIR / "willow-leaves.png", optimize=True)

    # 4. Hawthorn / Scrub dense bush thicket sprig (deep forest green + warm russet berry tips)
    rng = np.random.default_rng(704)
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    for _ in range(180):
        ang_p = rng.uniform(0, 2 * math.pi)
        rad = (rng.random() ** 0.58) * 208
        cx = 256 + math.cos(ang_p) * rad
        cy = 264 + math.sin(ang_p) * rad * 0.92
        ang = rng.uniform(0, 2 * math.pi)
        sc = rng.uniform(26, 48)
        shade = rng.uniform(0.62, 1.12)
        warm = rng.uniform(14, 34) if rng.random() > 0.80 else 0.0
        col = (
            int(np.clip((52 + warm) * shade, 22, 190)),
            int(np.clip((84 + warm * 0.25) * shade, 34, 185)),
            int(np.clip(38 * shade, 16, 120)),
            255,
        )
        draw_birch_leaf(draw, cx, cy, ang, sc, col)
    img.save(FOLIAGE_DIR / "scrub-leaves.png", optimize=True)


# ---------------------------------------------------------------------------
# 3. Pure-Python Multi-Material glTF 2.0 (.glb) Botanical Mesh Builder
# ---------------------------------------------------------------------------
class MeshAccum:
    def __init__(self) -> None:
        self.positions: list[tuple[float, float, float]] = []
        self.normals: list[tuple[float, float, float]] = []
        self.uvs: list[tuple[float, float]] = []
        self.colors: list[tuple[float, float, float]] = []
        self.indices: list[int] = []

    def add_tube(
        self,
        points: list[np.ndarray],
        radii: list[float],
        ao_vals: list[float],
        sides: int = 6,
        v_scale: float = 1.6,
    ) -> None:
        base_idx = len(self.positions)
        prev_u = np.array([1.0, 0.0, 0.0], dtype=np.float32)
        dist = 0.0
        for r_idx, (pt, rad, ao) in enumerate(zip(points, radii, ao_vals)):
            if r_idx == 0:
                tang = points[1] - points[0]
            elif r_idx == len(points) - 1:
                tang = points[-1] - points[-2]
            else:
                tang = points[r_idx + 1] - points[r_idx - 1]
            tlen = float(np.linalg.norm(tang))
            tang = tang / max(1e-6, tlen)
            if r_idx > 0:
                dist += float(np.linalg.norm(pt - points[r_idx - 1]))
            # Parallel transport frame
            u = prev_u - np.dot(prev_u, tang) * tang
            if np.linalg.norm(u) < 1e-4:
                alt = np.array([0.0, 0.0, 1.0], dtype=np.float32) if abs(tang[2]) < 0.8 else np.array([1.0, 0.0, 0.0], dtype=np.float32)
                u = alt - np.dot(alt, tang) * tang
            u /= max(1e-6, float(np.linalg.norm(u)))
            v = np.cross(tang, u)
            prev_u = u

            for s in range(sides + 1):
                theta = (s / sides) * 2.0 * math.pi
                c, sn = math.cos(theta), math.sin(theta)
                nrm = u * c + v * sn
                # Root flare ridges on bottom ring
                flare = 1.0 + (0.24 * math.sin(theta * 5.0) if r_idx == 0 else 0.0)
                p = pt + nrm * (rad * flare)
                self.positions.append((float(p[0]), float(p[1]), float(p[2])))
                self.normals.append((float(nrm[0]), float(nrm[1]), float(nrm[2])))
                self.uvs.append((s / sides, dist * v_scale))
                self.colors.append((ao, ao, ao))

        ring_stride = sides + 1
        for r_idx in range(len(points) - 1):
            a0 = base_idx + r_idx * ring_stride
            a1 = a0 + ring_stride
            for s in range(sides):
                self.indices.extend([a0 + s, a1 + s, a0 + s + 1, a0 + s + 1, a1 + s, a1 + s + 1])

    def add_curved_bough_card(
        self,
        center: np.ndarray,
        crown_center: np.ndarray,
        right: np.ndarray,
        up: np.ndarray,
        width: float,
        height: float,
        bend: float,
        color_rgb: tuple[float, float, float],
        radial_normal_weight: float = 0.78,
    ) -> None:
        """Add a 3x3 curved botanical bough shell with smooth outward spherical normals (AAA foliage shading!)."""
        base_idx = len(self.positions)
        fwd = np.cross(right, up)
        fwd /= max(1e-6, float(np.linalg.norm(fwd)))
        grid_n = 3
        for j in range(grid_n):
            v = j / (grid_n - 1)
            for i in range(grid_n):
                u = i / (grid_n - 1)
                lu = (u - 0.5) * width
                lv = (v - 0.5) * height
                # Gentle cup + arch curvature so cards never look flat edge-on
                cup = -bend * ((u - 0.5) ** 2 * 1.5 + (v - 0.5) ** 2 * 1.1)
                p = center + right * lu + up * lv + fwd * cup

                # Blend outward dome normal from crown center with gentle upward sun lift
                rad_vec = p - crown_center
                rad_vec[1] *= 1.15
                rlen = float(np.linalg.norm(rad_vec))
                rad_n = rad_vec / max(1e-5, rlen)
                nrm = rad_n * radial_normal_weight + fwd * (1.0 - radial_normal_weight)
                nrm[1] += 0.22
                nrm /= max(1e-6, float(np.linalg.norm(nrm)))

                # Spherical ambient occlusion: deep dark interior, warm luminous outer tips
                ao = float(np.clip(0.42 + 0.58 * min(1.0, rlen / max(0.15, width * 1.15)), 0.36, 1.0))
                top_lift = 0.84 + 0.24 * v
                self.positions.append((float(p[0]), float(p[1]), float(p[2])))
                self.normals.append((float(nrm[0]), float(nrm[1]), float(nrm[2])))
                self.uvs.append((u, 1.0 - v))
                self.colors.append((
                    min(1.0, color_rgb[0] * ao * top_lift),
                    min(1.0, color_rgb[1] * ao * top_lift),
                    min(1.0, color_rgb[2] * ao * top_lift),
                ))

        for j in range(grid_n - 1):
            for i in range(grid_n - 1):
                q0 = base_idx + j * grid_n + i
                q1 = q0 + 1
                q2 = q0 + grid_n
                q3 = q2 + 1
                self.indices.extend([q0, q1, q2, q1, q3, q2])


def write_two_part_glb(path: Path, wood: MeshAccum, foliage: MeshAccum, name: str) -> None:
    """Serialize wood (Bark) and foliage (Foliage) submeshes into a clean binary glTF 2.0 (.glb)."""
    buffer_chunks = bytearray()
    buffer_views = []
    accessors = []

    def append_array(data: np.ndarray, comp_type: int, acc_type: str, target: int | None, with_bounds: bool = False) -> int:
        raw = data.tobytes()
        while len(buffer_chunks) % 4 != 0:
            buffer_chunks.append(0)
        offset = len(buffer_chunks)
        buffer_chunks.extend(raw)
        bv = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target is not None:
            bv["target"] = target
        bv_idx = len(buffer_views)
        buffer_views.append(bv)

        acc = {
            "bufferView": bv_idx,
            "componentType": comp_type,
            "count": int(data.shape[0]),
            "type": acc_type,
        }
        if with_bounds:
            acc["min"] = [float(x) for x in data.min(axis=0)]
            acc["max"] = [float(x) for x in data.max(axis=0)]
        acc_idx = len(accessors)
        accessors.append(acc)
        return acc_idx

    primitives = []
    for mat_idx, mesh in enumerate((wood, foliage)):
        if not mesh.positions:
            continue
        pos_arr = np.asarray(mesh.positions, dtype=np.float32)
        nrm_arr = np.asarray(mesh.normals, dtype=np.float32)
        uv_arr = np.asarray(mesh.uvs, dtype=np.float32)
        col_arr = np.asarray(mesh.colors, dtype=np.float32)
        idx_arr = np.asarray(mesh.indices, dtype=np.uint32)

        p_acc = append_array(pos_arr, 5126, "VEC3", 34962, with_bounds=True)
        n_acc = append_array(nrm_arr, 5126, "VEC3", 34962)
        t_acc = append_array(uv_arr, 5126, "VEC2", 34962)
        c_acc = append_array(col_arr, 5126, "VEC3", 34962)
        i_acc = append_array(idx_arr, 5125, "SCALAR", 34963)
        primitives.append({
            "attributes": {"POSITION": p_acc, "NORMAL": n_acc, "TEXCOORD_0": t_acc, "COLOR_0": c_acc},
            "indices": i_acc,
            "material": mat_idx,
        })

    while len(buffer_chunks) % 4 != 0:
        buffer_chunks.append(0)

    gltf = {
        "asset": {"version": "2.0", "generator": "Galopprennbahn Botanical GLB Builder"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": name, "mesh": 0}],
        "materials": [
            {"name": "Bark", "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0.0, "roughnessFactor": 0.94}},
            {"name": "Foliage", "doubleSided": True, "alphaMode": "MASK", "alphaCutoff": 0.42,
             "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0.0, "roughnessFactor": 0.78}},
        ],
        "meshes": [{"name": name, "primitives": primitives}],
        "buffers": [{"byteLength": len(buffer_chunks)}],
        "bufferViews": buffer_views,
        "accessors": accessors,
    }

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "

    total_len = 12 + 8 + len(json_bytes) + 8 + len(buffer_chunks)
    header = struct.pack("<III", 0x46546C67, 2, total_len)
    chunk0 = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    chunk1 = struct.pack("<II", len(buffer_chunks), 0x004E4942) + bytes(buffer_chunks)
    path.write_bytes(header + chunk0 + chunk1)


def build_tree_species(kind: str, seed: int) -> tuple[MeshAccum, MeshAccum]:
    """Generate a normalized (height ~ 1.0) botanical species with realistic branching + layered curved canopy."""
    rng = np.random.default_rng(seed)
    wood = MeshAccum()
    foliage = MeshAccum()

    def make_branch_points(
        start: np.ndarray,
        direction: np.ndarray,
        length: float,
        steps: int,
        droop: float,
        wiggle: float,
    ) -> list[np.ndarray]:
        pts = [start.copy()]
        d = direction / max(1e-6, float(np.linalg.norm(direction)))
        cur = start.copy()
        seg = length / steps
        for i in range(1, steps + 1):
            t = i / steps
            d = d + np.array([rng.uniform(-wiggle, wiggle), droop * t, rng.uniform(-wiggle, wiggle)], dtype=np.float32)
            d /= max(1e-6, float(np.linalg.norm(d)))
            cur = cur + d * seg
            pts.append(cur.copy())
        return pts

    def add_leaf_bouquet(
        tip: np.ndarray,
        crown_center: np.ndarray,
        count: int,
        spread: float,
        card_w: float,
        card_h: float,
        bend: float,
        palette: list[tuple[float, float, float]],
        droop_cards: bool = False,
    ) -> None:
        for _ in range(count):
            off = np.array([
                rng.uniform(-spread, spread),
                rng.uniform(-spread * 0.65, spread * 0.72),
                rng.uniform(-spread, spread),
            ], dtype=np.float32)
            c = tip + off
            yaw = rng.uniform(0, 2 * math.pi)
            if droop_cards:
                pitch = rng.uniform(-0.18, 0.22)
                right = np.array([math.cos(yaw), 0.0, math.sin(yaw)], dtype=np.float32)
                up = np.array([-math.sin(yaw) * math.sin(pitch), math.cos(pitch), math.cos(yaw) * math.sin(pitch)], dtype=np.float32)
            else:
                tilt = rng.uniform(-0.75, 0.75)
                right = np.array([math.cos(yaw), rng.uniform(-0.35, 0.35), math.sin(yaw)], dtype=np.float32)
                right /= max(1e-6, float(np.linalg.norm(right)))
                up = np.array([-math.sin(yaw) * math.sin(tilt), math.cos(tilt), math.cos(yaw) * math.sin(tilt)], dtype=np.float32)
                up = up - np.dot(up, right) * right
                up /= max(1e-6, float(np.linalg.norm(up)))
            col = palette[int(rng.integers(0, len(palette)))]
            sc = rng.uniform(0.82, 1.24)
            foliage.add_curved_bough_card(c, crown_center, right, up, card_w * sc, card_h * sc, bend, col)

    if kind == "oak":
        # Gnarled broad North-German Oak / Linden (height = 1.0, crown radius ~ 0.42)
        crown_center = np.array([0.0, 0.64, 0.0], dtype=np.float32)
        trunk_pts = make_branch_points(
            np.array([0.0, -0.02, 0.0], dtype=np.float32),
            np.array([0.04, 1.0, -0.03], dtype=np.float32),
            0.52, 6, droop=0.02, wiggle=0.09,
        )
        trunk_r = [0.068, 0.046, 0.040, 0.036, 0.030, 0.024, 0.017]
        trunk_ao = [0.55, 0.72, 0.80, 0.84, 0.86, 0.88, 0.90]
        wood.add_tube(trunk_pts, trunk_r, trunk_ao, sides=8, v_scale=2.2)

        palette = [(0.92, 0.98, 0.88), (0.86, 0.94, 0.82), (1.0, 0.95, 0.78), (0.78, 0.88, 0.74)]
        # 7 major spreading primary limbs + secondary forks
        for b in range(7):
            ang = (b / 7.0) * 2.0 * math.pi + rng.uniform(-0.28, 0.28)
            attach = trunk_pts[min(len(trunk_pts) - 1, 3 + (b % 4))]
            elev = rng.uniform(0.38, 0.72) if b < 5 else rng.uniform(0.78, 1.05)
            bdir = np.array([math.cos(ang), elev, math.sin(ang)], dtype=np.float32)
            blen = rng.uniform(0.34, 0.46) if b < 5 else rng.uniform(0.28, 0.36)
            bpts = make_branch_points(attach, bdir, blen, 4, droop=-0.04, wiggle=0.14)
            wood.add_tube(bpts, [0.021, 0.016, 0.012, 0.008, 0.004], [0.70, 0.78, 0.84, 0.88, 0.92], sides=5)
            add_leaf_bouquet(bpts[-1], crown_center, 7, 0.14, 0.28, 0.26, 0.055, palette)

            # Two secondary sub-boughs per primary limb
            for sub in (-1, 1):
                s_ang = ang + sub * rng.uniform(0.45, 0.85)
                s_dir = np.array([math.cos(s_ang), rng.uniform(0.25, 0.75), math.sin(s_ang)], dtype=np.float32)
                s_pts = make_branch_points(bpts[2], s_dir, rng.uniform(0.18, 0.28), 3, droop=-0.05, wiggle=0.16)
                wood.add_tube(s_pts, [0.011, 0.007, 0.004, 0.002], [0.75, 0.82, 0.88, 0.92], sides=4)
                add_leaf_bouquet(s_pts[-1], crown_center, 5, 0.12, 0.25, 0.23, 0.05, palette)

        # Central dome crown cap so silhouette is full & organic from aerial view too
        add_leaf_bouquet(np.array([0.0, 0.84, 0.0], dtype=np.float32), crown_center, 14, 0.18, 0.30, 0.27, 0.06, palette)

    elif kind == "birch":
        # Slender graceful Silver Birch (height = 1.0, airy vertical oval crown, twin-stem option)
        crown_center = np.array([0.0, 0.66, 0.0], dtype=np.float32)
        palette = [(0.96, 1.0, 0.88), (0.90, 0.97, 0.82), (1.0, 0.96, 0.74)]
        for stem in range(2):
            lean_x = 0.09 if stem == 0 else -0.11
            lean_z = 0.04 if stem == 0 else -0.06
            s_len = 0.86 if stem == 0 else 0.74
            t_pts = make_branch_points(
                np.array([lean_x * 0.25, -0.02, lean_z * 0.25], dtype=np.float32),
                np.array([lean_x, 1.0, lean_z], dtype=np.float32),
                s_len, 7, droop=-0.01, wiggle=0.07,
            )
            r0 = 0.032 if stem == 0 else 0.024
            radii = [r0 * (1.0 - 0.82 * (i / 7.0)) for i in range(8)]
            aos = [0.68 + 0.26 * (i / 7.0) for i in range(8)]
            wood.add_tube(t_pts, radii, aos, sides=7, v_scale=2.0)

            for b in range(7):
                ang = (b / 7.0) * 2.0 * math.pi + stem * 1.1 + rng.uniform(-0.3, 0.3)
                idx = min(len(t_pts) - 1, 2 + (b % 5))
                bdir = np.array([math.cos(ang) * 0.7, 0.55 + rng.uniform(-0.15, 0.25), math.sin(ang) * 0.7], dtype=np.float32)
                bpts = make_branch_points(t_pts[idx], bdir, rng.uniform(0.18, 0.28), 3, droop=-0.16, wiggle=0.14)
                wood.add_tube(bpts, [0.008, 0.005, 0.003, 0.0015], [0.76, 0.82, 0.88, 0.92], sides=4)
                add_leaf_bouquet(bpts[-1], crown_center, 6, 0.11, 0.22, 0.24, 0.045, palette)

        add_leaf_bouquet(np.array([0.0, 0.88, 0.0], dtype=np.float32), crown_center, 10, 0.13, 0.24, 0.24, 0.045, palette)

    elif kind == "willow":
        # Pond-edge Weeping / White Willow (leaning multi-stem trunk + cascading curtain boughs)
        crown_center = np.array([0.06, 0.56, 0.0], dtype=np.float32)
        palette = [(0.88, 0.98, 0.84), (0.82, 0.94, 0.80), (0.94, 0.99, 0.86)]
        trunk_pts = make_branch_points(
            np.array([0.0, -0.02, 0.0], dtype=np.float32),
            np.array([0.18, 0.96, 0.06], dtype=np.float32),
            0.48, 5, droop=-0.04, wiggle=0.10,
        )
        wood.add_tube(trunk_pts, [0.062, 0.045, 0.038, 0.031, 0.024, 0.018], [0.58, 0.70, 0.78, 0.84, 0.88, 0.90], sides=7)

        for b in range(8):
            ang = (b / 8.0) * 2.0 * math.pi + rng.uniform(-0.22, 0.22)
            attach = trunk_pts[min(len(trunk_pts) - 1, 2 + (b % 4))]
            bdir = np.array([math.cos(ang), rng.uniform(0.55, 0.95), math.sin(ang)], dtype=np.float32)
            bpts = make_branch_points(attach, bdir, rng.uniform(0.32, 0.44), 4, droop=-0.26, wiggle=0.12)
            wood.add_tube(bpts, [0.017, 0.012, 0.008, 0.005, 0.0025], [0.72, 0.78, 0.84, 0.88, 0.92], sides=4)
            # Hanging willow curtain cards along outer half of each arching bough
            add_leaf_bouquet(bpts[-1] + np.array([0, -0.08, 0], dtype=np.float32), crown_center, 8, 0.14, 0.25, 0.36, 0.045, palette, droop_cards=True)
            add_leaf_bouquet(bpts[2] + np.array([0, -0.04, 0], dtype=np.float32), crown_center, 5, 0.12, 0.24, 0.32, 0.04, palette, droop_cards=True)

        add_leaf_bouquet(np.array([0.08, 0.82, 0.02], dtype=np.float32), crown_center, 12, 0.18, 0.28, 0.30, 0.055, palette)

    else:
        # Hawthorn / Blackberry Scrub Thicket (dense multi-stem bush for tree bases, ditches & paddock edges)
        crown_center = np.array([0.0, 0.42, 0.0], dtype=np.float32)
        palette = [(0.84, 0.94, 0.78), (0.76, 0.88, 0.72), (0.94, 0.88, 0.72)]
        for s in range(5):
            ang = (s / 5.0) * 2.0 * math.pi + rng.uniform(-0.35, 0.35)
            sdir = np.array([math.cos(ang) * 0.55, 0.82, math.sin(ang) * 0.55], dtype=np.float32)
            spts = make_branch_points(np.array([0.0, -0.02, 0.0], dtype=np.float32), sdir, rng.uniform(0.45, 0.65), 3, droop=-0.06, wiggle=0.18)
            wood.add_tube(spts, [0.022, 0.014, 0.008, 0.004], [0.55, 0.68, 0.78, 0.85], sides=4)
            add_leaf_bouquet(spts[-1], crown_center, 6, 0.20, 0.44, 0.38, 0.075, palette)
        add_leaf_bouquet(np.array([0.0, 0.46, 0.0], dtype=np.float32), crown_center, 10, 0.24, 0.48, 0.40, 0.08, palette)

    return wood, foliage


def generate_botanical_glbs() -> None:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    specs = [
        ("bremen-oak.glb", "oak", 1907, "BremenOak"),
        ("silver-birch.glb", "birch", 1924, "SilverBirch"),
        ("pond-willow.glb", "willow", 1951, "PondWillow"),
        ("hawthorn-scrub.glb", "scrub", 1987, "HawthornScrub"),
    ]
    for filename, kind, seed, name in specs:
        wood, foliage = build_tree_species(kind, seed)
        out = MODELS_DIR / filename
        write_two_part_glb(out, wood, foliage, name)
        print(
            f"  built {filename}: wood {len(wood.positions)}v/{len(wood.indices)//3}t, "
            f"foliage {len(foliage.positions)}v/{len(foliage.indices)//3}t ({out.stat().st_size:,} B)"
        )


# ---------------------------------------------------------------------------
# 4. Refine site-nature.json: Strict Mask Pruning + Ecology + Undergrowth Scrub
# ---------------------------------------------------------------------------
def point_dist_to_poly(px: float, pz: float, poly: list[list[float]]) -> float:
    best = 1e9
    n = len(poly)
    for i in range(n):
        x0, z0 = poly[i]
        x1, z1 = poly[(i + 1) % n]
        dx, dz = x1 - x0, z1 - z0
        denom = dx * dx + dz * dz
        t = 0.0 if denom < 1e-6 else max(0.0, min(1.0, ((px - x0) * dx + (pz - z0) * dz) / denom))
        d = math.hypot(px - (x0 + dx * t), pz - (z0 + dz * t))
        if d < best:
            best = d
    return best


def refine_site_nature() -> None:
    nature_path = GEODATA_DIR / "site-nature.json"
    mask_path = GEODATA_DIR / "site-surface-mask.png"
    bldg_path = ROOT / "assets" / "site-buildings.json"
    lod2_path = ROOT / "assets" / "models" / "commentator-tower-context-lod2.glb"

    data = json.loads(nature_path.read_text(encoding="utf-8"))
    mask = np.asarray(Image.open(mask_path).convert("RGBA"), dtype=np.float32) / 255.0
    M = mask.shape[0]

    # Rasterize strict building + road/parking exclusion mask
    b_img = Image.new("L", (M, M), 0)
    bdraw = ImageDraw.Draw(b_img)

    def w2p(x: float, z: float) -> tuple[float, float]:
        return (x / GROUND_WIDTH + 0.5) * (M - 1), (z / GROUND_DEPTH + 0.5) * (M - 1)

    if bldg_path.exists():
        bdata = json.loads(bldg_path.read_text(encoding="utf-8"))
        for feat in bdata.get("features", []):
            pts = [w2p(p[0], p[1]) for p in feat.get("ring", [])]
            if len(pts) >= 3:
                bdraw.polygon(pts, fill=255)

    # Also rasterize exact LoD2 building bounding footprint boxes from the GLB
    if lod2_path.exists():
        raw = lod2_path.read_bytes()
        clen = struct.unpack_from("<I", raw, 12)[0]
        gltf = json.loads(raw[20:20 + clen])
        blen = struct.unpack_from("<I", raw, 20 + clen)[0]
        buf = raw[28 + clen:28 + clen + blen]
        offx = TOWER_WX + (492645.793 - 492676.423)
        offz = TOWER_WZ - (5880324.5875 - 5880339.965)
        for mesh in gltf.get("meshes", []):
            xs, zs = [], []
            for prim in mesh.get("primitives", []):
                acc = gltf["accessors"][prim["attributes"]["POSITION"]]
                bv = gltf["bufferViews"][acc["bufferView"]]
                off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
                for i in range(acc["count"]):
                    x, _y, z = struct.unpack_from("<fff", buf, off + i * 12)
                    xs.append(x + offx)
                    zs.append(z + offz)
            if xs:
                p0 = w2p(min(xs) - 2.5, min(zs) - 2.5)
                p1 = w2p(max(xs) + 2.5, max(zs) + 2.5)
                bdraw.rectangle([p0[0], p0[1], p1[0], p1[1]], fill=255)

    b_img = b_img.filter(ImageFilter.MaxFilter(5))
    bldg_block = np.asarray(b_img) > 127

    # Also rasterize wide road/tram/asphalt mask
    r_img = Image.new("L", (M, M), 0)
    rdraw = ImageDraw.Draw(r_img)
    for rd in data.get("roads", []):
        pts = [w2p(p[0], p[1]) for p in rd.get("points", [])]
        if len(pts) >= 2:
            w = 7 if rd.get("kind") == "secondary" else 4
            rdraw.line(pts, fill=255, width=w)
    road_block = np.asarray(r_img) > 127

    ponds = [w["points"] for w in data.get("water", []) if len(w.get("points", [])) >= 3]
    rng = np.random.default_rng(2026)

    clean_trees = []
    removed = 0
    for t in data.get("trees", []):
        wx, wz, h, crown, sp = t
        px = int(np.clip((wx / GROUND_WIDTH + 0.5) * (M - 1), 0, M - 1))
        pz = int(np.clip((wz / GROUND_DEPTH + 0.5) * (M - 1), 0, M - 1))
        hard = float(mask[pz, px, 2])
        # Prune trees on buildings, asphalt roads, bright parking concrete, or inside the active 1.8 km curved track
        r_oval = oval_radial(wx, wz)
        on_track = (OVAL["rInner"] - 2.5) <= r_oval <= (OVAL["rSandOuter"] + 2.0)
        on_boulevard_verge = 165.0 <= wz <= 215.0 and not road_block[pz, px]
        if bldg_block[pz, px] or road_block[pz, px] or on_track or (hard > 0.62 and not on_boulevard_verge):
            removed += 1
            continue

        # Ecological species assignment:
        # 0 = Bremen Oak / Linden, 1 = Silver Birch, 2 = Pond Willow
        near_pond = any(point_dist_to_poly(wx, wz, p) < 24.0 for p in ponds)
        if near_pond:
            eco_sp = 2  # Pond Willow!
        elif on_boulevard_verge:
            eco_sp = 0  # Boulevard Linden/Oak!
        elif wz < -130.0:
            eco_sp = 1 if rng.random() < 0.34 else 0  # Northern belt: Oak + Silver Birch mix
        else:
            eco_sp = 1 if (sp == 2 or rng.random() < 0.22) else 0

        clean_trees.append([round(wx, 2), round(wz, 2), round(float(h), 1), round(float(crown), 1), eco_sp])

    # Generate ~420 ecological scrub / hawthorn undergrowth placements along pond banks,
    # northern woodland skirt, paddock hedge edges & mature tree bases
    scrub = []
    # 1. Tree-base undergrowth around woodland/paddock trees (never on boulevard/roads/track)
    for wx, wz, h, crown, sp in clean_trees:
        if 165.0 <= wz <= 215.0:
            continue
        if rng.random() < 0.55:
            ang = rng.uniform(0, 2 * math.pi)
            dist = rng.uniform(1.8, max(2.8, crown * 0.72))
            sx = wx + math.cos(ang) * dist
            sz = wz + math.sin(ang) * dist
            px = int(np.clip((sx / GROUND_WIDTH + 0.5) * (M - 1), 0, M - 1))
            pz = int(np.clip((sz / GROUND_DEPTH + 0.5) * (M - 1), 0, M - 1))
            if bldg_block[pz, px] or road_block[pz, px]:
                continue
            r_ov = oval_radial(sx, sz)
            if (OVAL["rInner"] - 2.0) <= r_ov <= (OVAL["rSandOuter"] + 2.0):
                continue
            scrub.append([round(sx, 2), round(sz, 2), round(float(rng.uniform(1.6, 3.4)), 2), round(float(rng.uniform(1.8, 3.8)), 2)])

    # 2. Pond shoreline willow-scrub & alder thickets
    for poly in ponds:
        for i in range(0, len(poly), max(1, len(poly) // 10)):
            x0, z0 = poly[i]
            if rng.random() < 0.65:
                sx = x0 + float(rng.uniform(-4.5, 4.5))
                sz = z0 + float(rng.uniform(-4.5, 4.5))
                r_ov = oval_radial(sx, sz)
                if (OVAL["rInner"] - 2.0) <= r_ov <= (OVAL["rSandOuter"] + 2.0):
                    continue
                scrub.append([round(sx, 2), round(sz, 2), round(float(rng.uniform(1.8, 3.8)), 2), round(float(rng.uniform(2.2, 4.2)), 2)])

    data["species"] = ["bremen_oak", "silver_birch", "pond_willow"]
    data["trees"] = clean_trees
    data["treeCount"] = len(clean_trees)
    data["scrubFormat"] = "[worldX, worldZ, heightM, radiusM]"
    data["scrub"] = scrub[:460]
    nature_path.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    sp_counts = [sum(1 for t in clean_trees if t[4] == s) for s in range(3)]
    print(
        f"  refined site-nature.json: kept {len(clean_trees)} clean trees (pruned {removed} overlapping bldgs/roads/track), "
        f"species [oak={sp_counts[0]}, birch={sp_counts[1]}, willow={sp_counts[2]}], added {len(data['scrub'])} scrub bushes"
    )


def main() -> None:
    print("1/4 Generating tileable PBR normal & bark textures...")
    generate_pbr_maps()
    print("2/4 Generating 512x512 species-specific botanical foliage atlases...")
    generate_foliage_atlases()
    print("3/4 Building multi-material botanical .glb models...")
    generate_botanical_glbs()
    print("4/4 Refining Bremen site-nature.json ecology & exclusion masks...")
    refine_site_nature()
    print("Done!")


if __name__ == "__main__":
    main()
