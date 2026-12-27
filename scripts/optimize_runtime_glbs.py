"""
In-place real-time WebGPU/WebGL2 optimization for existing normalized GLB assets in
`assets/models/bremen2026/*.glb` and `assets/models/oval-horse.glb`.

Preserves exact metric scale, grounding, orientation, PBR textures, and animated wheel
hierarchies (`BusWheel_*` on `bus_bsag.glb` and front/rear wheel parts on `bike_ebike.glb`),
while dramatically reducing triangle count, deduplicating redundant PBR materials, joining
static sub-meshes to minimize draw calls, and guaranteeing valid UV layers.

Run via:
    blender --background --python scripts/optimize_runtime_glbs.py
"""

import json
import math
import os
import struct
import bpy
from mathutils import Matrix, Vector

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BREMEN_DIR = os.path.join(REPO_ROOT, "assets", "models", "bremen2026")
MODELS_DIR = os.path.join(REPO_ROOT, "assets", "models")

# Target triangle budgets tuned for smooth 60 FPS open-world rendering
ASSET_SPECS = [
    {"path": os.path.join(BREMEN_DIR, "car_mercedes_eqs.glb"), "target_tris": 18000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "car_audi_etron_gt.glb"), "target_tris": 18000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "car_audi_q3.glb"), "target_tris": 16000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "car_bmw_m4.glb"), "target_tris": 20000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "car_tesla_x.glb"), "target_tris": 16000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "bike_cargo.glb"), "target_tris": 12000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "bike_ebike.glb"), "target_tris": 24000, "mode": "ebike_wheels"},
    {"path": os.path.join(BREMEN_DIR, "bike_city.glb"), "target_tris": 8000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "escooter.glb"), "target_tris": 6000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "ev_charger.glb"), "target_tris": 5000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "dhl_packstation.glb"), "target_tris": 5000, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "bus_bsag.glb"), "target_tris": 14000, "mode": "bus_wheels"},
    {"path": os.path.join(BREMEN_DIR, "park_bench.glb"), "target_tris": 3200, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "trash_bin.glb"), "target_tris": 1800, "mode": "join_all"},
    {"path": os.path.join(BREMEN_DIR, "dog_shepherd.glb"), "target_tris": 9000, "mode": "join_all"},
    {"path": os.path.join(MODELS_DIR, "oval-horse.glb"), "target_tris": 7500, "mode": "skinned_keep_rig"},
]

BUS_WHEEL_GROUPS = (
    "BusWheel_FL",
    "BusWheel_FR",
    "BusWheel_ML",
    "BusWheel_MR",
    "BusWheel_RL",
    "BusWheel_RR",
)

EBIKE_FRONT_WHEEL_NAMES = {
    "Circle.002", "Circle002",
    "Circle.003", "Circle003",
    "Circle.004", "Circle004",
    "Circle.005", "Circle005",
    "Plane.004", "Plane004",
}

EBIKE_REAR_WHEEL_NAMES = {
    "Circle.007", "Circle007",
    "Circle.008", "Circle008",
    "Circle.009", "Circle009",
    "Circle.010", "Circle010",
    "Plane.001", "Plane001",
}

PROTECTED_MAT_NAMES = {
    "Bus_HeadlightLED",
    "Bus_TaillightLED",
    "Bus_CabinGlow",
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
    out = (
        struct.pack("<III", magic, version, new_total)
        + struct.pack("<II", len(new_json), json_type)
        + new_json
        + bin_rest
    )
    with open(glb_path, "wb") as f:
        f.write(out)


def count_tris(meshes):
    total = 0
    for m in meshes:
        if not m.data:
            continue
        for p in m.data.polygons:
            total += max(1, len(p.vertices) - 2)
    return total


def material_signature(mat):
    """Build a conservative fingerprint so identical/duplicate PBR materials merge cleanly."""
    if mat is None:
        return ("NONE",)
    if mat.name in PROTECTED_MAT_NAMES:
        return ("PROTECTED", mat.name)
    if not mat.use_nodes or not mat.node_tree:
        dc = tuple(round(c, 2) for c in mat.diffuse_color)
        return ("SIMPLE", dc, round(mat.roughness, 2), round(mat.metallic, 2))

    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        return ("CUSTOM", mat.name)

    def inp_val(name, default):
        inp = bsdf.inputs.get(name)
        if inp is None:
            return default
        if inp.is_linked:
            src = inp.links[0].from_node
            if src.type == "TEX_IMAGE" and src.image:
                return ("IMG", src.image.name)
            return ("LINK", src.type, src.name)
        val = inp.default_value
        if hasattr(val, "__len__"):
            return tuple(round(float(x), 2) for x in val)
        return round(float(val), 2)

    img_keys = tuple(
        sorted(
            (n.image.name, n.image.colorspace_settings.name)
            for n in mat.node_tree.nodes
            if n.type == "TEX_IMAGE" and n.image
        )
    )
    blend = getattr(mat, "blend_method", "OPAQUE")
    return (
        "PBR",
        blend,
        bool(mat.use_backface_culling),
        inp_val("Base Color", (1, 1, 1, 1)),
        inp_val("Metallic", 0.0),
        inp_val("Roughness", 0.5),
        inp_val("Alpha", 1.0),
        inp_val("Emission Color", (0, 0, 0, 1)),
        inp_val("Emission Strength", 0.0),
        img_keys,
    )


def deduplicate_materials(meshes):
    """Merge duplicate PBR materials so joined meshes emit far fewer glTF primitives/draw calls."""
    sig_to_mat = {}
    replaced = 0
    for obj in meshes:
        if not obj.data or not obj.data.materials:
            continue
        for i, mat in enumerate(obj.data.materials):
            if mat is None:
                continue
            sig = material_signature(mat)
            if sig in sig_to_mat:
                if obj.data.materials[i] != sig_to_mat[sig]:
                    obj.data.materials[i] = sig_to_mat[sig]
                    replaced += 1
            else:
                sig_to_mat[sig] = mat
    return replaced


def ensure_uv_layers(meshes):
    """Ensure every mesh has a UV layer so joining never drops UVs and Three.js TSL never warns."""
    for obj in meshes:
        me = obj.data
        if not me or len(me.vertices) == 0:
            continue
        if not me.uv_layers:
            me.uv_layers.new(name="UVMap")
        elif me.uv_layers[0].name != "UVMap":
            # Normalize primary UV layer name so bpy.ops.object.join aligns UV channels cleanly!
            me.uv_layers[0].name = "UVMap"


def join_mesh_list(mesh_objs, target_name, parent=None, preserve_world_origin=None):
    """Join a list of mesh objects into one clean mesh while keeping exact world transform."""
    valid = [o for o in mesh_objs if o and o.name in bpy.data.objects and o.type == "MESH" and len(o.data.vertices) > 0]
    if not valid:
        return None

    # Bake world transforms into vertices by unparenting cleanly first
    bpy.ops.object.select_all(action="DESELECT")
    for o in valid:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw

    if len(valid) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for o in valid:
            o.select_set(True)
        bpy.context.view_layer.objects.active = valid[0]
        bpy.ops.object.join()
        joined = bpy.context.view_layer.objects.active
    else:
        joined = valid[0]

    joined.name = target_name
    if preserve_world_origin is not None:
        # Re-center object origin to exact world pivot (critical for spinning wheels!)
        orig = Vector(preserve_world_origin)
        mw = joined.matrix_world.copy()
        delta_mat = Matrix.Translation(-orig) @ mw
        joined.data.transform(delta_mat)
        joined.matrix_world = Matrix.Translation(orig)
    else:
        # Apply transform so origin sits at world (0,0,0) with identity rot/scale
        mw = joined.matrix_world.copy()
        joined.data.transform(mw)
        joined.matrix_world = Matrix.Identity(4)

    if parent is not None:
        mw = joined.matrix_world.copy()
        joined.parent = parent
        joined.matrix_world = mw

    return joined


def decimate_meshes(meshes, target_tris, keep_uv_delimit=True):
    """Proportional collapse decimation with UV-preservation & silhouette protection."""
    before = count_tris(meshes)
    if before <= target_tris * 1.08:
        return before, before

    ratio = max(0.08, min(0.95, target_tris / max(1, before)))
    for m in meshes:
        if not m or m.name not in bpy.data.objects or not m.data:
            continue
        t_count = count_tris([m])
        is_tiny_hardware = any(k in m.name.lower() for k in ("bolt", "nut", "screw"))
        min_keep = 48.0 if is_tiny_hardware else 220.0
        if t_count < min_keep * 1.2:
            continue
        local_ratio = max(0.06 if is_tiny_hardware else ratio, min_keep / t_count)
        if local_ratio >= 0.96:
            continue
        mod = m.modifiers.new("RuntimeOptDecimate", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = local_ratio
        mod.use_collapse_triangulate = False
        if keep_uv_delimit and not is_tiny_hardware and hasattr(mod, "delimit"):
            mod.delimit = {"UV", "MATERIAL"}
        bpy.context.view_layer.objects.active = m
        try:
            bpy.ops.object.modifier_apply(modifier=mod.name)
        except Exception:
            try:
                m.modifiers.remove(mod)
            except Exception:
                pass
    after = count_tris(meshes)
    return before, after


def remove_empty_orphans():
    for obj in list(bpy.data.objects):
        if obj.type == "EMPTY" and len(obj.children) == 0:
            bpy.data.objects.remove(obj, do_unlink=True)


def collect_subtree_meshes(root_obj):
    out = []
    stack = [root_obj]
    while stack:
        cur = stack.pop()
        if cur.type == "MESH":
            out.append(cur)
        stack.extend(cur.children)
    return out


def optimize_glb(spec):
    glb_path = spec["path"]
    target_tris = spec["target_tris"]
    mode = spec["mode"]
    name = os.path.basename(glb_path)

    if not os.path.exists(glb_path):
        print(f"[SKIP] missing {name}")
        return

    size_before_kb = os.path.getsize(glb_path) / 1024.0
    bpy.ops.wm.read_homefile(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    bpy.context.view_layer.update()

    # Remove non-mesh helpers if any
    for o in list(bpy.data.objects):
        if o.type in ("CAMERA", "LIGHT", "SPEAKER"):
            bpy.data.objects.remove(o, do_unlink=True)

    meshes = [o for o in bpy.data.objects if o.type == "MESH" and len(o.data.vertices) > 0]
    meshes_before = len(meshes)
    tris_before = count_tris(meshes)

    ensure_uv_layers(meshes)
    deduped = deduplicate_materials(meshes)

    if mode == "ebike_wheels":
        # Restore realistic dark matte rubber & brushed steel PBR on uncolored source materials
        for mat in bpy.data.materials:
            if not mat.use_nodes or not mat.node_tree:
                continue
            bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if not bsdf or bsdf.inputs["Base Color"].is_linked:
                continue
            mn = mat.name.lower()
            if "tire" in mn or "black rubber" in mn:
                bsdf.inputs["Base Color"].default_value = (0.045, 0.048, 0.052, 1.0)
                bsdf.inputs["Roughness"].default_value = 0.86
                bsdf.inputs["Metallic"].default_value = 0.0
            elif mn == "steel":
                bsdf.inputs["Base Color"].default_value = (0.58, 0.62, 0.66, 1.0)
                bsdf.inputs["Metallic"].default_value = 0.85
                bsdf.inputs["Roughness"].default_value = 0.30

    # Decimate per sub-mesh BEFORE joining so tiny/thin silhouette parts never collapse
    decimate_meshes(meshes, target_tris)

    # Join static sub-meshes to minimize draw calls while keeping animated wheel pivots intact
    final_meshes = []

    if mode == "bus_wheels":
        wheel_mesh_set = set()
        wheel_origins = {}
        wheel_lists = {}
        for wname in BUS_WHEEL_GROUPS:
            wobj = bpy.data.objects.get(wname)
            if wobj is not None:
                wheel_origins[wname] = wobj.matrix_world.translation.copy()
                wmeshes = collect_subtree_meshes(wobj)
                wheel_lists[wname] = wmeshes
                wheel_mesh_set.update(wmeshes)
        body_meshes = [m for m in meshes if m not in wheel_mesh_set]

        # Join body into 1 mesh, and each wheel into 1 mesh at exact hub origin
        body_joined = join_mesh_list(body_meshes, "Bus_Body")
        if body_joined:
            final_meshes.append(body_joined)
        for wname, wmeshes in wheel_lists.items():
            # Remove old wheel empty first after grabbing meshes
            old_empty = bpy.data.objects.get(wname)
            if old_empty and old_empty.type == "EMPTY":
                old_empty.name = f"{wname}_old_empty"
            wj = join_mesh_list(wmeshes, wname, preserve_world_origin=wheel_origins[wname])
            if wj:
                final_meshes.append(wj)
        # Clean leftover empties
        for o in list(bpy.data.objects):
            if o.type == "EMPTY":
                bpy.data.objects.remove(o, do_unlink=True)

    elif mode == "ebike_wheels":
        # Preserve `Electric Bicycle` parent and front/rear wheel sub-objects named
        # `Circle.002` & `Circle.007` so `src/world/bicycle.js::setupWheelPivots` works unchanged!
        front_meshes = [m for m in meshes if m.name in EBIKE_FRONT_WHEEL_NAMES]
        rear_meshes = [m for m in meshes if m.name in EBIKE_REAR_WHEEL_NAMES]
        wheel_set = set(front_meshes) | set(rear_meshes)
        frame_meshes = [m for m in meshes if m not in wheel_set]

        ebike_parent = bpy.data.objects.new("Electric Bicycle", None)
        bpy.context.collection.objects.link(ebike_parent)

        frame_j = join_mesh_list(frame_meshes, "Bike_Frame", parent=ebike_parent)
        front_j = join_mesh_list(front_meshes, "Circle.002", parent=ebike_parent)
        rear_j = join_mesh_list(rear_meshes, "Circle.007", parent=ebike_parent)
        for m in (frame_j, front_j, rear_j):
            if m:
                final_meshes.append(m)
        for o in list(bpy.data.objects):
            if o.type == "EMPTY" and o != ebike_parent:
                bpy.data.objects.remove(o, do_unlink=True)

    elif mode == "skinned_keep_rig":
        # Preserve armature, vertex groups, and animations; decimate each mesh in-place
        final_meshes = list(meshes)

    else:
        joined = join_mesh_list(meshes, os.path.splitext(name)[0])
        if joined:
            final_meshes.append(joined)
        for o in list(bpy.data.objects):
            if o.type == "EMPTY":
                bpy.data.objects.remove(o, do_unlink=True)

    # Measure final triangle count after joining
    tris_after = count_tris(final_meshes)

    # Clean unused material slots on each mesh
    for m in final_meshes:
        bpy.ops.object.select_all(action="DESELECT")
        m.select_set(True)
        bpy.context.view_layer.objects.active = m
        try:
            bpy.ops.object.material_slot_remove_unused()
        except Exception:
            pass

    # Cap embedded texture resolution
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

    # Export optimized Draco + WebP GLB
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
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
        export_animations=(mode == "skinned_keep_rig"),
    )
    sanitize_glb_dangling_textures(glb_path)
    size_after_kb = os.path.getsize(glb_path) / 1024.0
    prims_after = sum(max(1, len(m.data.materials)) for m in final_meshes)
    print(
        f"[OPT] {name:24s} | meshes: {meshes_before:3d} -> {len(final_meshes):2d} (prims~{prims_after:2d}, dedup={deduped:3d}) | "
        f"tris: {tris_before:7d} -> {tris_after:6d} | size: {size_before_kb:6.0f}KB -> {size_after_kb:5.0f}KB"
    )


def main():
    only = {k.strip() for k in os.environ.get("ONLY_FILES", "").split(",") if k.strip()}
    for spec in ASSET_SPECS:
        if only and os.path.basename(spec["path"]) not in only:
            continue
        optimize_glb(spec)
    print("Done optimizing runtime GLBs.")


if __name__ == "__main__":
    main()
