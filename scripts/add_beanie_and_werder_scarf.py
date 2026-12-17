"""
Add a ribbed knit beanie and an authentic SV Werder Bremen fan scarf (Fanschal)
to `assets/models/character/visitor.blend`, re-export `visitor.glb`, and render
multi-angle verification frames.

Run via Blender CLI:
    blender --background assets/models/character/visitor.blend \
        --python scripts/add_beanie_and_werder_scarf.py
"""

import math
import os
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CHAR_DIR = os.path.join(REPO_ROOT, "assets", "models", "character")
BLEND_PATH = os.path.join(CHAR_DIR, "visitor.blend")
GLB_PATH = os.path.join(CHAR_DIR, "visitor.glb")
RENDER_DIR = os.environ.get("BEANIE_VERIFY_DIR", "/tmp/visitor_beanie_verify")
os.makedirs(RENDER_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# 1. Cleanup previous runs (idempotent)
# ---------------------------------------------------------------------------
for name in ("Visitor_Beanie", "Visitor_WerderScarf", "VerifyCam"):
    obj = bpy.data.objects.get(name)
    if obj:
        bpy.data.objects.remove(obj, do_unlink=True)

for mat_name in ("Visitor_Beanie_Mat", "Visitor_WerderScarf_Mat"):
    mat = bpy.data.materials.get(mat_name)
    if mat:
        bpy.data.materials.remove(mat, do_unlink=True)

for img_name in (
    "beanie_knit_albedo",
    "beanie_knit_normal",
    "werder_scarf_albedo",
    "werder_scarf_normal",
):
    img = bpy.data.images.get(img_name)
    if img:
        bpy.data.images.remove(img, do_unlink=True)


arm = bpy.data.objects["Visitor_Rig"]
hair_obj = bpy.data.objects.get("Visitor_Body.short02")
jacket_obj = bpy.data.objects["Visitor_Body.male_casualsuit05"]
body_obj = bpy.data.objects["Visitor_Body"]


# ---------------------------------------------------------------------------
# 2. Helper: pack numpy RGBA float array into a Blender Image (saved in blend)
# ---------------------------------------------------------------------------
def make_packed_image(name, rgba_arr, is_non_color=False):
    h, w, _ = rgba_arr.shape
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=True, float_buffer=False)
    # Blender stores pixels bottom-to-top; flip vertically so row 0 is top of texture
    flipped = np.flipud(rgba_arr).astype(np.float32)
    img.pixels.foreach_set(flipped.ravel())
    img.update()
    # Save to temp PNG then reload & pack so Blender 5.3 headless EEVEE + glTF always embed actual pixels!
    tmp_png = os.path.join(RENDER_DIR, f"{name}.png")
    img.filepath_raw = tmp_png
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    loaded = bpy.data.images.load(tmp_png, check_existing=False)
    loaded.name = name
    loaded.colorspace_settings.name = "Non-Color" if is_non_color else "sRGB"
    loaded.pack()
    return loaded


def height_to_normal(height_2d, strength=3.2):
    """Convert normalized [0..1] 2D heightmap into tangent-space OpenGL normal RGBA."""
    gx = np.roll(height_2d, -1, axis=1) - np.roll(height_2d, 1, axis=1)
    gy = np.roll(height_2d, -1, axis=0) - np.roll(height_2d, 1, axis=0)
    nx = -gx * strength
    ny = gy * strength
    nz = np.ones_like(height_2d)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    rgba = np.zeros((*height_2d.shape, 4), dtype=np.float32)
    rgba[..., 0] = nx * inv_len * 0.5 + 0.5
    rgba[..., 1] = ny * inv_len * 0.5 + 0.5
    rgba[..., 2] = nz * inv_len * 0.5 + 0.5
    rgba[..., 3] = 1.0
    return rgba


# ---------------------------------------------------------------------------
# 3. Procedural Pixel Bitmap Font (for crisp woven "WERDER BREMEN" lettering!)
# ---------------------------------------------------------------------------
FONT_5X7 = {
    "W": ["10001", "10001", "10001", "10101", "10101", "01010", "01010"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def stamp_text(canvas, text, cx, cy, scale_x, scale_y, color_rgb, rot_deg=0):
    """Stamp blocky knitted lettering centered at (cx, cy), optionally rotated by 0, 90, -90, or 180 deg."""
    h, w, _ = canvas.shape
    char_w, char_h, gap = 5, 7, 1
    gw = len(text) * (char_w + gap) - gap
    gh = char_h
    mask = np.zeros((gh, gw), dtype=bool)
    for ci, ch in enumerate(text):
        glyph = FONT_5X7.get(ch, FONT_5X7[" "])
        for gy in range(char_h):
            for gx in range(char_w):
                if glyph[gy][gx] == "1":
                    mask[gy, ci * (char_w + gap) + gx] = True
    if rot_deg == 90:
        mask = np.rot90(mask, k=1)  # 90 deg CCW
    elif rot_deg == -90 or rot_deg == 270:
        mask = np.rot90(mask, k=3)  # 90 deg CW
    elif rot_deg == 180:
        mask = np.rot90(mask, k=2)
    mh, mw = mask.shape
    sx = scale_x if rot_deg in (0, 180) else scale_y
    sy = scale_y if rot_deg in (0, 180) else scale_x
    start_x = int(cx - (mw * sx) / 2)
    start_y = int(cy - (mh * sy) / 2)
    for gy in range(mh):
        for gx in range(mw):
            if mask[gy, gx]:
                x0 = max(0, start_x + int(gx * sx))
                x1 = min(w, start_x + int((gx + 1) * sx))
                y0 = max(0, start_y + int(gy * sy))
                y1 = min(h, start_y + int((gy + 1) * sy))
                canvas[y0:y1, x0:x1, :3] = color_rgb


def stamp_werder_diamond(canvas, cx, cy, rx, ry, green_rgb, white_rgb, rot_deg=0):
    """Draw iconic green-and-white Werder Bremen diamond (Raute) with upright white W inside."""
    h, w, _ = canvas.shape
    yy, xx = np.ogrid[:h, :w]
    d = np.abs(xx - cx) / max(1.0, rx) + np.abs(yy - cy) / max(1.0, ry)
    canvas[(d <= 1.04) & (d >= 0.84), :3] = white_rgb
    canvas[d < 0.84, :3] = green_rgb
    if rot_deg in (90, -90, 270):
        # W height runs along X (rx), width runs along Y (ry)
        stamp_text(canvas, "W", cx, cy, scale_x=ry * 0.145, scale_y=rx * 0.125, color_rgb=white_rgb, rot_deg=rot_deg)
    else:
        stamp_text(canvas, "W", cx, cy, scale_x=rx * 0.155, scale_y=ry * 0.125, color_rgb=white_rgb, rot_deg=rot_deg)


# ---------------------------------------------------------------------------
# 4. Generate Knit Beanie & Werder Bremen Scarf PBR Textures
# ---------------------------------------------------------------------------
def build_beanie_material():
    w, h = 512, 512
    u = np.linspace(0.0, 1.0, w, endpoint=False)[None, :]
    v = np.linspace(0.0, 1.0, h, endpoint=False)[:, None]

    # Ribbed vertical knit columns (36 crisp ribs around circumference) + V-stitch knit loops
    rib_phase = u * 36.0 * 2.0 * math.pi
    rib_h = 0.5 + 0.5 * np.cos(rib_phase)
    stitch_v = 0.5 + 0.5 * np.sin((v * 112.0 + np.abs((u * 36.0) % 1.0 - 0.5) * 1.6) * 2.0 * math.pi)
    rng = np.random.default_rng(42)
    fiber_noise = rng.normal(0.0, 0.035, (h, w)).astype(np.float32)

    height = np.clip(rib_h * 0.62 + stitch_v * 0.28 + 0.10 + fiber_noise, 0.0, 1.0).astype(np.float32)

    # Rich dark charcoal-forest Bremen knit (subtle wool shading; normal map & geometry carry the ribbing!)
    base_dark = np.array([0.078, 0.102, 0.090], dtype=np.float32)
    base_mid = np.array([0.125, 0.156, 0.140], dtype=np.float32)
    albedo = np.ones((h, w, 4), dtype=np.float32)
    shade = (0.58 + 0.42 * height)[..., None]
    albedo[..., :3] = np.clip(base_dark + (base_mid - base_dark) * shade + fiber_noise[..., None] * 0.06, 0.03, 0.95)

    # Subtle woven Werder emerald-green & off-white cuff accent stripe + woven diamond tag near front-left cuff
    # Note: image row 0 is top (v_uv=1.0), image row h-1 is bottom (v_uv=0.0)!
    # So cuff (v_uv in 0.0..0.34) sits at image v in 0.66..1.00!
    v_cuff = 1.0 - v
    stripe_g = (v_cuff >= 0.06) & (v_cuff <= 0.11)
    stripe_w = (v_cuff >= 0.11) & (v_cuff <= 0.135)
    albedo[np.broadcast_to(stripe_g, (h, w)), :3] = np.array([0.11, 0.56, 0.32], dtype=np.float32) * (0.72 + 0.34 * height[np.broadcast_to(stripe_g, (h, w)), None])
    albedo[np.broadcast_to(stripe_w, (h, w)), :3] = np.array([0.90, 0.90, 0.86], dtype=np.float32) * (0.78 + 0.24 * height[np.broadcast_to(stripe_w, (h, w)), None])

    # Small woven Werder green-white cuff label patch at front-left (u around 0.62..0.70, v_cuff around 0.16..0.28)
    tag_mask = (u >= 0.61) & (u <= 0.69) & (v_cuff >= 0.15) & (v_cuff <= 0.28)
    albedo[tag_mask, :3] = np.array([0.11, 0.55, 0.31], dtype=np.float32)
    stamp_werder_diamond(
        albedo,
        cx=int(0.65 * w),
        cy=int((1.0 - 0.215) * h),
        rx=14.0,
        ry=22.0,
        green_rgb=np.array([0.11, 0.56, 0.32], dtype=np.float32),
        white_rgb=np.array([0.94, 0.94, 0.91], dtype=np.float32),
    )

    img_col = make_packed_image("beanie_knit_albedo", albedo, is_non_color=False)
    img_nrm = make_packed_image("beanie_knit_normal", height_to_normal(height, strength=3.6), is_non_color=True)

    mat = bpy.data.materials.new("Visitor_Beanie_Mat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.89
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.22
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = 0.35

    tex_c = nt.nodes.new("ShaderNodeTexImage")
    tex_c.image = img_col
    tex_n = nt.nodes.new("ShaderNodeTexImage")
    tex_n.image = img_nrm
    nrm = nt.nodes.new("ShaderNodeNormalMap")
    nrm.inputs["Strength"].default_value = 0.85

    nt.links.new(tex_c.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex_n.outputs["Color"], nrm.inputs["Color"])
    nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def build_werder_scarf_material():
    """
    UV layout for scarf ribbon:
      u in [0..1] = along scarf length (0 = front hanging end -> 0.5 = collar wrap -> 1 = back hanging end)
      v in [0..1] = across scarf width (0.0..1.0 wraps cleanly across top/bottom/edges)
    Note: image row 0 corresponds to v=1.0 after flipud, so we keep vertical symmetry along v!
    """
    w, h = 1024, 512
    u = np.linspace(0.0, 1.0, w, endpoint=False)[None, :]
    v = np.linspace(0.0, 1.0, h, endpoint=False)[:, None]

    # Authentic SV Werder Bremen sRGB stadium green (#1D9053) & crisp wool off-white (#F3F2EC)
    werder_green = np.array([0.114, 0.565, 0.325], dtype=np.float32)
    werder_dark = np.array([0.075, 0.420, 0.230], dtype=np.float32)
    wool_white = np.array([0.945, 0.940, 0.910], dtype=np.float32)

    albedo = np.ones((h, w, 4), dtype=np.float32)
    albedo[..., :3] = werder_green

    # Classic SV Werder Bremen stadium Fanschal bold block stripes along length (u)
    # 1. White border bars near both ends (before fringe) + bold alternating stadium bars
    white_bands = [
        (0.00, 0.045),
        (0.11, 0.145),
        (0.24, 0.285),
        (0.36, 0.42),
        (0.47, 0.53),
        (0.58, 0.64),
        (0.715, 0.76),
        (0.855, 0.89),
        (0.955, 1.00),
    ]
    for u0, u1 in white_bands:
        mask = (u >= u0) & (u <= u1)
        albedo[:, mask[0], :3] = wool_white

    # Crisp thin white longitudinal edge trims along scarf edges (classic Fanschal piping!)
    edge_trim = (v <= 0.08) | (v >= 0.92) | ((v >= 0.45) & (v <= 0.55))
    # Keep solid green edge hems and crisp thin white pin-stripes just inside
    pin_trim = ((v >= 0.07) & (v <= 0.115)) | ((v >= 0.885) & (v <= 0.93))
    albedo[pin_trim[:, 0], :, :3] = wool_white
    # Green outer selvage
    selvage = (v < 0.07) | (v > 0.93)
    albedo[selvage[:, 0], :, :3] = werder_dark

    # Stamp crisp Werder Bremen diamond ("Raute") emblems UPRIGHT on BOTH hanging ends!
    stamp_werder_diamond(
        albedo,
        cx=int(0.078 * w),
        cy=int(0.50 * h),
        rx=26.0,
        ry=112.0,
        green_rgb=werder_green,
        white_rgb=wool_white,
        rot_deg=-90,
    )
    stamp_werder_diamond(
        albedo,
        cx=int(0.922 * w),
        cy=int(0.50 * h),
        rx=26.0,
        ry=112.0,
        green_rgb=werder_green,
        white_rgb=wool_white,
        rot_deg=90,
    )

    # Stamp crisp woven "WERDER" & "BREMEN" lettering upright on collar & hanging panels!
    stamp_text(albedo, "WERDER", cx=int(0.193 * w), cy=int(0.50 * h), scale_x=2.2, scale_y=17.0, color_rgb=wool_white, rot_deg=0)
    stamp_text(albedo, "BREMEN", cx=int(0.808 * w), cy=int(0.50 * h), scale_x=2.2, scale_y=17.0, color_rgb=wool_white, rot_deg=0)
    stamp_text(albedo, "WERDER", cx=int(0.322 * w), cy=int(0.50 * h), scale_x=1.8, scale_y=15.0, color_rgb=wool_white, rot_deg=0)
    stamp_text(albedo, "BREMEN", cx=int(0.678 * w), cy=int(0.50 * h), scale_x=1.8, scale_y=15.0, color_rgb=wool_white, rot_deg=0)

    # Fine stadium wool knit weave texture + micro fiber grain
    knit_u = 0.5 + 0.5 * np.sin(u * 260.0 * 2.0 * math.pi)
    knit_v = 0.5 + 0.5 * np.sin((v * 72.0 + (u * 260.0 % 1.0) * 0.5) * 2.0 * math.pi)
    rng = np.random.default_rng(1899)  # SV Werder Bremen founded 1899!
    fuzz = rng.normal(0.0, 0.045, (h, w)).astype(np.float32)
    height = np.clip(0.52 * knit_u + 0.38 * knit_v + 0.10 + fuzz, 0.0, 1.0).astype(np.float32)

    knit_shade = (0.82 + 0.24 * height + fuzz * 0.25)[..., None]
    albedo[..., :3] = np.clip(albedo[..., :3] * knit_shade, 0.01, 0.96)

    img_col = make_packed_image("werder_scarf_albedo", albedo, is_non_color=False)
    img_nrm = make_packed_image("werder_scarf_normal", height_to_normal(height, strength=2.6), is_non_color=True)

    mat = bpy.data.materials.new("Visitor_WerderScarf_Mat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.90
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.18
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = 0.42

    tex_c = nt.nodes.new("ShaderNodeTexImage")
    tex_c.image = img_col
    tex_n = nt.nodes.new("ShaderNodeTexImage")
    tex_n.image = img_nrm
    nrm = nt.nodes.new("ShaderNodeNormalMap")
    nrm.inputs["Strength"].default_value = 0.72

    nt.links.new(tex_c.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex_n.outputs["Color"], nrm.inputs["Color"])
    nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


# ---------------------------------------------------------------------------
# 5. Tuck crown hair cleanly under the beanie (preserve sideburns & nape hair!)
# ---------------------------------------------------------------------------
if hair_obj and hair_obj.type == "MESH":
    head_center = Vector((-0.002, -0.056, 1.675))
    # Only tuck vertices once (store original coordinates in custom prop if first run)
    if "orig_hair_verts" not in hair_obj:
        hair_obj["orig_hair_verts"] = [c for v in hair_obj.data.vertices for c in (v.co.x, v.co.y, v.co.z)]
    else:
        raw = hair_obj["orig_hair_verts"]
        for i, v in enumerate(hair_obj.data.vertices):
            v.co = Vector((raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]))

    for v in hair_obj.data.vertices:
        p = v.co
        # Tilt brim height matching beanie brim plane: Z_brim(y) = 1.662 - 0.14 * (y + 0.06)
        z_brim = 1.668 - 0.16 * (p.y + 0.06)
        if p.z > z_brim - 0.010:
            t = min(1.0, (p.z - (z_brim - 0.010)) / 0.045)
            t = t * t * (3.0 - 2.0 * t)
            # Compress crown hair smoothly inward toward cranium core so zero hair pokes through knit
            d = p - head_center
            scale = 1.0 - 0.24 * t
            v.co = head_center + Vector((d.x * scale, d.y * scale, d.z * (1.0 - 0.18 * t)))
    hair_obj.data.update()


# ---------------------------------------------------------------------------
# 6. Sculpt Ribbed Fisherman Knit Beanie (`Visitor_Beanie`)
# ---------------------------------------------------------------------------
def build_beanie_mesh(mat):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    # 144 segments around circumference = 4 vertices per rib for 36 razor-smooth knit ribs (zero aliasing!)
    n_seg = 144
    # Profile rings from inner hem tuck -> snug turned-up ribbed cuff -> soft rounded crown dome
    profile = [
        (-0.006, 0.960, 0.000, 0.00, 0.0002),  # tucked inner hem
        (0.000,  1.015, 0.005, 0.04, 0.0009),  # bottom cuff roll
        (0.014,  1.028, 0.007, 0.12, 0.0012),  # lower cuff
        (0.032,  1.026, 0.007, 0.22, 0.0012),  # mid cuff
        (0.048,  1.016, 0.005, 0.30, 0.0010),  # upper cuff roll
        (0.055,  0.986, 0.001, 0.35, 0.0006),  # cuff-to-crown crease
        (0.068,  0.980, 0.000, 0.44, 0.0008),  # lower crown
        (0.088,  0.946, 0.000, 0.56, 0.0008),  # mid crown
        (0.108,  0.862, 0.000, 0.68, 0.0007),  # upper crown
        (0.126,  0.715, 0.000, 0.79, 0.0005),  # rounded dome shoulder
        (0.139,  0.505, 0.000, 0.88, 0.0003),  # rounded upper dome
        (0.147,  0.260, 0.000, 0.95, 0.0001),  # soft flat-rounded crown
        (0.150,  0.060, 0.000, 0.99, 0.0000),  # stitched crown center (no pointy peak!)
    ]

    # Natural slight backward beanie tilt (~14 deg: sits snugly above eyebrows & hugs occiput!)
    cx, cy, cz = -0.002, -0.058, 1.662
    rx_base = 0.089   # tailored snug watch-cap fit around cranium
    ry_base = 0.109
    tilt_rad = math.radians(-14.0)
    cos_t = math.cos(tilt_rad)
    sin_t = math.sin(tilt_rad)

    rings = []
    for h_local, r_scale, bulge, v_uv, rib_amp in profile:
        ring = []
        # Subtle relaxed knit slouch toward back (+Y)
        slouch_y = max(0.0, (h_local - 0.058) / 0.092) ** 1.8 * 0.016
        for i in range(n_seg):
            u = i / n_seg
            ang = u * 2.0 * math.pi
            rib = math.cos(u * 36.0 * 2.0 * math.pi) * rib_amp
            lx = math.cos(ang) * (rx_base * r_scale + bulge + rib)
            ly = math.sin(ang) * (ry_base * r_scale + bulge + rib) + slouch_y
            lz = h_local
            ear_relief = math.exp(-((abs(math.sin(ang))) / 0.45) ** 2) * 0.006 * max(0.0, 1.0 - h_local / 0.05)
            lz += ear_relief
            wy = cy + ly * cos_t - lz * sin_t
            wz = cz + ly * sin_t + lz * cos_t
            wx = cx + lx
            ring.append(bm.verts.new((wx, wy, wz)))
        rings.append((ring, v_uv))

    apex_l = Vector((0.0, 0.017, 0.151))
    apex_w = Vector((cx, cy + apex_l.y * cos_t - apex_l.z * sin_t, cz + apex_l.y * sin_t + apex_l.z * cos_t))
    v_apex = bm.verts.new(apex_w)

    bm.verts.ensure_lookup_table()
    for r_idx in range(len(rings) - 1):
        ring0, v0 = rings[r_idx]
        ring1, v1 = rings[r_idx + 1]
        for i in range(n_seg):
            j = (i + 1) % n_seg
            u0 = i / n_seg
            u1 = (i + 1) / n_seg
            f = bm.faces.new((ring0[i], ring0[j], ring1[j], ring1[i]))
            f.smooth = True
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u1, v0)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u0, v1)

    top_ring, v_top = rings[-1]
    for i in range(n_seg):
        j = (i + 1) % n_seg
        u0 = i / n_seg
        u1 = (i + 1) / n_seg
        f = bm.faces.new((top_ring[i], top_ring[j], v_apex))
        f.smooth = True
        f.loops[0][uv_layer].uv = (u0, v_top)
        f.loops[1][uv_layer].uv = (u1, v_top)
        f.loops[2][uv_layer].uv = (0.5 * (u0 + u1), 1.0)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new("Visitor_Beanie_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Visitor_Beanie", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.parent = arm
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm

    vg = obj.vertex_groups.new(name="head")
    vg.add([v.index for v in mesh.vertices], 1.0, "REPLACE")
    return obj


# ---------------------------------------------------------------------------
# 7. Sculpt Plush SV Werder Bremen Fan Scarf (`Visitor_WerderScarf`)
# ---------------------------------------------------------------------------
def eval_catmull_rom(pts, n_samples):
    """Evaluate smooth Catmull-Rom spline through list of Vector control points."""
    p = [pts[0]] + list(pts) + [pts[-1]]
    out = []
    segs = len(pts) - 1
    for i in range(n_samples):
        s = (i / (n_samples - 1)) * segs
        idx = min(segs - 1, int(s))
        t = s - idx
        p0, p1, p2, p3 = p[idx], p[idx + 1], p[idx + 2], p[idx + 3]
        t2 = t * t
        t3 = t2 * t
        pos = 0.5 * (
            (2.0 * p1)
            + (-p0 + p2) * t
            + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
            + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
        )
        out.append(pos)
    return out


def build_werder_scarf_mesh(mat):
    """
    Construct one continuous plush stadium scarf:
      u = 0.00..0.28 : Front-right hanging chest tail (hanging down right chest, slight wind curve)
      u = 0.28..0.72 : Cozy double-draped wrap snugly around the neck & collar (clears chin & collar!)
      u = 0.72..1.00 : Over-the-left-shoulder back drape (clearly visible from 3rd-person camera behind!)
    Plus thick twisted wool fringe tassels at both ends (u=0 and u=1)!
    """
    # Snug, anatomically fitted cozy scarf wrap:
    # - Front chest tail hugs jacket chest closely (~1.0 cm proud, zero floating!)
    # - Collar wraps VERTICALLY around neck cylinder (rx~0.088, ry~0.095 centered at (0, -0.040), Z~1.515..1.555)
    # - Back shoulder tail drapes closely over left trap and hugs upper back (~1.0 cm proud, clearly visible in 3rd-person!)
    ctrl_pts = [
        # --- Front-right hanging chest tail (u=0 -> 0.25, emerges cleanly from UNDER front collar wrap!) ---
        Vector((-0.056, -0.196, 1.150)),  # jacket chest here is Y=-0.186
        Vector((-0.052, -0.194, 1.235)),
        Vector((-0.044, -0.185, 1.315)),
        Vector((-0.034, -0.168, 1.388)),
        Vector((-0.020, -0.142, 1.448)),
        Vector((+0.002, -0.114, 1.494)),  # tucks cleanly BEHIND outer front wrap (Y=-0.140)!

        # --- Snug vertical neck collar loop (sits comfortably below chin, cozy right over jacket collar!) ---
        Vector((+0.068, -0.094, 1.514)),  # front-left neck
        Vector((+0.090, -0.028, 1.522)),  # left side of neck
        Vector((+0.070, +0.048, 1.528)),  # back-left nape
        Vector((+0.000, +0.078, 1.530)),  # center back nape
        Vector((-0.072, +0.046, 1.526)),  # back-right nape
        Vector((-0.092, -0.032, 1.520)),  # right side of neck
        Vector((-0.068, -0.112, 1.508)),  # front-right outer wrap
        Vector((+0.004, -0.140, 1.500)),  # cozy outer front neck fold (~1.5 cm below chin, hides inner tuck!)
        Vector((+0.078, -0.104, 1.506)),  # wraps smoothly around front-left neck
        Vector((+0.104, -0.020, 1.516)),  # glides snugly over left trapezius/shoulder
        Vector((+0.096, +0.064, 1.496)),  # curves smoothly onto upper back-left shoulder

        # --- Back hanging tail (u=0.75 -> 1.00, drapes flush over left shoulder blade!) ---
        Vector((+0.082, +0.112, 1.436)),
        Vector((+0.074, +0.128, 1.358)),
        Vector((+0.070, +0.132, 1.274)),
        Vector((+0.072, +0.134, 1.190)),
    ]

    n_u = 180
    n_v = 20
    samples = eval_catmull_rom(ctrl_pts, n_u)

    cum_len = [0.0]
    for i in range(1, n_u):
        cum_len.append(cum_len[-1] + (samples[i] - samples[i - 1]).length)
    total_len = cum_len[-1]
    u_vals = [l / total_len for l in cum_len]

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    neck_center_xy = Vector((0.0, -0.032, 0.0))
    rings = []

    for i in range(n_u):
        p = samples[i]
        u = u_vals[i]
        if i == 0:
            t_vec = (samples[1] - samples[0]).normalized()
        elif i == n_u - 1:
            t_vec = (samples[-1] - samples[-2]).normalized()
        else:
            t_vec = (samples[i + 1] - samples[i - 1]).normalized()

        # CRITICAL FIX:
        # On the hanging tails (front & back), the scarf ribbon lies flat against chest/back ->
        #   n_vec = outward (-Y front / +Y back), b_vec = horizontal width (~+-X).
        # Around the neck collar, the scarf wraps VERTICALLY around the neck cylinder ->
        #   n_vec = STRICTLY HORIZONTAL radially outward from neck center (Z=0!),
        #   b_vec = VERTICAL (+Z up-down along the neck, NOT horizontal like a frisbee!!).
        radial_horiz = Vector((p.x - neck_center_xy.x, p.y - neck_center_xy.y, 0.0))
        if radial_horiz.length < 1e-4:
            radial_horiz = Vector((0.0, -1.0, 0.0))
        else:
            radial_horiz.normalize()

        w_front = 1.0 - min(1.0, max(0.0, (u - 0.19) / 0.09))
        w_back = min(1.0, max(0.0, (u - 0.72) / 0.10))
        w_collar = max(0.0, 1.0 - w_front - w_back)

        # Blend outward normal smoothly: front chest (-Y), collar radial (horizontal!), back (+Y)
        out_hint = (
            Vector((-0.06, -0.99, 0.05)).normalized() * w_front
            + radial_horiz * w_collar
            + Vector((0.05, +0.99, 0.08)).normalized() * w_back
        )
        n_vec = out_hint - t_vec * out_hint.dot(t_vec)
        if n_vec.length < 1e-4:
            n_vec = radial_horiz
        n_vec.normalize()
        # Use n_vec x t_vec so +b_vec points UP (+Z) around the collar -> text reads right-side up!
        b_vec = n_vec.cross(t_vec).normalized()
        n_vec = t_vec.cross(b_vec).normalized()

        # Plush, cozy scarf cross-section:
        # Collar is ~8.2 cm tall vertically and ~2.2 cm thick; tails are ~11.0 cm wide and ~1.4 cm thick!
        half_w = 0.054 * (1.0 - 0.24 * w_collar) + 0.0025 * math.sin(u * 28.0)
        half_th = 0.0072 + 0.0052 * w_collar

        ring = []
        for j in range(n_v):
            ang = (j / n_v) * 2.0 * math.pi
            ca = math.cos(ang)
            sa = math.sin(ang)
            sb = math.copysign(abs(ca) ** 0.75, ca) * half_w
            sn = math.copysign(abs(sa) ** 0.75, sa) * half_th
            # Soft knit gather creases around the collar & gentle drape fold on tails
            ripple = 0.0024 * math.sin(u * 48.0 + ca * 2.8) * (0.45 + 0.55 * w_collar)
            vpos = p + b_vec * sb + n_vec * (sn + ripple)
            ring.append(bm.verts.new(vpos))
        rings.append((ring, u, p, b_vec, n_vec, t_vec, half_w, half_th))

    bm.verts.ensure_lookup_table()

    # Build quad strip faces along scarf
    for i in range(n_u - 1):
        r0, u0 = rings[i][0], rings[i][1]
        r1, u1 = rings[i + 1][0], rings[i + 1][1]
        for j in range(n_v):
            jn = (j + 1) % n_v
            # Map front & back sides cleanly across v in [0..1] (symmetric across ribbon face!)
            # j=0..n_v/2 is one broad face, n_v/2..n_v is the opposite broad face
            v0 = abs(((j / n_v) * 2.0) - 1.0)
            v1 = abs((((j + 1) / n_v) * 2.0) - 1.0)
            f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            f.smooth = True
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u0, v1)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u1, v0)

    # Cap both ends smoothly
    for end_idx, flip in ((0, True), (n_u - 1, False)):
        ring = rings[end_idx][0]
        u_end = rings[end_idx][1]
        c_pos = rings[end_idx][2]
        vc = bm.verts.new(c_pos)
        for j in range(n_v):
            jn = (j + 1) % n_v
            verts = (ring[jn], ring[j], vc) if flip else (ring[j], ring[jn], vc)
            f = bm.faces.new(verts)
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (u_end, 0.5)

    # Add alternating green & white knitted yarn FRINGE TASSELS at both hanging ends!
    n_tassels = 12
    for end_idx, end_u in ((0, 0.01), (n_u - 1, 0.99)):
        _, _, p_end, b_vec, n_vec, t_vec, half_w, _ = rings[end_idx]
        # Hang straight down (-Z) with a tiny outward flare away from jacket
        down_dir = Vector((0.0, -0.08 if end_idx == 0 else +0.10, -1.0)).normalized()
        for k in range(n_tassels):
            frac = (k / (n_tassels - 1)) * 2.0 - 1.0  # -1..+1 across scarf width
            base = p_end + b_vec * (frac * half_w * 0.90)
            tassel_len = 0.064 + 0.008 * math.sin(k * 2.3 + end_idx)
            sway = b_vec * (0.005 * math.sin(k * 1.7)) + n_vec * (0.004 * math.cos(k * 2.1))
            # Alternate UV between white stripe (u=0.02) and green stripe (u=0.08) for authentic green-white fringes!
            u_col = 0.02 if (k % 2 == 0) else 0.075
            v_col = 0.25 if (k % 2 == 0) else 0.20

            # 4-segment soft curved yarn cylinder per tassel
            r_yarn = 0.0029
            segs_t = 4
            sides_t = 5
            t_rings = []
            for s in range(segs_t + 1):
                st = s / segs_t
                pos = base + down_dir * (st * tassel_len) + sway * (st * st)
                rad = r_yarn * (1.0 - 0.28 * st)
                tr = []
                for sd in range(sides_t):
                    a = (sd / sides_t) * 2.0 * math.pi
                    tr.append(bm.verts.new(pos + b_vec * (math.cos(a) * rad) + n_vec * (math.sin(a) * rad)))
                t_rings.append(tr)
            for s in range(segs_t):
                for sd in range(sides_t):
                    sdn = (sd + 1) % sides_t
                    f = bm.faces.new((t_rings[s][sd], t_rings[s][sdn], t_rings[s + 1][sdn], t_rings[s + 1][sd]))
                    f.smooth = True
                    for lp in f.loops:
                        lp[uv_layer].uv = (u_col, v_col)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new("Visitor_WerderScarf_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("Visitor_WerderScarf", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.parent = arm
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm

    # Smooth anatomical vertex-group skinning (prevents clipping in Idle/Walk/Run/CheckWatch/LookAround/Flashlight!)
    vg_neck = obj.vertex_groups.new(name="neck_01")
    vg_s3 = obj.vertex_groups.new(name="spine_03")
    vg_s2 = obj.vertex_groups.new(name="spine_02")
    vg_cl = obj.vertex_groups.new(name="clavicle_l")
    vg_cr = obj.vertex_groups.new(name="clavicle_r")

    for v in mesh.vertices:
        x, y, z = v.co.x, v.co.y, v.co.z
        # Collar high around neck -> blends neck_01 + spine_03
        # Mid chest/upper back -> spine_03
        # Lower hanging tails -> blends spine_03 + spine_02
        w_neck = max(0.0, min(1.0, (z - 1.485) / 0.065)) * 0.48
        w_s2 = max(0.0, min(1.0, (1.36 - z) / 0.24)) * 0.52
        # Subtle clavicle pull only on outer shoulder crest (|x| > 0.085, z > 1.46)
        w_cl = max(0.0, min(1.0, (x - 0.085) / 0.05)) * max(0.0, min(1.0, (z - 1.45) / 0.07)) * 0.22
        w_cr = max(0.0, min(1.0, (-x - 0.085) / 0.05)) * max(0.0, min(1.0, (z - 1.45) / 0.07)) * 0.22
        w_s3 = max(0.15, 1.0 - w_neck - w_s2 - w_cl - w_cr)
        tot = w_neck + w_s3 + w_s2 + w_cl + w_cr
        if w_neck > 1e-4:
            vg_neck.add([v.index], w_neck / tot, "REPLACE")
        vg_s3.add([v.index], w_s3 / tot, "REPLACE")
        if w_s2 > 1e-4:
            vg_s2.add([v.index], w_s2 / tot, "REPLACE")
        if w_cl > 1e-4:
            vg_cl.add([v.index], w_cl / tot, "REPLACE")
        if w_cr > 1e-4:
            vg_cr.add([v.index], w_cr / tot, "REPLACE")

    return obj


# ---------------------------------------------------------------------------
# 8. Build assets, save visitor.blend, export visitor.glb
# ---------------------------------------------------------------------------
beanie_mat = build_beanie_material()
scarf_mat = build_werder_scarf_material()
beanie_obj = build_beanie_mesh(beanie_mat)
scarf_obj = build_werder_scarf_mesh(scarf_mat)

print(f"Created Visitor_Beanie ({len(beanie_obj.data.vertices)} verts) & Visitor_WerderScarf ({len(scarf_obj.data.vertices)} verts)")

# Set frame 0 of Idle cleanly before saving & exporting
bpy.context.scene.frame_set(0)
if arm.animation_data:
    idle_act = bpy.data.actions.get("Idle")
    if idle_act:
        arm.animation_data.action = idle_act

bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
print(f"Saved updated blend: {BLEND_PATH}")

# Export GLB with all animations (NLA tracks) and WebP textures
bpy.ops.object.select_all(action="DESELECT")
arm.select_set(True)
for o in bpy.data.objects:
    if o.parent == arm and o.type == "MESH":
        o.select_set(True)
bpy.context.view_layer.objects.active = arm

bpy.ops.export_scene.gltf(
    filepath=GLB_PATH,
    export_format="GLB",
    use_selection=True,
    export_apply=False,
    export_texcoords=True,
    export_normals=True,
    export_tangents=False,
    export_materials="EXPORT",
    export_image_format="WEBP",
    export_image_quality=85,
    export_skins=True,
    export_all_influences=False,
    export_animations=True,
    export_animation_mode="NLA_TRACKS",
    export_nla_strips=True,
    export_nla_strips_merged_animation_name="Animation",
    export_optimize_animation_size=True,
    export_lights=False,
    export_cameras=False,
)
print(f"Exported updated GLB: {GLB_PATH} ({os.path.getsize(GLB_PATH) / 1e6:.2f} MB)")


# ---------------------------------------------------------------------------
# 9. Render 4-angle EEVEE verification shots (front, back-3/4, left, closeup)
# ---------------------------------------------------------------------------
scene = bpy.context.scene
scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = 640
scene.render.resolution_y = 640
scene.render.image_settings.file_format = "PNG"
scene.world = scene.world or bpy.data.worlds.new("VerifyWorld")
scene.world.use_nodes = True
bg = scene.world.node_tree.nodes.get("Background")
if bg:
    bg.inputs[0].default_value = (0.28, 0.34, 0.38, 1.0)
    bg.inputs[1].default_value = 0.8

cam_data = bpy.data.cameras.new("VerifyCam")
cam_data.lens = 58
cam_obj = bpy.data.objects.new("VerifyCam", cam_data)
scene.collection.objects.link(cam_obj)
scene.camera = cam_obj

views = [
    ("front_upper",  Vector((0.18, -1.25, 1.50)), Vector((0.0, -0.04, 1.46))),
    ("back_third",   Vector((-0.38, +1.35, 1.56)), Vector((0.0, +0.02, 1.44))),
    ("side_left",    Vector((+1.15, -0.35, 1.54)), Vector((0.0, -0.02, 1.48))),
    ("closeup_head", Vector((-0.26, -0.78, 1.62)), Vector((0.0, -0.05, 1.56))),
]

for vname, loc, tgt in views:
    cam_obj.location = loc
    direction = tgt - loc
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(RENDER_DIR, f"{vname}.png")
    bpy.ops.render.render(write_still=True)

# Remove temporary VerifyCam from memory (blend already saved before camera creation!)
print("Rendered verification views to:", RENDER_DIR)
