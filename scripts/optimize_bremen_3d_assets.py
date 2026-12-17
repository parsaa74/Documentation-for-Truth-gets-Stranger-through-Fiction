"""
Normalize, decimate, ground, orient, texture-optimize (max 512px WebP), and export
the downloaded BlenderKit 3D models into `assets/models/bremen2026/*.glb`.
Also renders a visual contact sheet (camera from Blender front-right = Three.js +Z/+X)
so front-facing orientation and material quality can be verified at a glance.

Run via:
    blender --background --python scripts/optimize_bremen_3d_assets.py
"""

import json
import math
import os
import struct
import bpy
from mathutils import Vector, Matrix

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
STAGE_DIR = "/tmp/bremen_bk_raw"
OUT_DIR = os.path.join(REPO_ROOT, "assets", "models", "bremen2026")
VERIFY_DIR = os.environ.get("ASSET_VERIFY_DIR", "/tmp/bremen_asset_verify")
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(VERIFY_DIR, exist_ok=True)

# Convention: Blender -Y == Three.js +Z (forward). Camera in preview sits at (+X, -Y, +Z).
YAW_OVERRIDES_DEG = {
    "park_bench": 180.0,
}
ONLY_KEYS = {k.strip() for k in os.environ.get("ONLY_KEYS", "").split(",") if k.strip()}

# Gentle upper poly cap ONLY for ultra-dense meshes (never tears low/mid-poly cars or props!)
TARGET_FACES = {
    "vehicle": 140000,
    "bike": 90000,
    "prop": 60000,
    "animal": 55000,
}

MAX_TEX_PX = 512


def sanitize_glb_dangling_textures(glb_path):
    """Strip any glTF texture slots missing both `source` and `EXT_texture_webp.source`."""
    with open(glb_path, "rb") as f:
        data = f.read()
    magic, version, total_len = struct.unpack_from("<III", data, 0)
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
    # Also remove empty extensions dicts and give fallback valid source only if still unreferenced
    # Better: rebuild textures list and remap remaining valid indices!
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


def simplify_blend_pbr_materials_for_gltf(key):
    """Ensure .blend materials using Blender-only ColorRamp/Mix/Math chains export cleanly to glTF PBR."""
    if key != "park_bench":
        return
    for mat in bpy.data.materials:
        if not mat.use_nodes or not mat.node_tree:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if not bsdf or not out:
            continue

        # Capture existing Mapping / Texture Coordinate and images before rebuilding clean glTF-native links
        imgs = {}
        mapping_scale = (1.0, 1.0, 1.0)
        for n in nt.nodes:
            if n.type == "MAPPING":
                mapping_scale = tuple(n.inputs["Scale"].default_value)
            elif n.type == "TEX_IMAGE" and n.image:
                iname = n.image.name.lower()
                if "base" in iname or "color" in iname or "albedo" in iname:
                    imgs["base"] = n.image
                elif "nrm" in iname or "norm" in iname:
                    imgs["normal"] = n.image
                elif "rgh" in iname or "rough" in iname:
                    imgs["rough"] = n.image

        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        tc = nt.nodes.new("ShaderNodeTexCoord")
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = mapping_scale
        nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

        mname = mat.name.lower()
        if "wood" in mname:
            bsdf.inputs["Metallic"].default_value = 0.0
            bsdf.inputs["Roughness"].default_value = 0.72
            if "base" in imgs:
                tex = nt.nodes.new("ShaderNodeTexImage")
                tex.image = imgs["base"]
                nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])
                nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
            else:
                bsdf.inputs["Base Color"].default_value = (0.24, 0.14, 0.08, 1.0)
            if "rough" in imgs:
                rtex = nt.nodes.new("ShaderNodeTexImage")
                rtex.image = imgs["rough"]
                imgs["rough"].colorspace_settings.name = "Non-Color"
                nt.links.new(mp.outputs["Vector"], rtex.inputs["Vector"])
                nt.links.new(rtex.outputs["Color"], bsdf.inputs["Roughness"])
            if "normal" in imgs:
                ntex = nt.nodes.new("ShaderNodeTexImage")
                ntex.image = imgs["normal"]
                imgs["normal"].colorspace_settings.name = "Non-Color"
                nmap = nt.nodes.new("ShaderNodeNormalMap")
                nmap.inputs["Strength"].default_value = 0.7
                nt.links.new(mp.outputs["Vector"], ntex.inputs["Vector"])
                nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
                nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
        elif "brass" in mname:
            bsdf.inputs["Base Color"].default_value = (0.42, 0.31, 0.14, 1.0)
            bsdf.inputs["Metallic"].default_value = 0.85
            bsdf.inputs["Roughness"].default_value = 0.36
        else:
            # Cast-iron bench side frames (dark anthracite weathered iron)
            bsdf.inputs["Base Color"].default_value = (0.048, 0.056, 0.052, 1.0)
            bsdf.inputs["Metallic"].default_value = 0.78
            bsdf.inputs["Roughness"].default_value = 0.44
            if "rough" in imgs:
                rtex = nt.nodes.new("ShaderNodeTexImage")
                rtex.image = imgs["rough"]
                imgs["rough"].colorspace_settings.name = "Non-Color"
                nt.links.new(mp.outputs["Vector"], rtex.inputs["Vector"])
                nt.links.new(rtex.outputs["Color"], bsdf.inputs["Roughness"])
            if "normal" in imgs:
                ntex = nt.nodes.new("ShaderNodeTexImage")
                ntex.image = imgs["normal"]
                imgs["normal"].colorspace_settings.name = "Non-Color"
                nmap = nt.nodes.new("ShaderNodeNormalMap")
                nmap.inputs["Strength"].default_value = 0.55
                nt.links.new(mp.outputs["Vector"], ntex.inputs["Vector"])
                nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
                nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])


def process_asset(entry):
    key = entry["key"]
    raw_path = entry["rawPath"]
    cat = entry["category"]
    target_dim = float(entry["targetLengthM"])

    bpy.ops.wm.read_homefile(use_empty=True)
    if not os.path.exists(raw_path):
        print(f"[SKIP] missing {raw_path}")
        return None

    try:
        if raw_path.lower().endswith(".blend"):
            bpy.ops.wm.open_mainfile(filepath=raw_path)
            simplify_blend_pbr_materials_for_gltf(key)
        else:
            bpy.ops.import_scene.gltf(filepath=raw_path)
    except Exception as e:
        print(f"[ERR] import {key}: {e}")
        return None

    # Remove non-mesh helper cameras/lights imported with the file
    for o in list(bpy.data.objects):
        if o.type in ("CAMERA", "LIGHT", "SPEAKER"):
            bpy.data.objects.remove(o, do_unlink=True)

    # Filter out giant studio backdrop planes/floors AND stray rig helper meshes (e.g. Icosphere on dog)
    meshes = [o for o in bpy.data.objects if o.type == "MESH" and len(o.data.vertices) > 0]
    for m in list(meshes):
        mn = m.name.lower()
        dims = m.dimensions
        is_backdrop = any(k in mn for k in ("plane", "floor", "ground", "backdrop", "studio", "shadow")) and (
            dims.z < 0.05 and max(dims.x, dims.y) > 4.0
        )
        is_dog_helper = key == "dog_shepherd" and ("icosphere" in mn or len(m.data.vertices) == 42)
        if is_backdrop or is_dog_helper:
            bpy.data.objects.remove(m, do_unlink=True)
            meshes.remove(m)

    # For posed static animals (e.g. dog_shepherd), bake armature pose into mesh so grounding is exact
    if cat == "animal":
        for m in list(meshes):
            for mod in list(m.modifiers):
                if mod.type == "ARMATURE":
                    bpy.context.view_layer.objects.active = m
                    try:
                        bpy.ops.object.modifier_apply(modifier=mod.name)
                    except Exception:
                        pass
        for o in list(bpy.data.objects):
            if o.type == "ARMATURE":
                for ch in list(o.children):
                    mw = ch.matrix_world.copy()
                    ch.parent = None
                    ch.matrix_world = mw
                bpy.data.objects.remove(o, do_unlink=True)

    if not meshes:
        print(f"[ERR] no meshes in {key}")
        return None

    # Reparent all top-level objects under a clean single root Empty so normalization is exact
    root = bpy.data.objects.new(f"Root_{key}", None)
    bpy.context.collection.objects.link(root)
    for o in list(bpy.data.objects):
        if o is not root and o.parent is None:
            o.parent = root

    bpy.context.view_layer.update()
    mins, maxs = world_bbox(meshes)
    size = maxs - mins

    # Orient long horizontal axis along Blender Y (== Three.js Z forward!) for vehicles, bikes & animals;
    # for benches keep seat width along Blender X (== Three.js X) so seat faces forward (+Z / -Y).
    yaw_deg = YAW_OVERRIDES_DEG.get(key, 0.0)
    if cat in ("vehicle", "bike", "animal") and size.x > size.y * 1.15:
        yaw_deg += 90.0
    elif key == "park_bench" and size.y > size.x * 1.15:
        yaw_deg += 90.0

    root.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
    bpy.context.view_layer.update()

    mins, maxs = world_bbox(meshes)
    size = maxs - mins

    # Scale cleanly to real-world metric dimension (length along Y for vehicles/bikes/dog, height along Z for upright props, width along X for bench)
    if key in ("ev_charger", "trash_bin"):
        cur_dim = max(size.z, 1e-4)
    elif key == "park_bench":
        cur_dim = max(size.x, 1e-4)
    else:
        cur_dim = max(size.y, size.x, 1e-4)
    scale_f = target_dim / cur_dim
    root.scale = (scale_f, scale_f, scale_f)
    bpy.context.view_layer.update()

    # Center horizontally (X=0, Y=0) and ground flush at Z=0
    mins, maxs = world_bbox(meshes)
    center_xy = Vector(((mins.x + maxs.x) * 0.5, (mins.y + maxs.y) * 0.5, mins.z))
    root.location = -center_xy
    bpy.context.view_layer.update()

    # Decimate heavy meshes proportionally to keep total triangle budget fast for WebGPU/WebGL2!
    total_polys = sum(len(m.data.polygons) for m in meshes)
    budget = 18000 if key == "park_bench" else TARGET_FACES.get(cat, 14000)
    if total_polys > budget * 1.15:
        ratio = max(0.06, min(0.95, budget / total_polys))
        for m in meshes:
            n_poly = len(m.data.polygons)
            if n_poly < 350:
                continue
            # Preserve silhouette on low-poly detail parts, decimate dense sub-meshes cleanly
            local_ratio = max(ratio, 350.0 / n_poly)
            mod = m.modifiers.new("WebOptDecimate", "DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = local_ratio
            mod.use_collapse_triangulate = False
            bpy.context.view_layer.objects.active = m
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception:
                m.modifiers.remove(mod)

    new_polys = sum(len(m.data.polygons) for m in meshes)

    # Downscale oversized embedded textures to MAX_TEX_PX (keeps GLB ~0.4-1.5 MB!)
    for img in bpy.data.images:
        if img.size[0] > MAX_TEX_PX or img.size[1] > MAX_TEX_PX:
            scale_t = MAX_TEX_PX / max(img.size[0], img.size[1])
            nw = max(64, int(round(img.size[0] * scale_t)))
            nh = max(64, int(round(img.size[1] * scale_t)))
            try:
                img.scale(nw, nh)
                img.pack()
            except Exception:
                pass

    # Export showroom-smooth Draco + WebP GLB (decoded natively by local vendor/draco/ in Three.js!)
    out_glb = os.path.join(OUT_DIR, f"{key}.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=80,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
        export_lights=False,
        export_cameras=False,
        export_animations=False,
    )
    # Guard against a Blender 5.3 WebP exporter quirk that leaves sourceless texture entries
    sanitize_glb_dangling_textures(out_glb)
    out_mb = os.path.getsize(out_glb) / (1024 * 1024)

    # Render quick EEVEE 3/4 preview from Blender (+X, -Y, +Z) = Three.js front-right!
    # Also add a tiny bright red arrow cone pointing along Blender -Y (Three.js +Z forward) so we see forward instantly!
    bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=0.14, depth=0.45, location=(0, -(maxs.y - mins.y) * 0.58 - 0.35, 0.16), rotation=(math.radians(90), 0, 0))
    arrow = bpy.context.active_object
    arrow_mat = bpy.data.materials.new("FwdArrowMat")
    arrow_mat.diffuse_color = (1.0, 0.15, 0.1, 1.0)
    arrow.data.materials.append(arrow_mat)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 420
    scene.render.resolution_y = 320
    scene.render.image_settings.file_format = "PNG"
    scene.world = scene.world or bpy.data.worlds.new("W")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.36, 0.42, 0.48, 1.0)
        bg.inputs[1].default_value = 1.1

    # Add crisp studio sun key light
    sun_d = bpy.data.lights.new("SunKey", "SUN")
    sun_d.energy = 3.2
    sun_o = bpy.data.objects.new("SunKey", sun_d)
    sun_o.rotation_euler = (math.radians(52), math.radians(15), math.radians(-35))
    scene.collection.objects.link(sun_o)

    mins2, maxs2 = world_bbox(meshes)
    sz2 = maxs2 - mins2
    rad = max(sz2.x, sz2.y, sz2.z)
    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 45
    cam_o = bpy.data.objects.new("Cam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o
    cam_loc = Vector((rad * 1.15, -rad * 1.25, rad * 0.62))
    cam_tgt = Vector((0.0, 0.0, sz2.z * 0.46))
    cam_o.location = cam_loc
    cam_o.rotation_euler = (cam_tgt - cam_loc).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(VERIFY_DIR, f"{key}.png")
    bpy.ops.render.render(write_still=True)

    print(
        f"[OK] {key:18s} | polys: {total_polys:7d} -> {new_polys:6d} | "
        f"size: ({sz2.x:.2f}, {sz2.y:.2f}, {sz2.z:.2f})m | {out_mb:.2f} MB"
    )
    return {
        "key": key,
        "polysBefore": total_polys,
        "polysAfter": new_polys,
        "sizeM": [round(sz2.x, 2), round(sz2.y, 2), round(sz2.z, 2)],
        "outMB": round(out_mb, 2),
    }


with open(os.path.join(STAGE_DIR, "manifest.json")) as f:
    manifest = json.load(f)

summary = []
for entry in manifest:
    if ONLY_KEYS and entry["key"] not in ONLY_KEYS:
        continue
    r = process_asset(entry)
    if r:
        summary.append(r)

print("\n=== OPTIMIZATION SUMMARY ===")
total_mb = sum(s["outMB"] for s in summary)
print(f"Exported {len(summary)} GLBs, total size: {total_mb:.2f} MB")
