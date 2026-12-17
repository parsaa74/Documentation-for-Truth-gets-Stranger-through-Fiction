"""
Reproducibly build & optimize high-detail, textured, Draco + WebP (<=512px) GLB
hero props for the 2026 Bremen Galopprennbahn scene:

  1. assets/models/bremen2026/bus_bsag.glb        — Articulated Mercedes-Benz eCitaro G (BSAG Line 25)
  2. assets/models/bremen2026/dhl_packstation.glb — German DHL Packstation 142 (solar parcel locker)
  3. assets/models/oval-horse.glb                 — Optimized sculptural matte-plaster white horse
                                                    from assets/models/Untitled.glb (12.8 MB -> <1 MB)

Also renders EEVEE 3/4 verification previews into /tmp/bremen_asset_verify/ (camera from
Blender front-right = Three.js +Z/+X) so geometry, livery, signage, and orientation can
be inspected visually.

Run via:
    blender --background --python scripts/build_bremen_hero_props.py
Optional filter:
    ONLY_HERO=bus,dhl,horse blender --background --python scripts/build_bremen_hero_props.py
"""

import json
import math
import os
import struct
import tempfile
import bpy
import bmesh
from mathutils import Vector, Matrix
import numpy as np
from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_BREMEN_DIR = os.path.join(REPO_ROOT, "assets", "models", "bremen2026")
OUT_MODELS_DIR = os.path.join(REPO_ROOT, "assets", "models")
VERIFY_DIR = os.environ.get("ASSET_VERIFY_DIR", "/tmp/bremen_asset_verify")
TEX_TMP_DIR = os.path.join(tempfile.gettempdir(), "bremen_hero_textures")
os.makedirs(OUT_BREMEN_DIR, exist_ok=True)
os.makedirs(VERIFY_DIR, exist_ok=True)
os.makedirs(TEX_TMP_DIR, exist_ok=True)

ONLY_HERO = {k.strip().lower() for k in os.environ.get("ONLY_HERO", "").split(",") if k.strip()}

FONT_BOLD_CANDIDATES = [
    "/usr/share/fonts/noto/NotoSans-ExtraBold.ttf",
    "/usr/share/fonts/noto/NotoSans-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_ITALIC_CANDIDATES = [
    "/usr/share/fonts/noto/NotoSans-ExtraBoldItalic.ttf",
    "/usr/share/fonts/noto/NotoSans-BoldItalic.ttf",
    "/usr/share/fonts/noto/NotoSans-Bold.ttf",
]
FONT_MONO_CANDIDATES = [
    "/usr/share/fonts/noto/NotoSansMono-ExtraBold.ttf",
    "/usr/share/fonts/noto/NotoSansMono-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSansMono-Bold.ttf",
]


def load_font(candidates, size):
    for p in candidates:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def srgb_to_linear(hex_rgb):
    r = ((hex_rgb >> 16) & 255) / 255.0
    g = ((hex_rgb >> 8) & 255) / 255.0
    b = (hex_rgb & 255) / 255.0

    def c(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    return (c(r), c(g), c(b), 1.0)


def sanitize_glb_dangling_textures(glb_path):
    """Strip any glTF texture slots missing both `source` and `EXT_texture_webp.source`."""
    with open(glb_path, "rb") as f:
        data = f.read()
    magic, version, _ = struct.unpack_from("<III", data, 0)
    if magic != 0x46546C67:
        return
    json_len, json_type = struct.unpack_from("<II", data, 12)
    j = json.loads(data[20 : 20 + json_len].decode("utf-8"))
    bin_rest = data[20 + json_len :]

    imgs = j.get("images", [])
    texs = j.get("textures", [])
    bad_idxs = set()
    for i, t in enumerate(texs):
        src = t.get("source")
        wsrc = t.get("extensions", {}).get("EXT_texture_webp", {}).get("source")
        valid_src = (src is not None and 0 <= src < len(imgs)) or (wsrc is not None and 0 <= wsrc < len(imgs))
        if not valid_src:
            bad_idxs.add(i)
    if not bad_idxs:
        return

    def _clean(obj):
        if isinstance(obj, dict):
            for k in list(obj.keys()):
                v = obj[k]
                if isinstance(v, dict) and "index" in v and k.lower().endswith("texture") and v["index"] in bad_idxs:
                    del obj[k]
                else:
                    _clean(v)
        elif isinstance(obj, list):
            for item in obj:
                _clean(item)

    _clean(j.get("materials", []))
    old_to_new = {}
    new_texs = []
    for i, t in enumerate(texs):
        if i not in bad_idxs:
            old_to_new[i] = len(new_texs)
            new_texs.append(t)
    j["textures"] = new_texs

    def _remap(obj):
        if isinstance(obj, dict):
            for k, v in obj.items():
                if isinstance(v, dict) and "index" in v and k.lower().endswith("texture") and v["index"] in old_to_new:
                    v["index"] = old_to_new[v["index"]]
                else:
                    _remap(v)
        elif isinstance(obj, list):
            for item in obj:
                _remap(item)

    _remap(j.get("materials", []))
    new_json = json.dumps(j, separators=(",", ":")).encode("utf-8")
    pad = (4 - (len(new_json) % 4)) % 4
    new_json += b" " * pad
    new_total = 12 + 8 + len(new_json) + len(bin_rest)
    out = struct.pack("<III", magic, version, new_total) + struct.pack("<II", len(new_json), json_type) + new_json + bin_rest
    with open(glb_path, "wb") as f:
        f.write(out)


def pack_pil_image(img, name, colorspace="sRGB"):
    path = os.path.join(TEX_TMP_DIR, f"{name}.png")
    img.save(path, format="PNG")
    bimg = bpy.data.images.load(path, check_existing=False)
    bimg.name = name
    bimg.colorspace_settings.name = colorspace
    bimg.pack()
    return bimg


def make_pbr_mat(
    name,
    color_hex=0xCCCCCC,
    roughness=0.45,
    metallic=0.0,
    base_img=None,
    rough_img=None,
    normal_img=None,
    normal_strength=0.7,
    emissive_hex=None,
    emissive_img=None,
    emissive_strength=0.0,
    alpha=1.0,
    coat_weight=0.0,
    double_sided=False,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bsdf.inputs["Base Color"].default_value = srgb_to_linear(color_hex)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs and coat_weight > 0.0:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        if "Coat Roughness" in bsdf.inputs:
            bsdf.inputs["Coat Roughness"].default_value = 0.08
    if alpha < 0.999:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND" if hasattr(mat, "blend_method") else "HASHED"
    if hasattr(mat, "use_backface_culling"):
        mat.use_backface_culling = not double_sided

    if base_img is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = base_img
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if rough_img is not None:
        rtex = nt.nodes.new("ShaderNodeTexImage")
        rtex.image = rough_img
        nt.links.new(rtex.outputs["Color"], bsdf.inputs["Roughness"])
    if normal_img is not None:
        ntex = nt.nodes.new("ShaderNodeTexImage")
        ntex.image = normal_img
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    if emissive_img is not None:
        etex = nt.nodes.new("ShaderNodeTexImage")
        etex.image = emissive_img
        nt.links.new(etex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    elif emissive_hex is not None and emissive_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = srgb_to_linear(emissive_hex)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def set_smooth(obj):
    if obj.type != "MESH":
        return
    for p in obj.data.polygons:
        p.use_smooth = True


def add_bevel_box(name, size, loc, mat, rot=(0, 0, 0), bevel_w=0.015, bevel_segs=2, parent=None, uv_mode="box"):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel_w > 0.0 and bevel_segs > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=min(bevel_w, min(size) * 0.35),
            offset_type="OFFSET",
            segments=bevel_segs,
            profile=0.5,
            affect="EDGES",
        )
    uv_layer = bm.loops.layers.uv.new("UVMap")
    sx, sy, sz = [max(v, 1e-4) for v in size]
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if uv_mode == "front_y":
                u = (co.x / sx) + 0.5
                v = (co.z / sz) + 0.5
            elif uv_mode == "side_x":
                u = (co.y / sy) + 0.5
                v = (co.z / sz) + 0.5
            elif uv_mode == "top_z":
                u = (co.x / sx) + 0.5
                v = (co.y / sy) + 0.5
            else:
                if ax >= ay and ax >= az:
                    u = (co.y / sy) + 0.5
                    v = (co.z / sz) + 0.5
                elif ay >= ax and ay >= az:
                    u = (co.x / sx) + 0.5
                    v = (co.z / sz) + 0.5
                else:
                    u = (co.x / sx) + 0.5
                    v = (co.y / sy) + 0.5
            loop[uv_layer].uv = (u, v)

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(loc)
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj


def add_uv_quad(name, width, height, loc, rot, mat, parent=None, flip_u=False):
    bm = bmesh.new()
    hw, hh = width * 0.5, height * 0.5
    v0 = bm.verts.new((-hw, 0.0, -hh))
    v1 = bm.verts.new((hw, 0.0, -hh))
    v2 = bm.verts.new((hw, 0.0, hh))
    v3 = bm.verts.new((-hw, 0.0, hh))
    # Face normal points toward -Y (Blender front == Three.js +Z)
    f = bm.faces.new((v0, v1, v2, v3))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    uvs = [(1.0, 0.0), (0.0, 0.0), (0.0, 1.0), (1.0, 1.0)] if flip_u else [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, uv in zip(f.loops, uvs):
        loop[uv_layer].uv = uv
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(loc)
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj


def add_cylinder(name, radius, depth, segs, loc, rot, mat, parent=None, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=radius,
        radius2=radius,
        depth=depth,
    )
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(loc)
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if smooth:
        set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


def world_bbox(meshes):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for m in meshes:
        if not m.data or not m.data.vertices:
            continue
        em = m.evaluated_get(depsgraph)
        me = em.to_mesh()
        if not me or not me.vertices:
            em.to_mesh_clear()
            continue
        mat = em.matrix_world
        for v in me.vertices:
            wc = mat @ v.co
            mins.x = min(mins.x, wc.x)
            mins.y = min(mins.y, wc.y)
            mins.z = min(mins.z, wc.z)
            maxs.x = max(maxs.x, wc.x)
            maxs.y = max(maxs.y, wc.y)
            maxs.z = max(maxs.z, wc.z)
        em.to_mesh_clear()
    return mins, maxs


def render_verify_preview(key, meshes, extra_cam_angles=False):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 640
    scene.render.resolution_y = 420
    scene.render.image_settings.file_format = "PNG"
    scene.world = scene.world or bpy.data.worlds.new("VerifyWorld")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.38, 0.44, 0.50, 1.0)
        bg.inputs[1].default_value = 1.15

    sun_d = bpy.data.lights.new("VerifySun", "SUN")
    sun_d.energy = 3.4
    sun_o = bpy.data.objects.new("VerifySun", sun_d)
    sun_o.rotation_euler = (math.radians(48), math.radians(14), math.radians(-32))
    scene.collection.objects.link(sun_o)

    fill_d = bpy.data.lights.new("VerifyFill", "SUN")
    fill_d.energy = 1.1
    fill_o = bpy.data.objects.new("VerifyFill", fill_d)
    fill_o.rotation_euler = (math.radians(60), math.radians(-10), math.radians(140))
    scene.collection.objects.link(fill_o)

    mins, maxs = world_bbox(meshes)
    sz = maxs - mins
    ctr = (mins + maxs) * 0.5
    rad = max(sz.x, sz.y, sz.z, 0.5)

    # Red forward arrow pointing along Blender -Y (= Three.js +Z forward!)
    bpy.ops.mesh.primitive_cone_add(
        vertices=10,
        radius1=max(0.08, rad * 0.025),
        depth=max(0.28, rad * 0.08),
        location=(0, mins.y - max(0.35, rad * 0.09), max(0.12, sz.z * 0.06)),
        rotation=(math.radians(90), 0, 0),
    )
    arrow = bpy.context.active_object
    arrow_mat = make_pbr_mat("FwdArrow", 0xE62218, roughness=0.4)
    arrow.data.materials.append(arrow_mat)

    cam_d = bpy.data.cameras.new("VerifyCam")
    cam_d.lens = 45
    cam_o = bpy.data.objects.new("VerifyCam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o

    # Primary 3/4 front-curbside shot (Blender -X, -Y, +Z -> Three.js right-front!)
    dist_mul = 1.45 if key == "oval_horse" else 1.0
    cam_loc = Vector((-rad * 0.85 * dist_mul, -rad * 1.08 * dist_mul, rad * 0.42 * dist_mul)) + Vector((ctr.x * 0.2, ctr.y * 0.2, 0))
    cam_tgt = Vector((ctr.x, ctr.y, ctr.z * 0.92))
    cam_o.location = cam_loc
    cam_o.rotation_euler = (cam_tgt - cam_loc).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(VERIFY_DIR, f"{key}.png")
    bpy.ops.render.render(write_still=True)

    if extra_cam_angles:
        cam_loc2 = Vector((rad * 0.85, rad * 1.02, rad * 0.45))
        cam_o.location = cam_loc2
        cam_o.rotation_euler = (cam_tgt - cam_loc2).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(VERIFY_DIR, f"{key}_rear.png")
        bpy.ops.render.render(write_still=True)


# =============================================================================
# 1. BSAG LINE 25 MERCEDES-BENZ eCITARO G ARTICULATED ELECTRIC BUS
# =============================================================================
def gen_led_matrix_texture(text, width=512, height=128, line_num="25", subtext=None):
    img = Image.new("RGB", (width, height), (8, 9, 11))
    draw = ImageDraw.Draw(img)
    # Subtle matte LED housing border
    draw.rectangle([2, 2, width - 3, height - 3], outline=(26, 28, 32), width=3)

    if line_num and text:
        # Left yellow/amber line badge box + right destination text
        f_num = load_font(FONT_BOLD_CANDIDATES, int(height * 0.62))
        f_dest = load_font(FONT_BOLD_CANDIDATES, int(height * (0.31 if subtext else 0.40)))
        f_sub = load_font(FONT_BOLD_CANDIDATES, int(height * 0.27))
        box_w = int(height * 1.08)
        draw.rounded_rectangle([10, 12, 10 + box_w, height - 12], radius=8, fill=(215, 38, 52))
        draw.text((10 + box_w * 0.5, height * 0.50), line_num, fill=(255, 245, 220), font=f_num, anchor="mm")
        tx = 24 + box_w
        if subtext:
            draw.text((tx, height * 0.34), text, fill=(255, 190, 42), font=f_dest, anchor="lm")
            draw.text((tx, height * 0.72), subtext, fill=(255, 168, 28), font=f_sub, anchor="lm")
        else:
            draw.text((tx, height * 0.52), text, fill=(255, 190, 42), font=f_dest, anchor="lm")
    else:
        # Rear route number only
        f_big = load_font(FONT_BOLD_CANDIDATES, int(height * 0.74))
        draw.text((width * 0.5, height * 0.52), line_num or text, fill=(255, 188, 38), font=f_big, anchor="mm")

    # Apply authentic subtle LED pixel-dot matrix mask
    arr = np.array(img, dtype=np.float32)
    yy, xx = np.mgrid[0:height, 0:width]
    dot_mask = ((xx % 4) != 0) & ((yy % 4) != 0)
    arr[~dot_mask] *= 0.52
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def gen_bremen_license_plate(code="HB · BS 250E"):
    w, h = 256, 64
    img = Image.new("RGB", (w, h), (242, 244, 238))
    draw = ImageDraw.Draw(img)
    draw.rectangle([1, 1, w - 2, h - 2], outline=(24, 28, 34), width=3)
    draw.rectangle([4, 4, 34, h - 5], fill=(14, 66, 150))
    draw.ellipse([12, 10, 26, 24], outline=(246, 209, 54), width=2)
    f_d = load_font(FONT_BOLD_CANDIDATES, 18)
    draw.text((19, 44), "D", fill=(255, 255, 255), font=f_d, anchor="mm")
    f_code = load_font(FONT_MONO_CANDIDATES, 26)
    draw.text((146, 33), code, fill=(18, 22, 26), font=f_code, anchor="mm")
    return img


def gen_bsag_livery_textures():
    """512x256 BSAG Bremen side livery albedo + roughness (crimson #C41E3A + pearl white + graphics)."""
    w, h = 512, 256
    albedo = Image.new("RGB", (w, h), (240, 242, 238))
    draw = ImageDraw.Draw(albedo)

    # Lower BSAG crimson red belt (#C41E3A -> RGB 196, 30, 58)
    draw.rectangle([0, int(h * 0.34), w, h], fill=(196, 30, 58))
    # Dark charcoal lower rub-rail skirt
    draw.rectangle([0, int(h * 0.86), w, h], fill=(38, 42, 46))
    # Subtle silver pinstripe between pearl white & crimson
    draw.rectangle([0, int(h * 0.32), w, int(h * 0.35)], fill=(214, 218, 222))
    # Subtle grey road-grime shading at very bottom
    arr = np.array(albedo, dtype=np.float32)
    for y in range(int(h * 0.78), h):
        t = (y - h * 0.78) / (h * 0.22)
        arr[y, :, :] *= (1.0 - 0.16 * t)
    albedo = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")
    draw = ImageDraw.Draw(albedo)

    # Vertical body panel seams
    for x in range(64, w, 64):
        draw.line([(x, 0), (x, h)], fill=(120, 22, 38) if True else (180, 180, 180), width=1)
        draw.line([(x, 0), (x, int(h * 0.33))], fill=(205, 208, 204), width=1)

    # Crisp BSAG Bremen wordmark & eCitaro G electric branding
    f_bsag = load_font(FONT_BOLD_CANDIDATES, 48)
    f_tag = load_font(FONT_BOLD_CANDIDATES, 18)
    draw.text((130, int(h * 0.58)), "BSAG", fill=(250, 250, 248), font=f_bsag, anchor="mm")
    draw.rounded_rectangle([240, int(h * 0.48), 474, int(h * 0.70)], radius=10, fill=(244, 246, 242))
    draw.text((357, int(h * 0.59)), "eCitaro G · 100% ELEKTRISCH", fill=(196, 30, 58), font=f_tag, anchor="mm")
    # Small green zero-emission leaf dot
    draw.ellipse([248, int(h * 0.55), 264, int(h * 0.63)], fill=(28, 168, 92))

    # Roughness map (glossy automotive paint ~0.22, matte lower rubber skirt ~0.78, seams ~0.68)
    rough = Image.new("L", (w, h), 58)
    rdraw = ImageDraw.Draw(rough)
    rdraw.rectangle([0, int(h * 0.86), w, h], fill=198)
    for x in range(64, w, 64):
        rdraw.line([(x, 0), (x, h)], fill=175, width=2)
    return albedo, rough


def build_bus_wheel(name, loc, mat_tire, mat_rim, mat_hub, parent):
    """Build sculpted multi-part bus wheel centered at `loc`, axle along X."""
    wg = bpy.data.objects.new(name, None)
    wg.location = Vector(loc)
    bpy.context.collection.objects.link(wg)
    wg.parent = parent

    # Bevelled tire carcass (radius 0.495 m, width 0.30 m)
    bm = bmesh.new()
    # Lathe tire cross-section profile around X axis
    segs = 24
    # Profile points (radius, half_width)
    prof = [
        (0.28, -0.13),
        (0.45, -0.15),
        (0.495, -0.13),
        (0.495, 0.13),
        (0.45, 0.15),
        (0.28, 0.13),
    ]
    rings = []
    for i in range(segs):
        ang = (i / segs) * math.pi * 2.0
        ca, sa = math.cos(ang), math.sin(ang)
        ring = []
        for r, wx in prof:
            ring.append(bm.verts.new((wx, ca * r, sa * r)))
        rings.append(ring)
    np_pts = len(prof)
    for i in range(segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % segs]
        for j in range(np_pts):
            jn = (j + 1) % np_pts
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    me = bpy.data.meshes.new(f"{name}_TireMesh")
    bm.to_mesh(me)
    bm.free()
    tire_obj = bpy.data.objects.new(f"{name}_Tire", me)
    tire_obj.data.materials.append(mat_tire)
    set_smooth(tire_obj)
    bpy.context.collection.objects.link(tire_obj)
    tire_obj.parent = wg

    # Brushed aluminum alloy rim dish
    rim = add_cylinder(f"{name}_Rim", 0.295, 0.23, 20, (0, 0, 0), (0, math.pi * 0.5, 0), mat_rim, parent=wg)
    # Recessed outer dish face & central hub cap
    side_sign = -1.0 if loc[0] < 0 else 1.0
    add_cylinder(f"{name}_Hub", 0.115, 0.08, 16, (side_sign * 0.115, 0, 0), (0, math.pi * 0.5, 0), mat_hub, parent=wg)
    # Ring of 8 lug bolts
    for k in range(8):
        a = (k / 8.0) * math.pi * 2.0
        add_cylinder(
            f"{name}_Lug{k}",
            0.016,
            0.03,
            6,
            (side_sign * 0.125, math.cos(a) * 0.175, math.sin(a) * 0.175),
            (0, math.pi * 0.5, 0),
            mat_hub,
            parent=wg,
            smooth=False,
        )
    return wg


def add_wheel_arch_flare(name, loc, radius, thickness, width_x, mat, parent=None, segs=16):
    """Build a crisp curved semicircular rubber fender arch flare around a wheel well."""
    bm = bmesh.new()
    r_in = radius
    r_out = radius + thickness
    hx = width_x * 0.5
    # Arc from angle 0 (rear +Y) over top (+Z) to pi (front -Y)
    rings = []
    for i in range(segs + 1):
        a = (i / segs) * math.pi
        cy = math.cos(a)
        cz = math.sin(a)
        v0 = bm.verts.new((-hx, cy * r_in, cz * r_in))
        v1 = bm.verts.new((hx, cy * r_in, cz * r_in))
        v2 = bm.verts.new((hx, cy * r_out, cz * r_out))
        v3 = bm.verts.new((-hx, cy * r_out, cz * r_out))
        rings.append((v0, v1, v2, v3))
    for i in range(segs):
        a0, a1, a2, a3 = rings[i]
        b0, b1, b2, b3 = rings[i + 1]
        bm.faces.new((a0, a1, b1, b0))
        bm.faces.new((a1, a2, b2, b1))
        bm.faces.new((a2, a3, b3, b2))
        bm.faces.new((a3, a0, b0, b3))
    # Cap ends
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(loc)
    obj.data.materials.append(mat)
    set_smooth(obj)
    bpy.context.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj


def build_bsag_bus():
    print("\n=== Building BSAG Line 25 Mercedes-Benz eCitaro G ===")
    bpy.ops.wm.read_homefile(use_empty=True)

    # Generate & pack crisp 512px textures
    livery_alb_pil, livery_rgh_pil = gen_bsag_livery_textures()
    img_livery_alb = pack_pil_image(livery_alb_pil, "bsag_livery_albedo", "sRGB")
    img_livery_rgh = pack_pil_image(livery_rgh_pil, "bsag_livery_rough", "Non-Color")
    img_led_front = pack_pil_image(
        gen_led_matrix_texture("Weidedamm", 512, 128, line_num="25", subtext="Osterholz · Rennplatz"),
        "bsag_led_front",
        "sRGB",
    )
    img_led_side = pack_pil_image(
        gen_led_matrix_texture("Weidedamm / Osterholz", 512, 128, line_num="25"),
        "bsag_led_side",
        "sRGB",
    )
    img_led_rear = pack_pil_image(gen_led_matrix_texture("", 256, 128, line_num="25"), "bsag_led_rear", "sRGB")
    img_plate = pack_pil_image(gen_bremen_license_plate("HB · BS 250E"), "bsag_plate", "sRGB")

    # PBR Materials
    mat_bsag_red = make_pbr_mat("BSAG_Crimson", 0xC41E3A, roughness=0.24, metallic=0.14, coat_weight=0.75)
    mat_bsag_white = make_pbr_mat("BSAG_PearlWhite", 0xF0F2EE, roughness=0.22, metallic=0.10, coat_weight=0.70)
    mat_bsag_livery = make_pbr_mat(
        "BSAG_SideLivery",
        0xFFFFFF,
        roughness=0.26,
        metallic=0.12,
        base_img=img_livery_alb,
        rough_img=img_livery_rgh,
        coat_weight=0.65,
    )
    mat_dark_trim = make_pbr_mat("Bus_DarkTrim", 0x1B1F23, roughness=0.46, metallic=0.25)
    mat_gloss_black = make_pbr_mat("Bus_GlossFascia", 0x111418, roughness=0.12, metallic=0.18, coat_weight=0.9)
    mat_bellows = make_pbr_mat("Bus_ArticBellows", 0x22262A, roughness=0.78, metallic=0.05)
    mat_roof_gray = make_pbr_mat("Bus_RoofTech", 0xD8DCD6, roughness=0.38, metallic=0.18)
    mat_louver = make_pbr_mat("Bus_LouverVent", 0x2E3439, roughness=0.52, metallic=0.55)
    mat_chrome = make_pbr_mat("Bus_Chrome", 0xDCE2E6, roughness=0.12, metallic=0.95)
    mat_glass = make_pbr_mat("Bus_TintedGlass", 0x101C22, roughness=0.06, metallic=0.22, alpha=0.68, coat_weight=0.95)
    mat_windshield = make_pbr_mat("Bus_Windshield", 0x14222A, roughness=0.05, metallic=0.18, alpha=0.54, coat_weight=0.95)
    mat_tire = make_pbr_mat("Bus_TireRubber", 0x17191C, roughness=0.88, metallic=0.02)
    mat_alloy = make_pbr_mat("Bus_AlloyRim", 0xC6CCD2, roughness=0.24, metallic=0.88)
    mat_hub = make_pbr_mat("Bus_AxleHub", 0x3A4046, roughness=0.42, metallic=0.72)
    mat_headlight = make_pbr_mat("Bus_HeadlightLED", 0xF6FAFF, roughness=0.10, emissive_hex=0xEEF6FF, emissive_strength=2.8)
    mat_amber = make_pbr_mat("Bus_AmberMarker", 0xFFA218, roughness=0.18, emissive_hex=0xFF9610, emissive_strength=1.8)
    mat_taillight = make_pbr_mat("Bus_TaillightLED", 0xD81414, roughness=0.16, emissive_hex=0xFF1E14, emissive_strength=2.4)
    mat_led_front = make_pbr_mat("BSAG_LED_Front", 0xFFFFFF, roughness=0.22, base_img=img_led_front, emissive_img=img_led_front, emissive_strength=2.2)
    mat_led_side = make_pbr_mat("BSAG_LED_Side", 0xFFFFFF, roughness=0.22, base_img=img_led_side, emissive_img=img_led_side, emissive_strength=2.0)
    mat_led_rear = make_pbr_mat("BSAG_LED_Rear", 0xFFFFFF, roughness=0.22, base_img=img_led_rear, emissive_img=img_led_rear, emissive_strength=2.0)
    mat_plate = make_pbr_mat("Bus_Plate", 0xFFFFFF, roughness=0.34, metallic=0.08, base_img=img_plate)
    mat_int_floor = make_pbr_mat("Bus_InteriorFloor", 0x353A3E, roughness=0.82)
    mat_int_seat = make_pbr_mat("Bus_InteriorSeat", 0x9C1D30, roughness=0.78)
    mat_int_pole = make_pbr_mat("Bus_GrabPoleYellow", 0xE6B800, roughness=0.34, metallic=0.35)
    mat_int_ceiling = make_pbr_mat("Bus_CabinGlow", 0xEAE6DC, roughness=0.5, emissive_hex=0xFFF0D2, emissive_strength=0.45)

    root = bpy.data.objects.new("Root_BSAG_eCitaroG", None)
    bpy.context.collection.objects.link(root)

    # Coordinate convention: Blender -Y = Three.js +Z (forward), Blender Z = Three.js +Y (up),
    # Blender -X = Three.js -X (German curbside / passenger doors side!)
    W = 2.54  # body width

    # --- Helper: build a rigid coach section (front or rear) ---
    # Front unit: Y in [-8.95, +0.35] (center Y = -4.30, length = 9.30)
    # Artic bellows: Y in [+0.35, +1.75] (center Y = +1.05, length = 1.40)
    # Rear unit: Y in [+1.75, +8.95] (center Y = +5.35, length = 7.20)
    # Total length = 17.90 m!

    # 1. Recessed inner chassis & dark underbody core (narrower so wheels & arches are 100% exposed!)
    add_bevel_box("Front_Chassis", (W - 0.86, 8.95, 0.56), (0, -4.30, 0.56), mat_dark_trim, bevel_w=0.03, parent=root)
    add_bevel_box("Rear_Chassis", (W - 0.86, 6.95, 0.56), (0, 5.35, 0.56), mat_dark_trim, bevel_w=0.03, parent=root)

    # 2. Lower crimson sculpted side belt skirts SPLIT cleanly around the 3 wheel arches
    #    Axles at Y = -6.15 (arch [-6.75, -5.55]), Y = -0.58 (arch [-1.18, +0.02]), Y = +5.65 (arch [+5.05, +6.25])
    #    Upper continuous waist sill above all wheel arches (Z = 1.03..1.30):
    add_bevel_box("Front_WaistSill", (W, 9.15, 0.28), (0, -4.32, 1.16), mat_bsag_red, bevel_w=0.025, parent=root)
    add_bevel_box("Rear_WaistSill", (W, 7.12, 0.28), (0, 5.36, 1.16), mat_bsag_red, bevel_w=0.025, parent=root)
    #    Segmented lower crimson skirts BETWEEN wheel arches (Z = 0.30..1.05):
    skirt_spans = [
        ("Front_Skirt_Nose", -8.85, -6.78),
        ("Front_Skirt_Mid", -5.52, -1.21),
        ("Front_Skirt_Aft", 0.05, 0.32),
        ("Rear_Skirt_Fore", 1.78, 5.02),
        ("Rear_Skirt_Aft", 6.28, 8.92),
    ]
    for sname, y0, y1 in skirt_spans:
        add_bevel_box(sname, (W, y1 - y0, 0.76), (0, (y0 + y1) * 0.5, 0.68), mat_bsag_red, bevel_w=0.03, parent=root)

    # Side BSAG livery branded graphic panels (placed cleanly between doors & wheel arches, zero overlap!)
    add_uv_quad("Front_Livery_Curb", 2.05, 0.78, (-W * 0.5 - 0.008, -4.52, 0.88), (0, 0, -math.pi * 0.5), mat_bsag_livery, parent=root)
    add_uv_quad("Front_Livery_Road", 4.10, 0.80, (W * 0.5 + 0.008, -3.38, 0.88), (0, 0, math.pi * 0.5), mat_bsag_livery, parent=root)
    add_uv_quad("Rear_Livery_Curb", 2.45, 0.78, (-W * 0.5 - 0.008, 7.58, 0.88), (0, 0, -math.pi * 0.5), mat_bsag_livery, parent=root)
    add_uv_quad("Rear_Livery_Road", 3.10, 0.80, (W * 0.5 + 0.008, 3.40, 0.88), (0, 0, math.pi * 0.5), mat_bsag_livery, parent=root)

    # 3. Upper roof cant rail & pearl-white + crimson header band (Z = 2.52..2.98)
    add_bevel_box("Front_RoofCap", (W, 9.18, 0.46), (0, -4.32, 2.74), mat_bsag_white, bevel_w=0.09, bevel_segs=3, parent=root)
    add_bevel_box("Rear_RoofCap", (W, 7.16, 0.46), (0, 5.36, 2.74), mat_bsag_white, bevel_w=0.09, bevel_segs=3, parent=root)
    # Iconic BSAG crimson top accent ribbon along both units
    add_bevel_box("Front_RoofRedStripe", (W + 0.015, 8.92, 0.14), (0, -4.30, 2.62), mat_bsag_red, bevel_w=0.015, parent=root)
    add_bevel_box("Rear_RoofRedStripe", (W + 0.015, 6.95, 0.14), (0, 5.35, 2.62), mat_bsag_red, bevel_w=0.015, parent=root)

    # 4. Sculpted aerodynamic eCitaro curved front nose & brow!
    # Angled glossy black front fascia + curved crimson lower bumper + wraparound windshield
    add_bevel_box("Nose_LowerBumper", (W, 0.34, 0.56), (0, -8.86, 0.58), mat_bsag_red, bevel_w=0.07, bevel_segs=3, parent=root)
    add_bevel_box("Nose_BlackMask", (W - 0.02, 0.24, 0.52), (0, -8.88, 1.04), mat_gloss_black, bevel_w=0.05, bevel_segs=2, parent=root)
    add_bevel_box("Nose_ChromeBar", (1.65, 0.05, 0.045), (0, -9.00, 1.04), mat_chrome, bevel_w=0.01, parent=root)
    # 3D circular Mercedes-style emblem ring on front grille
    add_cylinder("Nose_EmblemRing", 0.105, 0.035, 20, (0, -9.01, 1.04), (math.pi * 0.5, 0, 0), mat_chrome, parent=root)
    add_cylinder("Nose_EmblemCore", 0.082, 0.038, 16, (0, -9.012, 1.04), (math.pi * 0.5, 0, 0), mat_gloss_black, parent=root)
    # Sculpted curved aerodynamic upper brow overhanging windshield
    add_bevel_box("Nose_Brow", (W - 0.02, 0.42, 0.36), (0, -8.80, 2.79), mat_bsag_white, rot=(math.radians(-8), 0, 0), bevel_w=0.08, bevel_segs=3, parent=root)
    # Sloped wraparound panoramic windshield
    add_bevel_box("Nose_Windshield", (W - 0.12, 0.08, 1.38), (0, -8.86, 1.92), mat_windshield, rot=(math.radians(7.5), 0, 0), bevel_w=0.02, parent=root)
    # Curved glossy A-pillars flanking windshield
    for sx in (-1, 1):
        add_bevel_box(f"Nose_APillar_{sx}", (0.14, 0.26, 1.44), (sx * (W * 0.5 - 0.06), -8.82, 1.92), mat_gloss_black, rot=(math.radians(7.5), 0, 0), bevel_w=0.03, parent=root)
    # Front LED destination matrix recessed clearly below upper brow glass (fully unclipped!)
    add_bevel_box("Front_LED_Housing", (1.96, 0.08, 0.36), (0, -8.90, 2.41), mat_gloss_black, rot=(math.radians(7.5), 0, 0), bevel_w=0.015, parent=root)
    add_uv_quad("Front_LED_Display", 1.88, 0.32, (0, -8.948, 2.41), (math.radians(7.5), 0, 0), mat_led_front, parent=root)
    # Twin LED headlamps + curved L-shape DRLs + amber turn signals
    for sx in (-1, 1):
        add_bevel_box(f"Front_Headlamp_{sx}", (0.36, 0.06, 0.13), (sx * 0.96, -8.995, 0.96), mat_headlight, bevel_w=0.015, parent=root)
        add_bevel_box(f"Front_DRL_{sx}", (0.42, 0.04, 0.035), (sx * 0.95, -9.005, 0.87), mat_headlight, bevel_w=0.008, parent=root)
        add_bevel_box(f"Front_TurnInd_{sx}", (0.14, 0.05, 0.045), (sx * 1.15, -8.99, 1.07), mat_amber, bevel_w=0.01, parent=root)
        add_bevel_box(f"Front_Fog_{sx}", (0.16, 0.05, 0.08), (sx * 0.98, -9.01, 0.56), mat_headlight, bevel_w=0.015, parent=root)
        # Windshield wipers
        add_bevel_box(f"WiperArm_{sx}", (0.76, 0.025, 0.025), (sx * 0.42, -8.96, 1.38), mat_dark_trim, rot=(0, math.radians(14 * sx), 0), bevel_w=0.005, parent=root)
    # Front Bremen license plate
    add_uv_quad("Front_Plate", 0.52, 0.12, (0, -9.038, 0.56), (0, 0, 0), mat_plate, parent=root)

    # Twin panoramic bus wing mirrors on curved upper arms (signature European city bus look!)
    for sx in (-1, 1):
        # Upper boom arm
        add_bevel_box(f"MirrorArm_{sx}", (0.28, 0.34, 0.045), (sx * (W * 0.5 + 0.08), -9.00, 2.38), mat_dark_trim, rot=(0, 0, math.radians(16 * sx)), bevel_w=0.01, parent=root)
        # Tall vertical mirror pod
        add_bevel_box(f"MirrorPod_{sx}", (0.14, 0.13, 0.42), (sx * (W * 0.5 + 0.19), -9.16, 2.16), mat_gloss_black, bevel_w=0.025, parent=root)
        add_bevel_box(f"MirrorGlass_{sx}", (0.11, 0.02, 0.36), (sx * (W * 0.5 + 0.19), -9.09, 2.16), mat_chrome, bevel_w=0.005, parent=root)

    # 5. Panoramic Tinted Side Windows + Anthracite Pillars + 3 Low-Floor Double Doors
    # Structural window mullions along both flanks
    front_pillar_ys = [-8.70, -7.05, -5.25, -3.55, -2.05, -0.55, 0.30]
    rear_pillar_ys = [1.80, 3.35, 4.95, 6.65, 8.20, 8.90]
    for py in front_pillar_ys + rear_pillar_ys:
        for sx in (-1, 1):
            add_bevel_box(f"Pillar_{sx}_{py:.1f}", (0.10, 0.14, 1.32), (sx * (W * 0.5 - 0.04), py, 1.90), mat_gloss_black, bevel_w=0.015, parent=root)
    # Continuous glossy tinted glass ribbon on both sides of front and rear units
    for sx in (-1, 1):
        add_bevel_box(f"Front_Glass_{sx}", (0.04, 8.95, 1.24), (sx * (W * 0.5 - 0.02), -4.25, 1.90), mat_glass, bevel_w=0.006, parent=root)
        add_bevel_box(f"Rear_Glass_{sx}", (0.04, 7.00, 1.24), (sx * (W * 0.5 - 0.02), 5.36, 1.90), mat_glass, bevel_w=0.006, parent=root)

    # 3 Authentic Low-Floor Double-Leaf Glass Passenger Doors on Curbside (-X)!
    for di, dy in enumerate([-7.88, -2.80, 4.15]):
        # Full-height door surround frame
        add_bevel_box(f"DoorFrame_{di}", (0.08, 1.36, 2.18), (-W * 0.5 - 0.005, dy, 1.44), mat_gloss_black, bevel_w=0.015, parent=root)
        # Left & right tall glass door leaves with center rubber seal
        for leaf in (-0.33, 0.33):
            add_bevel_box(f"DoorLeafGlass_{di}_{leaf:.1f}", (0.05, 0.58, 1.98), (-W * 0.5 - 0.015, dy + leaf, 1.44), mat_windshield, bevel_w=0.008, parent=root)
        # Center vertical rubber gasket strip
        add_bevel_box(f"DoorSeal_{di}", (0.06, 0.05, 2.08), (-W * 0.5 - 0.02, dy, 1.44), mat_dark_trim, bevel_w=0.005, parent=root)
        # Small illuminated door request button beside door
        add_bevel_box(f"DoorBtn_{di}", (0.02, 0.07, 0.11), (-W * 0.5 - 0.02, dy + 0.74, 1.16), mat_amber, bevel_w=0.004, parent=root)

    # Curbside (-X) AND roadside (+X) amber LED destination matrix displays
    add_uv_quad("Side_LED_Curb", 1.56, 0.28, (-W * 0.5 - 0.012, -5.95, 2.38), (0, 0, -math.pi * 0.5), mat_led_side, parent=root)
    add_uv_quad("Side_LED_Road", 1.25, 0.24, (W * 0.5 + 0.012, -6.10, 2.38), (0, 0, math.pi * 0.5), mat_led_side, parent=root)

    # 6. Articulation Pleated Accordion Bellows (Y in [+0.35, +1.75])
    add_bevel_box("Artic_Core", (W - 0.18, 1.42, 2.38), (0, 1.05, 1.62), mat_bellows, bevel_w=0.04, parent=root)
    for k in range(8):
        py = 0.44 + k * 0.175
        add_bevel_box(f"Artic_Pleat_{k}", (W - 0.06, 0.095, 2.52), (0, py, 1.64), mat_bellows, bevel_w=0.025, parent=root)
    # Center turntable steel ring frame & top flexible roof joint
    add_bevel_box("Artic_CenterFrame", (W - 0.04, 0.12, 2.60), (0, 1.05, 1.65), mat_dark_trim, bevel_w=0.02, parent=root)
    add_bevel_box("Artic_RoofBridge", (1.65, 1.50, 0.18), (0, 1.05, 3.00), mat_dark_trim, bevel_w=0.03, parent=root)

    # 7. Detailed Rear Fascia (Y = +8.95)
    add_bevel_box("Rear_Wall", (W, 0.24, 2.56), (0, 8.88, 1.64), mat_bsag_red, bevel_w=0.06, bevel_segs=3, parent=root)
    add_bevel_box("Rear_UpperWhite", (W + 0.01, 0.20, 0.96), (0, 8.89, 2.46), mat_bsag_white, bevel_w=0.05, parent=root)
    add_bevel_box("Rear_WindowPanel", (1.76, 0.06, 0.72), (0, 8.99, 2.22), mat_gloss_black, bevel_w=0.02, parent=root)
    add_uv_quad("Rear_LED_Number", 0.56, 0.30, (0, 9.026, 2.36), (0, 0, math.pi), mat_led_rear, parent=root)
    # Rear cooling hatch louvers
    for lz in (0.98, 1.12, 1.26, 1.40):
        add_bevel_box(f"Rear_Louver_{lz:.2f}", (1.52, 0.04, 0.055), (0, 8.995, lz), mat_louver, bevel_w=0.008, parent=root)
    # Vertical LED taillight towers + high center brake light
    for sx in (-1, 1):
        add_bevel_box(f"Rear_TailHousing_{sx}", (0.18, 0.07, 0.86), (sx * 1.12, 8.99, 1.18), mat_gloss_black, bevel_w=0.02, parent=root)
        add_bevel_box(f"Rear_TailLED_{sx}", (0.12, 0.05, 0.58), (sx * 1.12, 9.01, 1.24), mat_taillight, bevel_w=0.01, parent=root)
        add_bevel_box(f"Rear_TurnLED_{sx}", (0.12, 0.05, 0.14), (sx * 1.12, 9.01, 0.84), mat_amber, bevel_w=0.01, parent=root)
        # Upper roof red marker lamps
        add_bevel_box(f"Rear_RoofMarker_{sx}", (0.14, 0.05, 0.06), (sx * 1.06, 8.99, 2.86), mat_taillight, bevel_w=0.01, parent=root)
    add_bevel_box("Rear_ThirdBrake", (0.52, 0.05, 0.06), (0, 9.00, 2.84), mat_taillight, bevel_w=0.01, parent=root)
    add_uv_quad("Rear_Plate", 0.52, 0.12, (0, 9.012, 0.62), (0, 0, math.pi), mat_plate, parent=root)

    # 8. Roof-Mounted eCitaro G Battery Packs & Thermal HVAC Pods (Z = 2.98..3.32)
    add_bevel_box("RoofPod_Front", (1.92, 6.20, 0.34), (0, -4.15, 3.14), mat_roof_gray, bevel_w=0.08, bevel_segs=3, parent=root)
    add_bevel_box("RoofPod_FrontAccent", (1.96, 5.70, 0.11), (0, -4.15, 3.04), mat_bsag_red, bevel_w=0.02, parent=root)
    add_bevel_box("RoofPod_Rear", (1.92, 4.95, 0.34), (0, 5.30, 3.14), mat_roof_gray, bevel_w=0.08, bevel_segs=3, parent=root)
    add_bevel_box("RoofPod_RearAccent", (1.96, 4.45, 0.11), (0, 5.30, 3.04), mat_bsag_red, bevel_w=0.02, parent=root)
    # Cooling fan vents atop HVAC pods
    for vy in (-5.6, -4.2, -2.6, 4.2, 6.2):
        add_bevel_box(f"RoofVent_{vy:.1f}", (1.35, 0.68, 0.06), (0, vy, 3.31), mat_louver, bevel_w=0.01, parent=root)

    # 9. Visible 3D Low-Floor Interior Cabin (floor, cockpit, seats, yellow stanchions, warm ceiling)
    add_bevel_box("Interior_FloorF", (2.28, 8.50, 0.08), (0, -4.25, 0.54), mat_int_floor, bevel_w=0.01, parent=root)
    add_bevel_box("Interior_FloorR", (2.28, 6.60, 0.08), (0, 5.35, 0.54), mat_int_floor, bevel_w=0.01, parent=root)
    add_bevel_box("Interior_CeilingF", (1.85, 8.20, 0.06), (0, -4.25, 2.50), mat_int_ceiling, bevel_w=0.01, parent=root)
    add_bevel_box("Interior_CeilingR", (1.85, 6.20, 0.06), (0, 5.35, 2.50), mat_int_ceiling, bevel_w=0.01, parent=root)
    # Driver console & steering wheel (driver sits on +X = left side in Germany!)
    add_bevel_box("Driver_Dash", (0.95, 0.55, 0.52), (0.62, -8.32, 1.04), mat_dark_trim, bevel_w=0.04, parent=root)
    add_cylinder("Driver_Wheel", 0.22, 0.04, 14, (0.66, -8.02, 1.32), (math.radians(55), 0, 0), mat_dark_trim, parent=root)
    # Passenger seat rows & bright yellow grab poles visible through tinted glass!
    seat_ys = [-6.4, -5.5, -4.6, -3.7, -1.6, -0.7, 2.4, 3.3, 5.3, 6.2, 7.1, 8.0]
    for sy in seat_ys:
        for sx in (-0.82, 0.82):
            add_bevel_box(f"SeatBase_{sx:.1f}_{sy:.1f}", (0.46, 0.44, 0.10), (sx, sy, 0.94), mat_int_seat, bevel_w=0.02, parent=root)
            add_bevel_box(f"SeatBack_{sx:.1f}_{sy:.1f}", (0.46, 0.10, 0.54), (sx, sy + 0.18, 1.24), mat_int_seat, bevel_w=0.02, parent=root)
    for py in (-7.0, -4.6, -2.0, 2.6, 5.0, 7.2):
        for sx in (-0.42, 0.42):
            add_cylinder(f"GrabPole_{sx:.1f}_{py:.1f}", 0.018, 1.92, 6, (sx, py, 1.54), (0, 0, 0), mat_int_pole, parent=root)

    # 10. Open Sculpted Wheel Arches, Curved Rubber Fender Flares & 6 Multi-Part Wheels (3 Axles)
    axle_specs = [
        ("F", -6.15),
        ("M", -0.58),
        ("R", 5.65),
    ]
    for tag, ay in axle_specs:
        for sx, side in [(-1, "L"), (1, "R")]:
            # Recessed dark inner wheel well liner + curved black rubber fender arch flare
            add_bevel_box(f"WheelWell_{tag}{side}", (0.12, 1.18, 0.72), (sx * 0.90, ay, 0.62), mat_dark_trim, bevel_w=0.02, parent=root)
            add_wheel_arch_flare(
                f"WheelArchFlare_{tag}{side}",
                (sx * (W * 0.5 - 0.01), ay, 0.495),
                radius=0.555,
                thickness=0.065,
                width_x=0.10,
                mat=mat_dark_trim,
                parent=root,
            )
            build_bus_wheel(f"BusWheel_{tag}{side}", (sx * 1.13, ay, 0.495), mat_tire, mat_alloy, mat_hub, parent=root)

    # Amber side marker lights along lower skirt
    for my in (-7.4, -4.3, -1.3, 2.8, 6.2, 8.2):
        for sx in (-1, 1):
            add_bevel_box(f"SideMarker_{sx}_{my:.1f}", (0.025, 0.11, 0.045), (sx * (W * 0.5 + 0.008), my, 0.48), mat_amber, bevel_w=0.005, parent=root)

    # Ground exact flush at Z=0, center X/Y
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    mins, maxs = world_bbox(meshes)
    root.location = Vector((-(mins.x + maxs.x) * 0.5, -(mins.y + maxs.y) * 0.5, -mins.z))
    bpy.context.view_layer.update()

    mins, maxs = world_bbox(meshes)
    sz = maxs - mins
    total_tris = sum(sum(len(p.vertices) - 2 for p in m.data.polygons) for m in meshes)

    out_glb = os.path.join(OUT_BREMEN_DIR, "bus_bsag.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
        export_lights=False,
        export_cameras=False,
        export_animations=False,
    )
    sanitize_glb_dangling_textures(out_glb)
    out_mb = os.path.getsize(out_glb) / (1024 * 1024)
    render_verify_preview("bus_bsag", meshes, extra_cam_angles=True)
    print(f"[OK] bus_bsag.glb | tris: {total_tris} | size (X,Y,Z Blender): ({sz.x:.2f}, {sz.y:.2f}, {sz.z:.2f})m | {out_mb:.2f} MB")
    return {"path": out_glb, "tris": total_tris, "size": (sz.x, sz.y, sz.z), "mb": out_mb}


# =============================================================================
# 2. GERMAN DHL PACKSTATION 142 (SOLAR PARCEL LOCKER)
# =============================================================================
def gen_dhl_textures():
    """Generate crisp <=512px PBR textures for authentic German DHL Packstation 142."""
    # A. Top crimson & yellow header banner with slanted DHL emblem + "Packstation 142"
    hw, hh = 512, 128
    hdr = Image.new("RGB", (hw, hh), (255, 204, 0))  # Iconic DHL Yellow #FFCC00
    hd = ImageDraw.Draw(hdr)
    # Bottom crimson red band (#D40511)
    hd.rectangle([0, int(hh * 0.66), hw, hh], fill=(212, 5, 17))
    # Characteristic DHL speed stripes flanking the logo
    for sy in (26, 38, 50):
        hd.rectangle([18, sy, 68, sy + 5], fill=(212, 5, 17))
        hd.rectangle([210, sy, 258, sy + 5], fill=(212, 5, 17))
    f_dhl = load_font(FONT_ITALIC_CANDIDATES, 66)
    hd.text((139, 42), "DHL", fill=(212, 5, 17), font=f_dhl, anchor="mm")
    f_ps = load_font(FONT_BOLD_CANDIDATES, 32)
    hd.text((385, 42), "PACKSTATION", fill=(212, 5, 17), font=f_ps, anchor="mm")
    f_sub = load_font(FONT_BOLD_CANDIDATES, 17)
    hd.text((hw * 0.5, int(hh * 0.84)), "PACKSTATION 142 · BREMEN RENNPLATZ · 24/7", fill=(255, 232, 120), font=f_sub, anchor="mm")

    # B. Locker column front textures (512x512 albedo Left 01-28, Right 29-56, shared normal & roughness!)
    lw, lh = 512, 512
    row_splits = [0.0, 0.11, 0.22, 0.34, 0.46, 0.62, 0.80, 1.0]
    col_splits = [0.0, 0.25, 0.50, 0.75, 1.0]

    def paint_locker_atlas(start_num):
        alb = Image.new("RGB", (lw, lh), (255, 204, 0))
        ad = ImageDraw.Draw(alb)
        rgh = Image.new("L", (lw, lh), 88)
        rd = ImageDraw.Draw(rgh)
        hmap = np.full((lh, lw), 0.85, dtype=np.float32)

        f_num = load_font(FONT_BOLD_CANDIDATES, 17)
        door_num = start_num
        for ci in range(len(col_splits) - 1):
            x0 = int(col_splits[ci] * lw)
            x1 = int(col_splits[ci + 1] * lw)
            for ri in range(len(row_splits) - 1):
                y0 = int(row_splits[ri] * lh)
                y1 = int(row_splits[ri + 1] * lh)
                delta = ((door_num * 7) % 9) - 4
                fill_col = (min(255, 252 + delta), min(255, 202 + delta), max(0, 2 + delta))
                ad.rectangle([x0 + 4, y0 + 4, x1 - 4, y1 - 4], fill=fill_col)
                ad.rectangle([x0, y0, x1 - 1, y1 - 1], outline=(58, 48, 16), width=3)
                ad.rectangle([x0 + 3, y0 + 3, x1 - 4, y1 - 4], outline=(255, 224, 72), width=2)
                ad.rectangle([x0 + 6, y0 + 10, x0 + 10, y0 + 22], fill=(120, 100, 34))
                ad.rectangle([x0 + 6, y1 - 22, x0 + 10, y1 - 10], fill=(120, 100, 34))
                ad.rounded_rectangle([x1 - 36, y0 + 8, x1 - 8, y0 + 28], radius=3, fill=(212, 5, 17))
                ad.text((x1 - 22, y0 + 18), f"{door_num:02d}", fill=(255, 240, 180), font=f_num, anchor="mm")

                rd.rectangle([x0, y0, x1 - 1, y1 - 1], outline=220, width=4)
                rd.rectangle([x1 - 36, y0 + 8, x1 - 8, y0 + 28], fill=135)

                hmap[y0 : min(lh, y0 + 4), x0:x1] = 0.12
                hmap[max(0, y1 - 4) : y1, x0:x1] = 0.12
                hmap[y0:y1, x0 : min(lw, x0 + 4)] = 0.12
                hmap[y0:y1, max(0, x1 - 4) : x1] = 0.12
                hmap[min(lh - 1, y0 + 4) : min(lh, y0 + 7), x0 + 4 : x1 - 4] = 0.62
                hmap[max(0, y1 - 7) : max(0, y1 - 4), x0 + 4 : x1 - 4] = 0.62
                hmap[y0 + 4 : y1 - 4, min(lw - 1, x0 + 4) : min(lw, x0 + 7)] = 0.62
                hmap[y0 + 4 : y1 - 4, max(0, x1 - 7) : max(0, x1 - 4)] = 0.62
                door_num += 1

        alb_arr = np.array(alb, dtype=np.float32)
        for y in range(int(lh * 0.84), lh):
            t = (y - lh * 0.84) / (lh * 0.16)
            alb_arr[y, :, :] *= (1.0 - 0.18 * t)
        return Image.fromarray(np.clip(alb_arr, 0, 255).astype(np.uint8), "RGB"), rgh, hmap

    alb_left, rgh, hmap = paint_locker_atlas(1)
    alb_right, _, _ = paint_locker_atlas(29)

    # Compute tangent-space normal map from hmap
    gy, gx = np.gradient(hmap)
    strength = 2.6
    nx = -gx * strength
    ny = gy * strength
    nz = np.ones_like(nx)
    norm_len = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
    nrgb = np.stack(
        [
            ((nx / norm_len) * 0.5 + 0.5) * 255.0,
            ((ny / norm_len) * 0.5 + 0.5) * 255.0,
            ((nz / norm_len) * 0.5 + 0.5) * 255.0,
        ],
        axis=-1,
    )
    nrm = Image.fromarray(np.clip(nrgb, 0, 255).astype(np.uint8), "RGB")

    # C. Interactive German DHL Touchscreen Terminal UI (256x256)
    sw, sh = 256, 256
    scr = Image.new("RGB", (sw, sh), (246, 246, 242))
    sd = ImageDraw.Draw(scr)
    sd.rectangle([0, 0, sw, 52], fill=(255, 204, 0))
    sd.rectangle([0, 48, sw, 56], fill=(212, 5, 17))
    f_ui_h = load_font(FONT_ITALIC_CANDIDATES, 28)
    f_ui_b = load_font(FONT_BOLD_CANDIDATES, 20)
    f_ui_s = load_font(FONT_BOLD_CANDIDATES, 14)
    sd.text((52, 24), "DHL", fill=(212, 5, 17), font=f_ui_h, anchor="mm")
    sd.text((168, 25), "Station 142", fill=(32, 28, 22), font=f_ui_s, anchor="mm")
    # Two iconic big yellow/red touch action buttons
    sd.rounded_rectangle([18, 72, 238, 134], radius=10, fill=(255, 204, 0), outline=(212, 5, 17), width=3)
    sd.text((128, 103), "PAKET ABHOLEN", fill=(212, 5, 17), font=f_ui_b, anchor="mm")
    sd.rounded_rectangle([18, 148, 238, 206], radius=10, fill=(212, 5, 17))
    sd.text((128, 177), "PAKET VERSENDEN", fill=(255, 244, 210), font=f_ui_b, anchor="mm")
    sd.text((128, 232), "App-Code an Scanner halten", fill=(55, 60, 68), font=f_ui_s, anchor="mm")

    # D. Side Cladding Panel with bold vertical DHL emblem (256x512)
    pw, ph = 256, 512
    side = Image.new("RGB", (pw, ph), (255, 204, 0))
    pd = ImageDraw.Draw(side)
    pd.rectangle([0, 0, pw, 62], fill=(212, 5, 17))
    pd.rectangle([0, ph - 36, pw, ph], fill=(42, 46, 50))
    pd.text((pw * 0.5, 165), "DHL", fill=(212, 5, 17), font=load_font(FONT_ITALIC_CANDIDATES, 74), anchor="mm")
    pd.text((pw * 0.5, 228), "PACKSTATION", fill=(212, 5, 17), font=load_font(FONT_BOLD_CANDIDATES, 26), anchor="mm")
    pd.text((pw * 0.5, 262), "142", fill=(38, 34, 28), font=load_font(FONT_BOLD_CANDIDATES, 36), anchor="mm")
    # Subtle side panel frame seam
    pd.rectangle([8, 68, pw - 9, ph - 44], outline=(212, 168, 0), width=3)

    # E. Monocrystalline Solar PV Array Texture (512x256)
    vw, vh = 512, 256
    pv = Image.new("RGB", (vw, vh), (14, 24, 44))
    vd = ImageDraw.Draw(pv)
    cells_x, cells_y = 12, 6
    cw, ch = vw / cells_x, vh / cells_y
    for cx in range(cells_x):
        for cy in range(cells_y):
            x0, y0 = int(cx * cw), int(cy * ch)
            x1, y1 = int((cx + 1) * cw), int((cy + 1) * ch)
            shade = ((cx * 3 + cy * 5) % 7) - 3
            vd.rectangle([x0 + 2, y0 + 2, x1 - 2, y1 - 2], fill=(16 + shade, 28 + shade, 52 + shade * 2))
            # Fine silver silicon busbars
            for b in (0.28, 0.72):
                bx = int(x0 + (x1 - x0) * b)
                vd.line([(bx, y0 + 2), (bx, y1 - 2)], fill=(96, 114, 138), width=1)
            # Corner white diamond cut marks between monocrystalline wafers
            vd.rectangle([x0 - 2, y0 - 2, x0 + 2, y0 + 2], fill=(190, 200, 212))
    # Aluminum module divider bar down center
    vd.rectangle([vw // 2 - 4, 0, vw // 2 + 4, vh], fill=(168, 174, 180))
    vd.rectangle([0, 0, vw - 1, vh - 1], outline=(168, 174, 180), width=6)

    return hdr, alb_left, alb_right, nrm, rgh, scr, side, pv


def build_dhl_packstation():
    print("\n=== Building German DHL Packstation 142 ===")
    bpy.ops.wm.read_homefile(use_empty=True)

    hdr_pil, alb_l_pil, alb_r_pil, nrm_pil, rgh_pil, scr_pil, side_pil, pv_pil = gen_dhl_textures()
    img_hdr = pack_pil_image(hdr_pil, "dhl_header_albedo", "sRGB")
    img_alb_l = pack_pil_image(alb_l_pil, "dhl_lockers_left_albedo", "sRGB")
    img_alb_r = pack_pil_image(alb_r_pil, "dhl_lockers_right_albedo", "sRGB")
    img_nrm = pack_pil_image(nrm_pil, "dhl_lockers_normal", "Non-Color")
    img_rgh = pack_pil_image(rgh_pil, "dhl_lockers_rough", "Non-Color")
    img_scr = pack_pil_image(scr_pil, "dhl_screen_ui", "sRGB")
    img_side = pack_pil_image(side_pil, "dhl_side_albedo", "sRGB")
    img_pv = pack_pil_image(pv_pil, "dhl_solar_pv", "sRGB")

    # PBR Materials
    mat_yellow = make_pbr_mat("DHL_YellowSteel", 0xFFCC00, roughness=0.34, metallic=0.14, coat_weight=0.35)
    mat_red = make_pbr_mat("DHL_Crimson", 0xD40511, roughness=0.34, metallic=0.12, coat_weight=0.35)
    mat_anthracite = make_pbr_mat("DHL_AnthraciteSteel", 0x24282E, roughness=0.46, metallic=0.58)
    mat_stainless = make_pbr_mat("DHL_Stainless", 0xBCC2C8, roughness=0.28, metallic=0.88)
    mat_header = make_pbr_mat("DHL_HeaderSign", 0xFFFFFF, roughness=0.32, metallic=0.08, base_img=img_hdr, coat_weight=0.4)
    mat_lockers_l = make_pbr_mat(
        "DHL_LockerDoors_L",
        0xFFFFFF,
        roughness=0.36,
        metallic=0.14,
        base_img=img_alb_l,
        rough_img=img_rgh,
        normal_img=img_nrm,
        normal_strength=0.85,
        coat_weight=0.3,
    )
    mat_lockers_r = make_pbr_mat(
        "DHL_LockerDoors_R",
        0xFFFFFF,
        roughness=0.36,
        metallic=0.14,
        base_img=img_alb_r,
        rough_img=img_rgh,
        normal_img=img_nrm,
        normal_strength=0.85,
        coat_weight=0.3,
    )
    mat_side = make_pbr_mat("DHL_SideGraphic", 0xFFFFFF, roughness=0.36, metallic=0.12, base_img=img_side)
    mat_screen = make_pbr_mat("DHL_Touchscreen", 0xFFFFFF, roughness=0.12, metallic=0.05, base_img=img_scr, emissive_img=img_scr, emissive_strength=1.15)
    mat_scanner_glow = make_pbr_mat("DHL_ScannerLED", 0x4CE8FF, roughness=0.12, emissive_hex=0x28D2FF, emissive_strength=2.2)
    mat_canopy_led = make_pbr_mat("DHL_CanopyLED", 0xFFF4DC, roughness=0.2, emissive_hex=0xFFEEC8, emissive_strength=1.6)
    mat_solar = make_pbr_mat("DHL_SolarPV", 0xFFFFFF, roughness=0.12, metallic=0.36, base_img=img_pv, coat_weight=0.9)

    root = bpy.data.objects.new("Root_DHL_Packstation142", None)
    bpy.context.collection.objects.link(root)

    # Dimensions: Total width = 3.82 m, Cabinet depth = 0.78 m, Canopy depth = 1.18 m, Height = 2.42 m
    # Front faces Blender -Y (= Three.js +Z forward!)
    W = 3.80
    D = 0.78

    # 1. Anthracite steel plinth base & leveling feet (Z = 0.0..0.14)
    add_bevel_box("Plinth_Base", (W - 0.06, D - 0.08, 0.11), (0, 0.02, 0.085), mat_anthracite, bevel_w=0.012, parent=root)
    for fx in (-1.75, -0.60, 0.60, 1.75):
        for fy in (-0.28, 0.32):
            add_cylinder(f"Foot_{fx:.1f}_{fy:.1f}", 0.04, 0.04, 10, (fx, fy, 0.02), (0, 0, 0), mat_stainless, parent=root)

    # 2. Main Powder-Coated Yellow Locker Cabinet Core (Z = 0.14..2.00)
    add_bevel_box("Cabinet_Core", (W, D, 1.86), (0, 0, 1.07), mat_yellow, bevel_w=0.022, bevel_segs=2, parent=root)
    # Recessed rear weatherproof back panel with architectural vertical modular seams
    add_bevel_box("Cabinet_BackPanel", (W - 0.08, 0.04, 1.78), (0, D * 0.5 + 0.005, 1.07), mat_anthracite, bevel_w=0.008, parent=root)
    for rx in (-1.12, -0.38, 0.38, 1.12):
        add_bevel_box(f"Cabinet_BackSeam_{rx:.2f}", (0.045, 0.025, 1.76), (rx, D * 0.5 + 0.022, 1.07), mat_yellow, bevel_w=0.005, parent=root)

    # Branded side panels on left (-X) and right (+X)
    add_uv_quad("Side_Graphic_L", D - 0.06, 1.80, (-W * 0.5 - 0.006, 0, 1.07), (0, 0, -math.pi * 0.5), mat_side, parent=root)
    add_uv_quad("Side_Graphic_R", D - 0.06, 1.80, (W * 0.5 + 0.006, 0, 1.07), (0, 0, math.pi * 0.5), mat_side, parent=root)

    # 3. Left (01-28) & Right (29-56) Modular Locker Wings flanking the center terminal!
    # Real 3D protruding bevelled locker frames + textured numbered locker door sheets!
    wing_specs = [
        ("Left", -1.11, mat_lockers_l),
        ("Right", 1.11, mat_lockers_r),
    ]
    wing_w = 1.38
    bank_h = 1.78
    row_splits = [0.0, 0.11, 0.22, 0.34, 0.46, 0.62, 0.80, 1.0]
    for wname, wx, wmat in wing_specs:
        add_bevel_box(f"WingFrame_{wname}", (wing_w + 0.04, 0.04, bank_h + 0.04), (wx, -D * 0.5 - 0.006, 1.07), mat_anthracite, bevel_w=0.006, parent=root)
        for ci in range(4):
            cx_off = (-0.375 + ci * 0.25) * wing_w
            for ri in range(len(row_splits) - 1):
                r0, r1 = row_splits[ri], row_splits[ri + 1]
                dh = (r1 - r0) * bank_h - 0.012
                dz = (1.07 + bank_h * 0.5) - ((r0 + r1) * 0.5) * bank_h
                add_bevel_box(
                    f"Door3D_{wname}_{ci}_{ri}",
                    (wing_w * 0.24, 0.024, dh),
                    (wx + cx_off, -D * 0.5 - 0.016, dz),
                    mat_yellow,
                    bevel_w=0.005,
                    bevel_segs=1,
                    parent=root,
                )
        add_uv_quad(
            f"WingTex_{wname}",
            wing_w,
            bank_h,
            (wx, -D * 0.5 - 0.029, 1.07),
            (0, 0, 0),
            wmat,
            parent=root,
        )

    # 4. Center Interactive Terminal Module (X in [-0.36, +0.36])
    # Dark anthracite console bezel housing screen, barcode scanner, keypad & NFC reader
    add_bevel_box("Terminal_RecessFrame", (0.64, 0.08, 1.02), (0, -D * 0.5 - 0.015, 1.44), mat_anthracite, bevel_w=0.015, parent=root)
    # Angled anti-glare touchscreen display + visor hood
    add_bevel_box("Terminal_ScreenHousing", (0.48, 0.05, 0.46), (0, -D * 0.5 - 0.042, 1.62), mat_anthracite, rot=(math.radians(-6), 0, 0), bevel_w=0.01, parent=root)
    add_uv_quad("Terminal_ScreenUI", 0.42, 0.40, (0, -D * 0.5 - 0.069, 1.62), (math.radians(-6), 0, 0), mat_screen, parent=root)
    add_bevel_box("Terminal_Visor", (0.50, 0.14, 0.022), (0, -D * 0.5 - 0.095, 1.87), mat_anthracite, bevel_w=0.005, parent=root)
    # Recessed optical barcode scanner niche below screen
    add_bevel_box("Scanner_Niche", (0.28, 0.10, 0.18), (-0.12, -D * 0.5 - 0.028, 1.18), mat_anthracite, bevel_w=0.01, parent=root)
    add_bevel_box("Scanner_LensGlow", (0.16, 0.02, 0.05), (-0.12, -D * 0.5 - 0.072, 1.21), mat_scanner_glow, bevel_w=0.004, parent=root)
    # Brushed stainless keypad + contactless NFC pad beside scanner
    add_bevel_box("Terminal_Keypad", (0.18, 0.035, 0.22), (0.15, -D * 0.5 - 0.048, 1.20), mat_stainless, rot=(math.radians(-12), 0, 0), bevel_w=0.006, parent=root)
    # Large XL parcel locker doors beneath the terminal console (Z = 0.18..0.90)
    add_bevel_box("Terminal_LowerLockerL", (0.30, 0.03, 0.68), (-0.16, -D * 0.5 - 0.018, 0.54), mat_yellow, bevel_w=0.008, parent=root)
    add_bevel_box("Terminal_LowerLockerR", (0.30, 0.03, 0.68), (0.16, -D * 0.5 - 0.018, 0.54), mat_yellow, bevel_w=0.008, parent=root)
    add_bevel_box("Terminal_RedTrim", (0.64, 0.03, 0.045), (0, -D * 0.5 - 0.028, 0.91), mat_red, bevel_w=0.005, parent=root)

    # 5. Full-Width Iconic Crimson & Yellow DHL Packstation Header Fascia (Z = 2.00..2.24)
    add_bevel_box("Header_Box", (W + 0.04, D + 0.06, 0.24), (0, -0.02, 2.12), mat_red, bevel_w=0.018, parent=root)
    add_uv_quad("Header_FrontSign", W - 0.04, 0.22, (0, -D * 0.5 - 0.052, 2.12), (0, 0, 0), mat_header, parent=root)
    add_uv_quad("Header_RearSign", W - 0.04, 0.22, (0, D * 0.5 + 0.015, 2.12), (0, 0, math.pi), mat_header, parent=root)

    # 6. Overhanging Dark Anthracite Solar Canopy + Angled Monocrystalline PV Array (Z = 2.24..2.46)
    add_bevel_box("Canopy_Frame", (W + 0.14, 1.18, 0.11), (0, -0.18, 2.28), mat_anthracite, bevel_w=0.02, parent=root)
    # Recessed under-canopy warm LED strip lighting the terminal & lockers
    add_bevel_box("Canopy_LEDStrip", (3.20, 0.06, 0.018), (0, -0.60, 2.222), mat_canopy_led, bevel_w=0.004, parent=root)
    # Two tilted solar PV panels on aluminum standoffs atop the canopy!
    for sx in (-0.94, 0.94):
        # Aluminum support brackets
        add_bevel_box(f"PV_Rail_{sx:.1f}", (1.62, 0.72, 0.05), (sx, -0.12, 2.36), mat_stainless, bevel_w=0.006, parent=root)
        # Tilted glass photovoltaic panel (angled slightly forward for optimal sun catch)
        add_bevel_box(f"PV_Frame_{sx:.1f}", (1.76, 0.96, 0.042), (sx, -0.14, 2.41), mat_anthracite, rot=(math.radians(-7), 0, 0), bevel_w=0.008, parent=root)
        # Top PV silicon cell face (quad normal -Y rotated -97 deg around X -> faces UP +Z tilted forward!)
        add_uv_quad(
            f"PV_Cells_{sx:.1f}",
            1.70,
            0.90,
            (sx, -0.14, 2.435),
            (math.radians(-97), 0, 0),
            mat_solar,
            parent=root,
        )

    # Ground exact flush at Z=0, center X/Y
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    mins, maxs = world_bbox(meshes)
    root.location = Vector((-(mins.x + maxs.x) * 0.5, -(mins.y + maxs.y) * 0.5, -mins.z))
    bpy.context.view_layer.update()

    mins, maxs = world_bbox(meshes)
    sz = maxs - mins
    total_tris = sum(sum(len(p.vertices) - 2 for p in m.data.polygons) for m in meshes)

    out_glb = os.path.join(OUT_BREMEN_DIR, "dhl_packstation.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=84,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
        export_lights=False,
        export_cameras=False,
        export_animations=False,
    )
    sanitize_glb_dangling_textures(out_glb)
    out_mb = os.path.getsize(out_glb) / (1024 * 1024)
    render_verify_preview("dhl_packstation", meshes, extra_cam_angles=True)
    print(f"[OK] dhl_packstation.glb | tris: {total_tris} | size (X,Y,Z Blender): ({sz.x:.2f}, {sz.y:.2f}, {sz.z:.2f})m | {out_mb:.2f} MB")
    return {"path": out_glb, "tris": total_tris, "size": (sz.x, sz.y, sz.z), "mb": out_mb}


# =============================================================================
# 3. OPTIMIZED SCULPTURAL WHITE OVAL HORSE (assets/models/oval-horse.glb)
# =============================================================================
def optimize_oval_horse():
    print("\n=== Optimizing Oval Horse (Untitled.glb -> oval-horse.glb) ===")
    src_glb = os.path.join(OUT_MODELS_DIR, "Untitled.glb")
    out_glb = os.path.join(OUT_MODELS_DIR, "oval-horse.glb")
    if not os.path.exists(src_glb):
        raise FileNotFoundError(f"Missing source horse GLB: {src_glb}")

    bpy.ops.wm.read_homefile(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src_glb)

    # Remove stray rig helper Icosphere (42 verts, no materials, not part of horse)
    for o in list(bpy.data.objects):
        if o.type == "MESH" and ("icosphere" in o.name.lower() or len(o.data.materials) == 0):
            # Clear bone custom shape references first
            for arm in bpy.data.objects:
                if arm.type == "ARMATURE" and arm.pose:
                    for pb in arm.pose.bones:
                        if pb.custom_shape == o:
                            pb.custom_shape = None
            bpy.data.objects.remove(o, do_unlink=True)

    # Keep ONLY Horse|Horse_Idle (drop unused Horse|Horse_Walk to save space)
    arm_obj = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    idle_act = next((a for a in bpy.data.actions if "idle" in a.name.lower()), None)
    for act in list(bpy.data.actions):
        if act != idle_act:
            bpy.data.actions.remove(act, do_unlink=True)
    if arm_obj and idle_act:
        arm_obj.animation_data_create()
        arm_obj.animation_data.action = idle_act
        # Also remove unused NLA tracks except idle
        if arm_obj.animation_data.nla_tracks:
            for tr in list(arm_obj.animation_data.nla_tracks):
                arm_obj.animation_data.nla_tracks.remove(tr)

    # Prune ~490 unused non-deforming helper bones (keeping all 168 weighted bones + their full parent chain!)
    # This preserves 100% of the exact skinning & idle animation while cutting 450+ KB of redundant JSON!
    horse_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if arm_obj:
        weighted_bones = set()
        for m in horse_meshes:
            if m.vertex_groups:
                idx_to_name = {vg.index: vg.name for vg in m.vertex_groups}
                for v in m.data.vertices:
                    for g in v.groups:
                        if g.weight > 0.0005:
                            weighted_bones.add(idx_to_name[g.group])
        keep_bones = set()
        for bname in weighted_bones:
            b = arm_obj.data.bones.get(bname)
            while b is not None:
                keep_bones.add(b.name)
                b = b.parent
        # Also remove unused second UV layer (TEXCOORD_1) to cut Draco payload cleanly
        for m in horse_meshes:
            while len(m.data.uv_layers) > 1:
                m.data.uv_layers.remove(m.data.uv_layers[-1])
        # Delete unreferenced non-deforming bones in Edit Mode
        bpy.context.view_layer.objects.active = arm_obj
        bpy.ops.object.mode_set(mode="EDIT")
        removed_bones = 0
        for eb in list(arm_obj.data.edit_bones):
            if eb.name not in keep_bones:
                arm_obj.data.edit_bones.remove(eb)
                removed_bones += 1
        bpy.ops.object.mode_set(mode="OBJECT")
        # Remove dead vertex groups referencing deleted bones
        for m in horse_meshes:
            for vg in list(m.vertex_groups):
                if vg.name not in keep_bones:
                    m.vertex_groups.remove(vg)
        # Prune fcurves targeting removed bones (Blender 5.3 layered actions API)
        if idle_act and hasattr(idle_act, "layers"):
            for layer in idle_act.layers:
                for strip in layer.strips:
                    for bag in strip.channelbags:
                        for fc in list(bag.fcurves):
                            dp = fc.data_path
                            if dp.startswith('pose.bones["'):
                                bn = dp.split('"', 2)[1]
                                if bn not in keep_bones:
                                    bag.fcurves.remove(fc)
        print(f"  Pruned {removed_bones} unused bones (kept {len(keep_bones)} deforming/hierarchy bones)")

    # Gentle vertex-group-preserving decimation to stay comfortably under 42k tris
    # while keeping exact anatomical silhouette, scale & orientation!
    decimate_targets = {
        "M_Body": 0.68,  # 28,326 -> ~19,250 tris
        "M_Eye": 0.45,   #  3,854 ->  ~1,730 tris
        "M_Hair": 0.70,  # 26,588 -> ~18,600 tris
    }
    before_tris = sum(sum(len(p.vertices) - 2 for p in m.data.polygons) for m in horse_meshes)
    for m in horse_meshes:
        mname = m.data.materials[0].name if m.data.materials else ""
        ratio = decimate_targets.get(mname, 0.72)
        if ratio < 0.99 and len(m.data.polygons) > 600:
            # Place Decimate BEFORE Armature modifier so skinning weights stay clean!
            mod = m.modifiers.new("OptDecimate", "DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            bpy.context.view_layer.objects.active = m
            # Move decimate to index 0 (above ARMATURE) before applying
            while m.modifiers.find(mod.name) > 0:
                bpy.ops.object.modifier_move_up(modifier=mod.name)
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception as e:
                print(f"  warn decimate {m.name}: {e}")
                m.modifiers.remove(mod)

    after_tris = sum(sum(len(p.vertices) - 2 for p in m.data.polygons) for m in horse_meshes)

    # Replace heavy PNG textures with clean sculptural matte-plaster white PBR materials,
    # keeping exact material names (`M_Body`, `M_Eye`, `M_Hair`) and downscaled 512px WebP hair map
    # so `src/world/projection.js` stays 100% drop-in compatible!
    hair_img = None
    for mat in bpy.data.materials:
        if mat.name == "M_Hair" and mat.use_nodes:
            for n in mat.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image:
                    hair_img = n.image
                    break

    if hair_img is not None:
        if hair_img.size[0] > 512 or hair_img.size[1] > 512:
            hair_img.scale(512, 512)
        hair_img.pack()

    for mat in bpy.data.materials:
        if not mat.use_nodes:
            mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        if mat.name == "M_Body":
            # Sculptural matte-plaster white (matching projection.js #F4F3EC)
            bsdf.inputs["Base Color"].default_value = srgb_to_linear(0xF4F3EC)
            bsdf.inputs["Roughness"].default_value = 0.56
            bsdf.inputs["Metallic"].default_value = 0.02
            if hasattr(mat, "use_backface_culling"):
                mat.use_backface_culling = False
        elif mat.name == "M_Eye":
            # Crisp dark obsidian eye
            bsdf.inputs["Base Color"].default_value = srgb_to_linear(0x111513)
            bsdf.inputs["Roughness"].default_value = 0.22
            bsdf.inputs["Metallic"].default_value = 0.06
        elif mat.name == "M_Hair":
            # Off-white sculptural mane & tail keeping hair map for alphaMap compatibility
            bsdf.inputs["Base Color"].default_value = srgb_to_linear(0xE2E3DA)
            bsdf.inputs["Roughness"].default_value = 0.84
            bsdf.inputs["Metallic"].default_value = 0.0
            if hasattr(mat, "use_backface_culling"):
                mat.use_backface_culling = False
            if hair_img is not None:
                tex = nt.nodes.new("ShaderNodeTexImage")
                tex.image = hair_img
                nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
                nt.links.new(tex.outputs["Color"], bsdf.inputs["Alpha"])
                if hasattr(mat, "blend_method"):
                    mat.blend_method = "CLIP"
                if hasattr(mat, "alpha_threshold"):
                    mat.alpha_threshold = 0.45

    # Purge unused bloated 2K PNG images (Image_0 body 4.2 MB, Image_1 eye 0.67 MB)
    for img in list(bpy.data.images):
        if img != hair_img and img.users == 0:
            bpy.data.images.remove(img)

    bpy.context.view_layer.update()
    mins, maxs = world_bbox(horse_meshes)
    sz = maxs - mins

    # Export with Draco level 6 + WebP + compact idle animation sampling (drops 12.8 MB -> <0.7 MB!)
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=78,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
        export_skins=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_force_sampling=True,
        export_frame_step=18,
        export_optimize_animation_size=True,
        export_optimize_animation_keep_anim_armature=False,
        export_lights=False,
        export_cameras=False,
    )
    sanitize_glb_dangling_textures(out_glb)
    out_mb = os.path.getsize(out_glb) / (1024 * 1024)
    render_verify_preview("oval_horse", horse_meshes, extra_cam_angles=False)
    print(
        f"[OK] oval-horse.glb | tris: {before_tris} -> {after_tris} | "
        f"size (X,Y,Z Blender): ({sz.x:.2f}, {sz.y:.2f}, {sz.z:.2f})m | {out_mb:.2f} MB"
    )
    return {"path": out_glb, "tris": after_tris, "size": (sz.x, sz.y, sz.z), "mb": out_mb}


def main():
    results = {}
    if not ONLY_HERO or "bus" in ONLY_HERO:
        results["bus_bsag"] = build_bsag_bus()
    if not ONLY_HERO or "dhl" in ONLY_HERO:
        results["dhl_packstation"] = build_dhl_packstation()
    if not ONLY_HERO or "horse" in ONLY_HERO:
        results["oval_horse"] = optimize_oval_horse()

    print("\n=== HERO PROPS BUILD SUMMARY ===")
    for k, v in results.items():
        s = v["size"]
        print(f"  {k:18s}: {v['mb']:.2f} MB | {v['tris']:6d} tris | Blender bbox ({s[0]:.2f}, {s[1]:.2f}, {s[2]:.2f})m")


if __name__ == "__main__":
    main()
