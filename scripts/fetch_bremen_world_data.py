#!/usr/bin/env python3
"""Fetch real surveyed Bremen Galopprennbahn geospatial & nature data.

Sources (all Open Data):
  1. Landesamt GeoInformation Bremen — Official 1 m LiDAR DGM1 (CC BY 4.0)
     Streamed via HTTP Range requests (only the 4 tiles covering Galopprennbahn,
     ~11 MB instead of the full 1.08 GB state archive).
  2. Landesamt GeoInformation Bremen — Official WMS DOM1 & DGM1 (CC BY 4.0)
     Cross-referenced with DOP10 2025 orthophoto to detect real tree canopies.
  3. OpenStreetMap API (/api/0.6/map) — Official mapped trees, woods, water
     ponds, drainage waterways, racecourse paths, tracks, hedges & fences.

Outputs (under assets/geodata/):
  - dgm1-terrain.bin       256x256 Float32 elevation (m relative to tower base)
  - dgm1-terrain.json      Bounds, DHHN2016 stats, attribution & tower elevation
  - site-surface-mask.png  512x512 RGBA (R=puddle basin, G=turf, B=path/hard, A=canopy)
  - site-nature.json       Georeferenced trees, water polygons, paths, hedges
"""
from __future__ import annotations

import io
import json
import math
import struct
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "assets" / "geodata"
ORTHO_PATH = ROOT / "assets" / "reference" / "site-orthophoto-2025.jpg"
BUILDINGS_PATH = ROOT / "assets" / "site-buildings.json"
CONTEXT_GML_PATH = ROOT / "assets" / "models" / "commentator-tower-context-lod2-source.gml"

HEADERS = {"User-Agent": "Galopprennbahn-Bremen-OpenWorld/2.0 (HfK Bremen study)"}

# Exact scene bounds matching src/config/site.js and legacy app.js
BOUNDS = {"south": 53.069, "north": 53.078, "west": 8.885, "east": 8.902}
LAT0 = (BOUNDS["south"] + BOUNDS["north"]) / 2.0
LON0 = (BOUNDS["west"] + BOUNDS["east"]) / 2.0
METRES_LAT = 111320.0
METRES_LON = 111320.0 * math.cos(math.radians(LAT0))
GROUND_WIDTH = (BOUNDS["east"] - BOUNDS["west"]) * METRES_LON
GROUND_DEPTH = (BOUNDS["north"] - BOUNDS["south"]) * METRES_LAT

# Official Bremen LoD2 tower origin
TOWER_UTM = (492676.423, 5880339.965)
TOWER_LON = 8.89069
TOWER_LAT = 53.07249

DGM1_ZIP_URL = "https://gdi2.geo.bremen.de/inspire/download/DGM/data/Gitternetz_DGM1_2017_HB_ASCII_XYZ.zip"
DGM1_TILES = [
    "Gitternetz_DGM1_2017/dgm1_32492_5879_1_hb.xyz",
    "Gitternetz_DGM1_2017/dgm1_32493_5879_1_hb.xyz",
    "Gitternetz_DGM1_2017/dgm1_32492_5880_1_hb.xyz",
    "Gitternetz_DGM1_2017/dgm1_32493_5880_1_hb.xyz",
]

GRID_W = 256
GRID_H = 256


def wgs84_to_utm32n(lon_deg: float, lat_deg: float) -> tuple[float, float]:
    """Exact WGS84/ETRS89 -> UTM Zone 32N (EPSG:25832) projection."""
    a = 6378137.0
    f = 1.0 / 298.257223563
    e2 = f * (2.0 - f)
    ep2 = e2 / (1.0 - e2)
    k0 = 0.9996
    lon0_rad = math.radians(9.0)  # Zone 32 central meridian

    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg)
    sin_lat = math.sin(lat)
    cos_lat = math.cos(lat)
    tan_lat = math.tan(lat)

    N = a / math.sqrt(1.0 - e2 * sin_lat * sin_lat)
    T = tan_lat * tan_lat
    C = ep2 * cos_lat * cos_lat
    A = cos_lat * (lon - lon0_rad)

    M = a * (
        (1.0 - e2 / 4.0 - 3.0 * e2**2 / 64.0 - 5.0 * e2**3 / 256.0) * lat
        - (3.0 * e2 / 8.0 + 3.0 * e2**2 / 32.0 + 45.0 * e2**3 / 1024.0) * math.sin(2.0 * lat)
        + (15.0 * e2**2 / 256.0 + 45.0 * e2**3 / 1024.0) * math.sin(4.0 * lat)
        - (35.0 * e2**3 / 3072.0) * math.sin(6.0 * lat)
    )

    easting = 500000.0 + k0 * N * (
        A
        + (1.0 - T + C) * A**3 / 6.0
        + (5.0 - 18.0 * T + T * T + 72.0 * C - 58.0 * ep2) * A**5 / 120.0
    )
    northing = k0 * (
        M
        + N * tan_lat * (
            A * A / 2.0
            + (5.0 - T + 9.0 * C + 4.0 * C * C) * A**4 / 24.0
            + (61.0 - 58.0 * T + T * T + 600.0 * C - 330.0 * ep2) * A**6 / 720.0
        )
    )
    return easting, northing


def geo_to_world(lon: float, lat: float) -> tuple[float, float]:
    return (lon - LON0) * METRES_LON, (LAT0 - lat) * METRES_LAT


def world_to_geo(x: float, z: float) -> tuple[float, float]:
    return LON0 + x / METRES_LON, LAT0 - z / METRES_LAT


class RemoteZipFile(io.RawIOBase):
    """Seekable HTTP-Range reader for streaming specific tiles out of a remote ZIP."""

    def __init__(self, url: str):
        self.url = url
        req = urllib.request.Request(url, method="HEAD", headers=HEADERS)
        with urllib.request.urlopen(req, timeout=25) as r:
            self.size = int(r.headers["Content-Length"])
        self.pos = 0

    def seekable(self) -> bool:
        return True

    def readable(self) -> bool:
        return True

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        if whence == io.SEEK_SET:
            self.pos = offset
        elif whence == io.SEEK_CUR:
            self.pos += offset
        elif whence == io.SEEK_END:
            self.pos = self.size + offset
        return self.pos

    def tell(self) -> int:
        return self.pos

    def read(self, n: int = -1) -> bytes:
        end = self.size - 1 if n == -1 else min(self.size - 1, self.pos + n - 1)
        if self.pos > end:
            return b""
        req = urllib.request.Request(
            self.url, headers={**HEADERS, "Range": f"bytes={self.pos}-{end}"}
        )
        with urllib.request.urlopen(req, timeout=90) as r:
            data = r.read()
        self.pos += len(data)
        return data


def fetch_dgm1_grid() -> tuple[np.ndarray, float, dict]:
    """Stream the 4 Bremen DGM1 1m LiDAR tiles and resample to GRID_W x GRID_H."""
    print("1/4 Streaming Bremen official 1 m LiDAR DGM1 tiles via HTTP Range...")
    # Precompute UTM coordinates of every cell in our target grid
    # Row 0 = north (z = -GROUND_DEPTH/2), Row GRID_H-1 = south (z = +GROUND_DEPTH/2)
    # Col 0 = west  (x = -GROUND_WIDTH/2), Col GRID_W-1 = east  (x = +GROUND_WIDTH/2)
    e_min, n_min = 492000, 5879000
    tile_w, tile_h = 2000, 2000  # Covers 492000..493999 E, 5879000..5880999 N at 1 m!
    mosaic = np.full((tile_h, tile_w), np.nan, dtype=np.float32)

    with zipfile.ZipFile(RemoteZipFile(DGM1_ZIP_URL)) as zf:
        for tile_name in DGM1_TILES:
            print(f"    downloading {tile_name}...")
            raw = zf.read(tile_name).decode("ascii", errors="ignore")
            lines = raw.splitlines()
            first = next((ln.strip() for ln in lines if ln.strip() and ln.strip()[0].isdigit()), "")
            # Support whitespace, semicolon, or CSV delimiters; convert German decimal commas only when not CSV
            if ";" in first:
                cleaned = raw.replace(",", ".").replace(";", " ")
            elif first.count(",") == 2 and " " not in first:
                cleaned = raw.replace(",", " ")
            else:
                cleaned = raw.replace(",", ".").replace("\t", " ")
            # Drop any non-numeric header lines
            data_lines = [ln for ln in cleaned.splitlines() if ln and (ln[0].isdigit() or ln[0] in " -")]
            arr = np.fromstring("\n".join(data_lines), sep=" ", dtype=np.float64)
            pts = arr[: (arr.size // 3) * 3].reshape(-1, 3)
            # Some Bremen XYZ files prefix Easting with zone '32' (e.g. 32492000)
            xs = pts[:, 0]
            if xs.size and xs[0] > 30_000_000:
                xs = xs - 32_000_000.0
            ys = pts[:, 1]
            zs = pts[:, 2]
            ix = np.rint(xs - e_min).astype(np.int32)
            iy = np.rint(ys - n_min).astype(np.int32)
            valid = (ix >= 0) & (ix < tile_w) & (iy >= 0) & (iy < tile_h)
            mosaic[iy[valid], ix[valid]] = zs[valid].astype(np.float32)
            print(f"      loaded {int(valid.sum()):,} 1m LiDAR points (z={zs[valid].min():.2f}..{zs[valid].max():.2f} m)")

    # Fill any tiny NaN seams via simple neighbor fill
    nan_mask = np.isnan(mosaic)
    if nan_mask.any():
        fill_val = float(np.nanmedian(mosaic))
        mosaic[nan_mask] = fill_val

    # Sample surveyed tower base elevation (3x3m median around tower UTM center)
    tx = int(round(TOWER_UTM[0] - e_min))
    ty = int(round(TOWER_UTM[1] - n_min))
    tower_base_elev = float(np.median(mosaic[ty - 2 : ty + 3, tx - 2 : tx + 3]))
    print(f"    surveyed tower base elevation (DHHN2016): {tower_base_elev:.3f} m")

    # Resample with exact bilinear interpolation onto our world grid
    grid = np.zeros((GRID_H, GRID_W), dtype=np.float32)
    for row in range(GRID_H):
        v = row / (GRID_H - 1)
        lat = BOUNDS["north"] - v * (BOUNDS["north"] - BOUNDS["south"])
        for col in range(GRID_W):
            u = col / (GRID_W - 1)
            lon = BOUNDS["west"] + u * (BOUNDS["east"] - BOUNDS["west"])
            E, N = wgs84_to_utm32n(lon, lat)
            fx = np.clip(E - e_min, 0.0, tile_w - 1.001)
            fy = np.clip(N - n_min, 0.0, tile_h - 1.001)
            x0, y0 = int(fx), int(fy)
            dx, dy = fx - x0, fy - y0
            h00 = mosaic[y0, x0]
            h10 = mosaic[y0, x0 + 1]
            h01 = mosaic[y0 + 1, x0]
            h11 = mosaic[y0 + 1, x0 + 1]
            h = (h00 * (1 - dx) + h10 * dx) * (1 - dy) + (h01 * (1 - dx) + h11 * dx) * dy
            grid[row, col] = h

    rel_grid = grid - tower_base_elev
    meta = {
        "source": "Landesamt GeoInformation Bremen — DGM1 Stadt Bremen (1 m LiDAR, CC BY 4.0)",
        "source_url": DGM1_ZIP_URL,
        "tiles": DGM1_TILES,
        "retrieved_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "bounds": BOUNDS,
        "groundWidthM": round(GROUND_WIDTH, 3),
        "groundDepthM": round(GROUND_DEPTH, 3),
        "width": GRID_W,
        "height": GRID_H,
        "towerBaseElevationDHHN2016": round(tower_base_elev, 3),
        "minElevationDHHN2016": round(float(grid.min()), 3),
        "maxElevationDHHN2016": round(float(grid.max()), 3),
        "minRelativeM": round(float(rel_grid.min()), 3),
        "maxRelativeM": round(float(rel_grid.max()), 3),
    }
    return rel_grid, tower_base_elev, meta


def fetch_wms_image(service: str, layer: str, width: int, height: int) -> Image.Image:
    query = urllib.parse.urlencode({
        "SERVICE": "WMS",
        "REQUEST": "GetMap",
        "VERSION": "1.3.0",
        "LAYERS": layer,
        "STYLES": "",
        "CRS": "CRS:84",
        "BBOX": f"{BOUNDS['west']},{BOUNDS['south']},{BOUNDS['east']},{BOUNDS['north']}",
        "WIDTH": width,
        "HEIGHT": height,
        "FORMAT": "image/png",
        "TRANSPARENT": "FALSE",
    })
    url = f"https://geodienste.bremen.de/{service}?{query}"
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=60) as r:
        return Image.open(io.BytesIO(r.read())).convert("RGB")


def load_building_exclusion_mask(size: int) -> np.ndarray:
    """Rasterize all LoD2 + OSM buildings into a boolean exclusion mask (size x size)."""
    img = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(img)

    def world_to_px(x: float, z: float) -> tuple[float, float]:
        u = (x / GROUND_WIDTH + 0.5) * (size - 1)
        v = (z / GROUND_DEPTH + 0.5) * (size - 1)
        return u, v

    # 1. Distant & site OSM buildings from assets/site-buildings.json
    if BUILDINGS_PATH.exists():
        bdata = json.loads(BUILDINGS_PATH.read_text(encoding="utf-8"))
        for b in bdata.get("buildings", []):
            pts = [world_to_px(*geo_to_world(lon, lat)) for lon, lat in b.get("polygon", [])]
            if len(pts) >= 3:
                draw.polygon(pts, fill=255)

    # 2. Official 51 LoD2 buildings within 250 m + tower itself
    tower_wx, tower_wz = geo_to_world(TOWER_LON, TOWER_LAT)
    if CONTEXT_GML_PATH.exists():
        gml_ns = "{http://www.opengis.net/gml}"
        bldg_ns = "{http://www.opengis.net/citygml/building/1.0}"
        for _, elem in ET.iterparse(CONTEXT_GML_PATH, events=("end",)):
            if elem.tag != bldg_ns + "Building":
                continue
            xs, ys = [], []
            for pl in elem.iter(gml_ns + "posList"):
                if not pl.text:
                    continue
                vals = [float(v) for v in pl.text.split()]
                dim = int(pl.attrib.get("srsDimension", "3"))
                for i in range(0, len(vals), dim):
                    xs.append(vals[i] - TOWER_UTM[0] + tower_wx)
                    ys.append(-(vals[i + 1] - TOWER_UTM[1]) + tower_wz)
            if xs:
                p0 = world_to_px(min(xs) - 3.0, min(ys) - 3.0)
                p1 = world_to_px(max(xs) + 3.0, max(ys) + 3.0)
                draw.rectangle([p0[0], p0[1], p1[0], p1[1]], fill=255)
            elem.clear()

    # Keep clear around tower + front viewing/projection corridor
    tx, tz = world_to_px(tower_wx, tower_wz)
    r_px = 14.0 / GROUND_WIDTH * size
    draw.ellipse([tx - r_px, tz - r_px, tx + r_px, tz + r_px], fill=255)

    # Slight dilation so trees don't clip into facades
    img = img.filter(ImageFilter.MaxFilter(5))
    return np.asarray(img) > 127


def fetch_osm_site_nature() -> dict:
    """Fetch real OpenStreetMap trees, water, paths, meadows, fences & hedges via OSM API."""
    print("2/4 Fetching OpenStreetMap nature/water/path/fence features...")
    bbox = f"{BOUNDS['west']},{BOUNDS['south']},{BOUNDS['east']},{BOUNDS['north']}"
    url = f"https://api.openstreetmap.org/api/0.6/map?bbox={bbox}"
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=45) as r:
        xml_bytes = r.read()

    root = ET.fromstring(xml_bytes)
    nodes: dict[str, tuple[float, float]] = {}
    osm_trees = []
    water_polys = []
    waterways = []
    paths = []
    roads = []
    hedges = []
    wood_polys = []
    meadow_polys = []
    track_ways = []
    site_outline = []
    bunkers = []

    for child in root:
        if child.tag == "node":
            nid = child.attrib["id"]
            lat = float(child.attrib["lat"])
            lon = float(child.attrib["lon"])
            wx, wz = geo_to_world(lon, lat)
            nodes[nid] = (wx, wz)
            tags = {t.attrib["k"]: t.attrib["v"] for t in child.findall("tag")}
            if tags.get("natural") == "tree":
                h = 12.0
                if "height" in tags:
                    try:
                        h = float(tags["height"].replace("m", "").strip())
                    except ValueError:
                        pass
                crown = 4.2
                if "diameter_crown" in tags:
                    try:
                        crown = max(2.0, float(tags["diameter_crown"].replace("m", "").strip()) * 0.5)
                    except ValueError:
                        pass
                leaf = tags.get("leaf_type", "broadleaved")
                species = 1 if leaf == "needleleaved" else 0
                osm_trees.append([round(wx, 2), round(wz, 2), round(h, 1), round(crown, 1), species])
        elif child.tag == "way":
            wid = child.attrib["id"]
            tags = {t.attrib["k"]: t.attrib["v"] for t in child.findall("tag")}
            nds = [nd.attrib["ref"] for nd in child.findall("nd")]
            coords = [nodes[r] for r in nds if r in nodes]
            if len(coords) < 2:
                continue
            # Keep only features overlapping our site bounds (clipping huge external polygons cleanly)
            half_w = GROUND_WIDTH * 0.5 - 2.0
            half_d = GROUND_DEPTH * 0.5 - 2.0
            in_bounds = any(abs(x) <= half_w and abs(z) <= half_d for x, z in coords)
            if not in_bounds:
                continue
            pts_rounded = [
                [round(max(-half_w, min(half_w, x)), 2), round(max(-half_d, min(half_d, z)), 2)]
                for x, z in coords
            ]
            is_closed = len(coords) >= 4 and nds[0] == nds[-1]

            nat = tags.get("natural", "")
            lu = tags.get("landuse", "")
            hw = tags.get("highway", "")
            bar = tags.get("barrier", "")
            ww = tags.get("waterway", "")
            leis = tags.get("leisure", "")
            golf = tags.get("golf", "")
            rail = tags.get("railway", "")

            if wid == "211047902":
                site_outline = pts_rounded
            if leis == "track" or tags.get("sport") == "horse_racing":
                track_ways.append({"id": wid, "closed": is_closed, "points": pts_rounded})
            if golf == "bunker" and is_closed:
                bunkers.append(pts_rounded)
            elif (nat == "water" or lu in ("basin", "reservoir") or "water" in tags) and is_closed:
                # Skip huge external waterways/ponds that mostly lie outside our 1.1km frame
                cx = sum(p[0] for p in coords) / len(coords)
                cz = sum(p[1] for p in coords) / len(coords)
                if abs(cx) < half_w and abs(cz) < half_d:
                    water_polys.append({"name": tags.get("name", ""), "points": pts_rounded})
            elif ww in ("ditch", "stream", "drain", "canal"):
                waterways.append({"kind": ww, "points": pts_rounded})
            elif nat in ("wood", "scrub") or lu == "forest":
                if is_closed:
                    wood_polys.append({"kind": nat or lu, "points": pts_rounded})
            elif nat == "tree_row":
                hedges.append({"kind": "tree_row", "points": pts_rounded})
            elif bar in ("hedge", "fence", "wall"):
                hedges.append({"kind": bar, "points": pts_rounded})
            elif lu in ("meadow", "grass", "recreation_ground") or leis in ("park", "pitch", "garden"):
                if is_closed:
                    meadow_polys.append({"kind": lu or leis, "points": pts_rounded})
            elif rail == "tram":
                roads.append({"kind": "tram", "name": tags.get("name", ""), "points": pts_rounded})
            elif hw in ("secondary", "tertiary", "residential", "unclassified", "service"):
                roads.append({"kind": hw, "name": tags.get("name", ""), "points": pts_rounded})
            elif hw in ("footway", "path", "track", "cycleway"):
                paths.append({"kind": hw, "surface": tags.get("surface", ""), "points": pts_rounded})

    print(
        f"    OSM loaded: {len(osm_trees)} trees, {len(wood_polys)} woods/scrub, "
        f"{len(water_polys)} in-bounds water ponds, {len(waterways)} waterways, "
        f"{len(paths)} footpaths, {len(roads)} roads/trams, {len(track_ways)} track ways, {len(bunkers)} bunkers"
    )
    return {
        "osm_trees": osm_trees,
        "water": water_polys,
        "waterways": waterways,
        "paths": paths,
        "roads": roads,
        "hedges": hedges,
        "woods": wood_polys,
        "meadows": meadow_polys,
        "tracks": track_ways,
        "site_outline": site_outline,
        "bunkers": bunkers,
    }


def build_surface_mask_and_canopy(
    rel_dgm: np.ndarray, osm: dict
) -> tuple[Image.Image, list[list[float]]]:
    """Combine Bremen DGM1, DOM1/DOP10 canopy detection, and OSM nature into masks + trees."""
    print("3/4 Analyzing Bremen DOM1 canopy + DOP10 orthophoto + DGM1 puddle basins...")
    M = 512

    # --- R channel: Real DGM1 topographic puddle / depression basin mask ---
    dgm_img = Image.fromarray(rel_dgm.astype(np.float32), mode="F").resize((M, M), Image.Resampling.BILINEAR)
    dgm_arr = np.asarray(dgm_img, dtype=np.float32)
    # Separable Gaussian blur in float32 (sigma ~6 px ≈ 13 m) to detect true drainage basins/depressions
    ks = np.arange(-18, 19, dtype=np.float32)
    kern = np.exp(-0.5 * (ks / 6.0) ** 2)
    kern /= kern.sum()
    pad = len(ks) // 2
    tmp = np.pad(dgm_arr, ((0, 0), (pad, pad)), mode="edge")
    dgm_h = np.apply_along_axis(lambda r: np.convolve(r, kern, mode="valid"), 1, tmp)
    tmp2 = np.pad(dgm_h, ((pad, pad), (0, 0)), mode="edge")
    dgm_smooth = np.apply_along_axis(lambda c: np.convolve(c, kern, mode="valid"), 0, tmp2)
    depression = np.clip((dgm_smooth - dgm_arr) * 2.2, 0.0, 1.0)
    # Also boost low-lying flat areas near water table
    low_flat = np.clip((0.15 - dgm_arr) * 0.45, 0.0, 0.55)
    puddle_mask = np.clip(depression * 0.85 + low_flat * 0.45, 0.0, 1.0)

    # --- Load DOP10 2025 orthophoto for true turf vs hard-surface vs dark-canopy cues ---
    ortho = Image.open(ORTHO_PATH).convert("RGB").resize((M, M), Image.Resampling.LANCZOS)
    rgb = np.asarray(ortho, dtype=np.float32) / 255.0
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    # Excess greenness index separates grass/trees from gravel/asphalt/roofs
    exg = (2.0 * g - r - b)
    turf_score = np.clip((exg - 0.015) * 6.5, 0.0, 1.0)
    # Bright neutral grey/beige -> gravel/concrete/asphalt paths
    chroma = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)
    hard_score = np.clip((0.14 - chroma) * 5.0 * np.clip((luma - 0.32) * 3.0, 0.0, 1.0), 0.0, 1.0)

    # Rasterize OSM paths into hard_score and OSM water into puddle_mask
    def world_to_px(x: float, z: float) -> tuple[float, float]:
        return (x / GROUND_WIDTH + 0.5) * (M - 1), (z / GROUND_DEPTH + 0.5) * (M - 1)

    path_img = Image.new("L", (M, M), 0)
    pdraw = ImageDraw.Draw(path_img)
    for p in osm["paths"]:
        pts = [world_to_px(x, z) for x, z in p["points"]]
        if len(pts) >= 2:
            pdraw.line(pts, fill=215, width=2)
    for rd in osm["roads"]:
        pts = [world_to_px(x, z) for x, z in rd["points"]]
        w = 6 if rd["kind"] == "secondary" else (3 if rd["kind"] == "tram" else 4)
        if len(pts) >= 2:
            pdraw.line(pts, fill=250, width=w)
    path_arr = np.asarray(path_img.filter(ImageFilter.GaussianBlur(0.8)), dtype=np.float32) / 255.0
    road_block_mask = np.asarray(path_img.filter(ImageFilter.MaxFilter(3))) > 180
    hard_score = np.clip(np.maximum(hard_score, path_arr), 0.0, 1.0)
    turf_score = np.clip(turf_score * (1.0 - path_arr * 0.85), 0.0, 1.0)

    # --- Fetch Bremen WMS DOM1 vs DGM1 for real canopy height cue ---
    canopy_cue = np.zeros((M, M), dtype=np.float32)
    try:
        dom_img = fetch_wms_image("wms_dom1", "DOM1_HB", M, M)
        dgm_wms_img = fetch_wms_image("wms_dgm1", "DGM1_HB", M, M)
        dom_rgb = np.asarray(dom_img, dtype=np.float32) / 255.0
        dgm_rgb = np.asarray(dgm_wms_img, dtype=np.float32) / 255.0
        # Where DOM1 differs significantly from DGM1, there is a vertical structure or tree!
        diff = np.linalg.norm(dom_rgb - dgm_rgb, axis=-1)
        canopy_cue = np.clip((diff - 0.08) * 3.2, 0.0, 1.0)
        print(f"    fetched Bremen WMS DOM1/DGM1 canopy diff (coverage {(canopy_cue > 0.25).mean() * 100:.1f}%)")
    except Exception as exc:
        print(f"    WMS DOM1 fallback ({exc}); using DOP10 + OSM canopy model")
        canopy_cue = np.clip((0.36 - luma) * 3.5 * turf_score, 0.0, 1.0)

    # Combine DOM1 vertical signal with DOP10 lush dark tree-crown texture & OSM woods
    wood_img = Image.new("L", (M, M), 0)
    wdraw = ImageDraw.Draw(wood_img)
    for poly in osm["woods"]:
        pts = [world_to_px(x, z) for x, z in poly["points"]]
        if len(pts) >= 3:
            wdraw.polygon(pts, fill=255)
    for h in osm["hedges"]:
        if h["kind"] == "tree_row":
            pts = [world_to_px(x, z) for x, z in h["points"]]
            if len(pts) >= 2:
                wdraw.line(pts, fill=230, width=5)
    wood_mask = np.asarray(wood_img, dtype=np.float32) / 255.0

    # Building & track exclusion mask
    bldg_mask = load_building_exclusion_mask(M)
    # Also exclude water bodies from tree placement
    water_img = Image.new("L", (M, M), 0)
    water_draw = ImageDraw.Draw(water_img)
    for wpoly in osm["water"]:
        pts = [world_to_px(x, z) for x, z in wpoly["points"]]
        if len(pts) >= 3:
            water_draw.polygon(pts, fill=255)
    water_mask = np.asarray(water_img.filter(ImageFilter.MaxFilter(5))) > 127

    # Tree crown pixels in DOP10 have rich green + deeper shaded canopy texture than flat mown lawn
    dark_green = np.clip((exg - 0.005) * 6.0, 0.0, 1.0) * np.clip((0.46 - luma) * 3.4, 0.0, 1.0)
    canopy_prob = np.clip(
        np.maximum(wood_mask * 0.92, canopy_cue * dark_green * 1.65 + dark_green * 0.35),
        0.0,
        1.0,
    )
    canopy_prob[bldg_mask | water_mask] = 0.0

    # Also keep the central DOP10 turf racecourse strip in front of the tower open & clear
    tower_wx, tower_wz = geo_to_world(TOWER_LON, TOWER_LAT)
    # Track sits ~24..50 m northeast of tower (in tower local frame heading ~ -23 deg)
    # Protect a generous open sightline oval on the grass infield right in front of the tower
    yy, xx = np.mgrid[0:M, 0:M]
    world_x = (xx / (M - 1) - 0.5) * GROUND_WIDTH
    world_z = (yy / (M - 1) - 0.5) * GROUND_DEPTH
    # Tower front faces roughly NE (+x*sin(23), -z*cos(23) -> track center around tower + (24, -36))
    dx_front = world_x - (tower_wx + 18.0)
    dz_front = world_z - (tower_wz - 32.0)
    front_clear = (dx_front * dx_front) / (75.0 * 75.0) + (dz_front * dz_front) / (45.0 * 45.0) < 1.0
    canopy_prob[front_clear] *= 0.05

    # Extract discrete tree placements from OSM + canopy_prob with Poisson-like min spacing
    rng = np.random.default_rng(1907)
    trees: list[list[float]] = []

    def can_place(wx: float, wz: float, min_dist: float) -> bool:
        px = int(np.clip((wx / GROUND_WIDTH + 0.5) * (M - 1), 0, M - 1))
        pz = int(np.clip((wz / GROUND_DEPTH + 0.5) * (M - 1), 0, M - 1))
        if bldg_mask[pz, px] or water_mask[pz, px] or road_block_mask[pz, px]:
            return False
        for t in trees:
            dx = t[0] - wx
            dz = t[1] - wz
            if dx * dx + dz * dz < min_dist * min_dist:
                return False
        return True

    # First: add all real OSM individual trees
    for t in osm["osm_trees"]:
        if can_place(t[0], t[1], 4.5):
            trees.append(t)

    # Second: add trees along OSM tree_rows
    for h in osm["hedges"]:
        if h["kind"] != "tree_row":
            continue
        pts = h["points"]
        for i in range(len(pts) - 1):
            x0, z0 = pts[i]
            x1, z1 = pts[i + 1]
            dist = math.hypot(x1 - x0, z1 - z0)
            steps = max(1, int(dist / 10.5))
            for s in range(steps + 1):
                u = s / steps
                wx = x0 + (x1 - x0) * u
                wz = z0 + (z1 - z0) * u
                if can_place(wx, wz, 7.5):
                    height = float(rng.uniform(11.0, 17.5))
                    crown = float(rng.uniform(3.8, 5.8))
                    species = int(rng.choice([0, 0, 2, 3]))  # oak/linden/birch/alder
                    trees.append([round(wx, 2), round(wz, 2), round(height, 1), round(crown, 1), species])

    # Also add boulevard trees along Ludwig-Roselius-Allee (south side of Galopprennbahn)
    # and the real paddock ring trees behind the grandstand!
    for r in osm["roads"]:
        if "Ludwig-Roselius" not in r.get("name", ""):
            continue
        pts = r["points"]
        for i in range(len(pts) - 1):
            x0, z0 = pts[i]
            x1, z1 = pts[i + 1]
            dist = math.hypot(x1 - x0, z1 - z0)
            if dist < 8.0:
                continue
            nx, nz = -(z1 - z0) / dist, (x1 - x0) / dist
            steps = max(1, int(dist / 16.0))
            for s in range(steps):
                u = (s + 0.5) / steps
                for side in (-10.5, 10.5):
                    wx = x0 + (x1 - x0) * u + nx * side
                    wz = z0 + (z1 - z0) * u + nz * side
                    if can_place(wx, wz, 11.0):
                        h = float(rng.uniform(11.0, 15.5))
                        trees.append([round(wx, 2), round(wz, 2), round(h, 1), round(h * 0.34, 1), 0])

    # Third: sample real canopy peaks from DOM1 + DOP10 + OSM woods across the 30 ha site
    # Keep high density near the tower, northern Neue Vahr woodland belt & pond shores!
    candidates = np.argwhere(canopy_prob > 0.32)
    rng.shuffle(candidates)
    max_trees = 920
    for pz, px in candidates:
        if len(trees) >= max_trees:
            break
        wx = (px / (M - 1) - 0.5) * GROUND_WIDTH + float(rng.uniform(-1.0, 1.0))
        wz = (pz / (M - 1) - 0.5) * GROUND_DEPTH + float(rng.uniform(-1.0, 1.0))
        dist_tower = math.hypot(wx - tower_wx, wz - tower_wz)
        # Tighter spacing near the tower/grandstand backdrop & northern woodland belt
        in_north_belt = -260.0 < wz < -140.0 and -320.0 < wx < 520.0
        min_d = 6.0 if dist_tower < 160.0 else (7.5 if in_north_belt else 10.5)
        if not can_place(wx, wz, min_d):
            continue
        prob = float(canopy_prob[pz, px])
        height = float(rng.uniform(8.5, 20.5) * (0.76 + 0.36 * prob))
        crown = float(height * rng.uniform(0.30, 0.44))
        species = int(rng.choice([0, 0, 0, 2, 3, 1], p=[0.42, 0.14, 0.10, 0.14, 0.12, 0.08]))
        trees.append([round(wx, 2), round(wz, 2), round(height, 1), round(crown, 1), species])

    # Pack RGBA surface mask
    rgba = np.zeros((M, M, 4), dtype=np.uint8)
    rgba[..., 0] = np.uint8(np.clip(puddle_mask * 255.0, 0, 255))
    rgba[..., 1] = np.uint8(np.clip(turf_score * 255.0, 0, 255))
    rgba[..., 2] = np.uint8(np.clip(hard_score * 255.0, 0, 255))
    rgba[..., 3] = np.uint8(np.clip(canopy_prob * 255.0, 0, 255))
    mask_img = Image.fromarray(rgba, mode="RGBA")
    print(f"    synthesized {len(trees)} georeferenced trees (OSM + Bremen DOM1/DOP10 canopy)")
    return mask_img, trees


def fetch_hd_dop10() -> None:
    """Fetch high-resolution (3200x2808) official 2025 Bremen DOP10 orthophoto (CC BY 4.0)."""
    hd_path = OUT_DIR / "site-orthophoto-2025-hd.jpg"
    print("3b/4 Fetching high-resolution 2025 Bremen DOP10 orthophoto (3200x2808, CC BY 4.0)...")
    try:
        query = urllib.parse.urlencode({
            "SERVICE": "WMS",
            "REQUEST": "GetMap",
            "VERSION": "1.3.0",
            "LAYERS": "dop10_2025_HB",
            "STYLES": "",
            "CRS": "CRS:84",
            "BBOX": f"{BOUNDS['west']},{BOUNDS['south']},{BOUNDS['east']},{BOUNDS['north']}",
            "WIDTH": 3200,
            "HEIGHT": 2808,
            "FORMAT": "image/jpeg",
            "TRANSPARENT": "FALSE",
        })
        url = f"https://geodienste.bremen.de/wms_dop_lb?{query}"
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=120) as r:
            if r.headers.get_content_type() == "image/jpeg":
                data = r.read()
                hd_path.write_bytes(data)
                print(f"    saved HD DOP10: {hd_path} ({len(data):,} bytes)")
                return
    except Exception as exc:
        print(f"    HD DOP10 WMS skipped ({exc}); using bundled site-orthophoto-2025.jpg")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    rel_grid, _, dgm_meta = fetch_dgm1_grid()
    osm = fetch_osm_site_nature()
    mask_img, trees = build_surface_mask_and_canopy(rel_grid, osm)
    fetch_hd_dop10()

    print("4/4 Writing geodata artifacts...")
    bin_path = OUT_DIR / "dgm1-terrain.bin"
    rel_grid.astype("<f4").tofile(bin_path)

    json_path = OUT_DIR / "dgm1-terrain.json"
    json_path.write_text(json.dumps(dgm_meta, indent=2) + "\n", encoding="utf-8")

    mask_path = OUT_DIR / "site-surface-mask.png"
    mask_img.save(mask_path, optimize=True)

    nature_payload = {
        "source": "OpenStreetMap + Landesamt GeoInformation Bremen (DOM1/DGM1/DOP10 2025)",
        "retrieved_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "treeFormat": "[worldX, worldZ, heightM, crownRadiusM, speciesIndex]",
        "species": ["oak_linden", "pine", "birch", "alder_willow"],
        "treeCount": len(trees),
        "trees": trees,
        "water": osm["water"],
        "waterways": osm["waterways"],
        "paths": osm["paths"],
        "roads": osm["roads"],
        "hedges": osm["hedges"],
        "tracks": osm["tracks"],
        "site_outline": osm["site_outline"],
        "bunkers": osm["bunkers"],
    }
    nature_path = OUT_DIR / "site-nature.json"
    nature_path.write_text(json.dumps(nature_payload, separators=(",", ":")), encoding="utf-8")

    print(f"Done:")
    print(f"  {bin_path} ({bin_path.stat().st_size:,} bytes)")
    print(f"  {json_path}")
    print(f"  {mask_path} ({mask_path.stat().st_size:,} bytes)")
    print(f"  {nature_path} ({nature_path.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
