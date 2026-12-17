"""
Generate 5 distinct, photorealistic, rigged & animated 2026 Bremen NPC GLBs
(`assets/models/npcs/npc_{maren,hannes,lina,tarek,svenja}.glb`) directly from
`assets/models/character/visitor.blend`.

Preserves real MakeHuman/MPFB2 PBR face/skin/eye/fabric textures and real skeletal
animations (`Idle`, `Walk`, `Run`, `LookAround`), while giving each Bremen local a
unique silhouette, wardrobe re-color/material, hair/helmet/cap/backpack, and Draco+WebP
compression (~0.9-1.3 MB per character).

Run via:
    blender --background --python scripts/generate_bremen_npcs.py
"""

import math
import os
import bpy
import bmesh
import numpy as np
from mathutils import Vector

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC_BLEND = os.path.join(REPO_ROOT, "assets", "models", "character", "visitor.blend")
OUT_DIR = os.path.join(REPO_ROOT, "assets", "models", "npcs")
VERIFY_DIR = os.environ.get("NPC_VERIFY_DIR", "/tmp/bremen_npc_verify")
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(VERIFY_DIR, exist_ok=True)

KEEP_ACTIONS = {"Idle", "Walk", "Run", "LookAround"}


def recolor_image_pixels(img, fn):
    """Apply vectorized pixel transform fn(rgba_float32_HxWx4) -> rgba, save PNG, reload & repack."""
    w, h = img.size[0], img.size[1]
    if w == 0 or h == 0:
        return
    # Downscale to max 512px for lean web GLBs
    if max(w, h) > 512:
        sc = 512.0 / max(w, h)
        w, h = max(64, int(round(w * sc))), max(64, int(round(h * sc)))
        img.scale(w, h)
    arr = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    rgba = arr.reshape((h, w, 4))
    out = np.clip(fn(rgba), 0.0, 1.0).astype(np.float32)

    # Create fresh image from transformed pixels, save PNG, reload & pack so Blender 5.3
    # headless EEVEE and glTF exporter reliably embed the modified texture bytes.
    tmp = os.path.join(VERIFY_DIR, f"_tmp_{img.name.replace('/', '_')}.png")
    fresh = bpy.data.images.new(name=f"_tmp_{img.name}", width=w, height=h, alpha=True)
    fresh.pixels.foreach_set(out.ravel())
    fresh.filepath_raw = tmp
    fresh.file_format = "PNG"
    fresh.save()
    bpy.data.images.remove(fresh)

    reloaded = bpy.data.images.load(tmp, check_existing=False)
    reloaded.colorspace_settings.name = img.colorspace_settings.name
    reloaded.pack()
    # Swap every shader Image Texture node referencing `img` to `reloaded`
    for mat in bpy.data.materials:
        if mat.use_nodes and mat.node_tree:
            for node in mat.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image == img:
                    node.image = reloaded
    bpy.data.images.remove(img)


def make_recolored_copy(src_img, suffix, fn):
    """Create a brand-new packed recolored image copy from `src_img` without mutating `src_img`."""
    w, h = src_img.size[0], src_img.size[1]
    if w == 0 or h == 0:
        return src_img
    arr = np.empty(w * h * 4, dtype=np.float32)
    src_img.pixels.foreach_get(arr)
    rgba = arr.reshape((h, w, 4))
    out = np.clip(fn(rgba), 0.0, 1.0).astype(np.float32)
    tmp = os.path.join(VERIFY_DIR, f"_tmp_{suffix}.png")
    fresh = bpy.data.images.new(name=f"_tmp_{suffix}", width=w, height=h, alpha=True)
    fresh.pixels.foreach_set(out.ravel())
    fresh.filepath_raw = tmp
    fresh.file_format = "PNG"
    fresh.save()
    bpy.data.images.remove(fresh)
    reloaded = bpy.data.images.load(tmp, check_existing=False)
    reloaded.colorspace_settings.name = src_img.colorspace_settings.name
    reloaded.pack()
    return reloaded


def split_and_tint_casualsuit(jacket_obj, jacket_rgb, pants_rgb, jacket_rough):
    """
    Split `Visitor_Body.male_casualsuit05` cleanly into separate Jacket (z > 0.945) and
    Trousers (z <= 0.945) material slots so color re-tinting has ZERO bleed onto jeans/pants
    and jacket/pants get independent PBR roughness (e.g. glossy yellow Friesennerz + matte pants).
    """
    if not jacket_obj or not jacket_obj.material_slots:
        return
    base_mat = jacket_obj.material_slots[0].material
    if not base_mat or not base_mat.use_nodes:
        return

    # Find albedo image node on base_mat
    albedo_img = None
    for n in base_mat.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image:
            nm = n.image.name.lower()
            if "norm" not in nm and "rough" not in nm:
                albedo_img = n.image
                break
    if albedo_img is None:
        return

    # Downscale albedo to 512px first
    if max(albedo_img.size[0], albedo_img.size[1]) > 512:
        sc = 512.0 / max(albedo_img.size[0], albedo_img.size[1])
        albedo_img.scale(max(64, int(round(albedo_img.size[0] * sc))), max(64, int(round(albedo_img.size[1] * sc))))

    def _tint_jacket(rgba):
        # Preserve inner striped shirt pixels (reddish/dark high contrast), recolor outer olive jacket cleanly
        r, g, b, a = rgba[..., 0], rgba[..., 1], rgba[..., 2], rgba[..., 3]
        lum = np.clip(0.299 * r + 0.587 * g + 0.114 * b, 0.04, 1.0)
        is_shirt = (r > g + 0.045) | ((r > 0.45) & (g < 0.35) & (b < 0.35))
        out = rgba.copy()
        j_lum = np.clip(lum / 0.33, 0.25, 1.45)[..., None]
        out[~is_shirt, :3] = np.array(jacket_rgb, dtype=np.float32) * j_lum[~is_shirt]
        out[..., 3] = a
        return out

    def _tint_pants(rgba):
        # Uniform luminance-preserving tint across entire trousers mesh (no hue thresholding -> zero patches!)
        r, g, b, a = rgba[..., 0], rgba[..., 1], rgba[..., 2], rgba[..., 3]
        lum = np.clip(0.299 * r + 0.587 * g + 0.114 * b, 0.05, 1.0)
        out = rgba.copy()
        p_lum = np.clip(lum / 0.24, 0.30, 1.38)[..., None]
        out[..., :3] = np.array(pants_rgb, dtype=np.float32) * p_lum
        out[..., 3] = a
        return out

    uid = f"{int(jacket_rgb[0]*255)}_{int(pants_rgb[0]*255)}"
    img_j = make_recolored_copy(albedo_img, f"jacket_{uid}", _tint_jacket)
    img_p = make_recolored_copy(albedo_img, f"pants_{uid}", _tint_pants)

    mat_j = base_mat.copy()
    mat_j.name = f"NPC_Jacket_{uid}"
    for n in mat_j.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image == albedo_img:
            n.image = img_j
        elif n.type == "BSDF_PRINCIPLED":
            n.inputs["Roughness"].default_value = jacket_rough

    mat_p = base_mat.copy()
    mat_p.name = f"NPC_Pants_{uid}"
    for n in mat_p.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image == albedo_img:
            n.image = img_p
        elif n.type == "BSDF_PRINCIPLED":
            n.inputs["Roughness"].default_value = 0.88

    jacket_obj.data.materials[0] = mat_j
    jacket_obj.data.materials.append(mat_p)

    # Assign polygons cleanly by vertical coordinate (rest pose Z <= 0.955 -> trousers, above -> jacket)
    for poly in jacket_obj.data.polygons:
        poly.material_index = 1 if poly.center.z <= 0.955 else 0
    jacket_obj.data.update()


def tint_skin(img, mul_rgb):
    def _xform(rgba):
        out = rgba.copy()
        out[..., :3] *= np.array(mul_rgb, dtype=np.float32)
        return out
    recolor_image_pixels(img, _xform)


def make_woven_scarf_texture(img, col_a, col_b):
    """Replace the Werder logo scarf texture with a clean ribbed/heathered North-German wool knit pattern."""
    def _xform(rgba):
        h, w, _ = rgba.shape
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        # Fine knit ribs + subtle minimalist end-stripes (no text/logo!)
        rib = 0.90 + 0.10 * np.sin(xx * 0.55) * np.cos(yy * 0.40)
        stripe = ((yy / h > 0.12) & (yy / h < 0.19)) | ((yy / h > 0.81) & (yy / h < 0.88))
        out = np.ones_like(rgba, dtype=np.float32)
        base_a = np.array(col_a, dtype=np.float32)
        base_b = np.array(col_b, dtype=np.float32)
        out[..., :3] = base_a * rib[..., None]
        out[stripe, :3] = base_b * rib[stripe][..., None]
        out[..., 3] = 1.0
        return out
    recolor_image_pixels(img, _xform)


def add_weighted_accessory(arm, name, mesh, mat, bone_weights):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.parent = arm
    mod = obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    for bname, w in bone_weights.items():
        vg = obj.vertex_groups.new(name=bname)
        vg.add([v.index for v in mesh.vertices], w, "REPLACE")
    return obj


def build_cycling_helmet(arm, color_rgba=(0.08, 0.10, 0.12, 1.0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=14, radius=0.116)
    # Trim lower hemisphere to form realistic urban commuter cycling helmet shell
    del_verts = [v for v in bm.verts if v.co.z < -0.015]
    bmesh.ops.delete(bm, geom=del_verts, context="VERTS")
    for v in bm.verts:
        # Slight aero elongation front-back (-Y/+Y) + gentle rim flare
        v.co.x *= 0.94
        v.co.y *= 1.14
        v.co.z *= 0.96
        v.co += Vector((-0.002, -0.056, 1.692))
    # Solidify slightly for real helmet shell thickness
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("NPC_Helmet_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mat = bpy.data.materials.new("NPC_Helmet_Mat")
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color_rgba
    bsdf.inputs["Roughness"].default_value = 0.28
    bsdf.inputs["Metallic"].default_value = 0.12
    obj = add_weighted_accessory(arm, "NPC_Helmet", mesh, mat, {"head": 1.0})
    sol = obj.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.012
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    return obj


def build_golf_cap(arm, color_rgba=(0.07, 0.24, 0.16, 1.0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=0.105)
    del_verts = [v for v in bm.verts if v.co.z < -0.005]
    bmesh.ops.delete(bm, geom=del_verts, context="VERTS")
    for v in bm.verts:
        v.co.x *= 0.92
        v.co.y *= 1.09
        v.co += Vector((-0.002, -0.058, 1.682))
    # Add curved front brim extending along -Y (character forward!)
    brim_bm = bmesh.new()
    bmesh.ops.create_grid(brim_bm, x_segments=8, y_segments=4, size=0.095)
    for v in brim_bm.verts:
        bx, by = v.co.x, v.co.y
        # Curve slightly downward at sides and forward toward -Y
        bz = -0.012 * (bx / 0.095) ** 2 - 0.015 * ((by + 0.095) / 0.19)
        v.co = Vector((-0.002 + bx * 0.92, -0.182 - by * 0.52, 1.688 + bz))
    # Merge brim into cap
    mesh = bpy.data.meshes.new("NPC_Cap_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    bmesh_all = bmesh.new()
    bmesh_all.from_mesh(mesh)
    brim_tmp = bpy.data.meshes.new("_tmp_brim")
    brim_bm.to_mesh(brim_tmp)
    brim_bm.free()
    bmesh_all.from_mesh(brim_tmp)
    bpy.data.meshes.remove(brim_tmp)
    bmesh.ops.recalc_face_normals(bmesh_all, faces=bmesh_all.faces)
    bmesh_all.to_mesh(mesh)
    bmesh_all.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mat = bpy.data.materials.new("NPC_Cap_Mat")
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color_rgba
    bsdf.inputs["Roughness"].default_value = 0.84
    obj = add_weighted_accessory(arm, "NPC_GolfCap", mesh, mat, {"head": 1.0})
    sol = obj.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.006
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    return obj


def build_backpack(arm, color_rgba=(0.12, 0.15, 0.17, 1.0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges, cuts=2, use_grid_fill=True)
    for v in bm.verts:
        # Soft rounded commuter roll-top backpack sitting flush against jacket back (+Y = 0.115..0.245)
        r = v.co.length
        if r > 0.001:
            v.co = v.co.lerp(v.co.normalized() * 0.58, 0.42)
        v.co.x *= 0.29
        v.co.y *= 0.14
        v.co.z *= 0.40
        v.co += Vector((0.0, 0.178, 1.29))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("NPC_Backpack_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mat = bpy.data.materials.new("NPC_Backpack_Mat")
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color_rgba
    bsdf.inputs["Roughness"].default_value = 0.78
    return add_weighted_accessory(arm, "NPC_Backpack", mesh, mat, {"spine_03": 0.65, "spine_02": 0.35})


def build_bob_hair(arm, color_rgba=(0.16, 0.09, 0.05, 1.0)):
    """Sculpt a sleek shoulder-skimming bob hairstyle over the cranium for female Bremen NPCs."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=16, radius=0.106)
    # Remove face-front opening (-Y, Z < 1.71) so face stays completely clear!
    to_del = []
    for v in bm.verts:
        # Local sphere coords before shift: -Y is front
        if v.co.y < -0.025 and v.co.z < 0.035:
            to_del.append(v)
    bmesh.ops.delete(bm, geom=to_del, context="VERTS")
    for v in bm.verts:
        # Drape lower back & sides down to chin/jawline softly
        if v.co.z < 0.0:
            v.co.z *= 1.65
            v.co.x *= 1.08
            v.co.y *= 1.08
        v.co.x *= 0.96
        v.co.y *= 1.12
        v.co += Vector((-0.002, -0.052, 1.682))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("NPC_BobHair_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mat = bpy.data.materials.new("NPC_BobHair_Mat")
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color_rgba
    bsdf.inputs["Roughness"].default_value = 0.58
    obj = add_weighted_accessory(arm, "NPC_BobHair", mesh, mat, {"head": 0.92, "neck_01": 0.08})
    sol = obj.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.012
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    return obj


NPC_SPECS = [
    {
        "id": "maren",
        "scale": (0.93, 0.94, 0.97),
        "skin_mul": (1.03, 1.00, 0.98),
        "jacket_rgb": (0.14, 0.16, 0.19),     # Charcoal curator wool coat
        "pants_rgb": (0.09, 0.10, 0.12),      # Sleek black trousers
        "jacket_rough": 0.86,
        "keep_beanie": False,
        "keep_scarf": True,
        "scarf_recolor": ((0.58, 0.43, 0.24), (0.76, 0.65, 0.46)),  # Warm camel/oatmeal knit scarf
        "bob_hair": (0.18, 0.10, 0.06, 1.0),
        "backpack": None,
    },
    {
        "id": "hannes",
        "scale": (1.05, 1.05, 1.02),
        "skin_mul": (1.00, 0.94, 0.90),
        "jacket_rgb": (0.16, 0.22, 0.17),     # Heritage Bremen forest field jacket
        "pants_rgb": (0.14, 0.18, 0.24),      # Worn navy denim
        "jacket_rough": 0.84,
        "keep_beanie": True,
        "keep_scarf": True,                   # Keeps authentic SV Werder Bremen green-white scarf!
        "scarf_recolor": None,
        "bob_hair": None,
        "backpack": None,
    },
    {
        "id": "lina",
        "scale": (0.93, 0.94, 0.96),
        "skin_mul": (1.04, 1.01, 0.99),
        "jacket_rgb": (0.86, 0.64, 0.08),     # Iconic North-German yellow Friesennerz rain jacket!
        "pants_rgb": (0.10, 0.13, 0.17),      # Dark commuter cycling pants
        "jacket_rough": 0.36,                 # Waterproof rain-coat sheen
        "keep_beanie": False,
        "keep_scarf": False,
        "helmet": (0.09, 0.11, 0.14, 1.0),    # Urban Bremen cycling helmet
        "bob_hair": None,
        "backpack": (0.12, 0.16, 0.18, 1.0),  # Commuter roll-top backpack
    },
    {
        "id": "tarek",
        "scale": (0.99, 0.98, 1.03),
        "skin_mul": (0.84, 0.74, 0.64),       # Warm olive-tan skin tone
        "jacket_rgb": (0.10, 0.18, 0.28),     # Deep Bremen maritime navy parka
        "pants_rgb": (0.18, 0.19, 0.18),      # Charcoal field pants
        "jacket_rough": 0.78,
        "keep_beanie": False,
        "keep_scarf": True,
        "scarf_recolor": ((0.22, 0.27, 0.29), (0.45, 0.50, 0.52)),  # Slate-grey field scarf
        "bob_hair": None,
        "backpack": (0.24, 0.20, 0.15, 1.0),  # Field acoustic kit pack
    },
    {
        "id": "svenja",
        "scale": (0.94, 0.94, 0.98),
        "skin_mul": (0.98, 0.93, 0.88),
        "jacket_rgb": (0.10, 0.28, 0.22),     # Bremen emerald-teal golf windbreaker
        "pants_rgb": (0.68, 0.64, 0.56),      # Crisp sand khaki golf trousers
        "jacket_rough": 0.52,
        "keep_beanie": False,
        "keep_scarf": False,
        "golf_cap": (0.08, 0.24, 0.17, 1.0),
        "bob_hair": (0.44, 0.31, 0.15, 1.0),  # Warm blonde hair peeking cleanly under golf cap
        "backpack": None,
    },
]


def build_npc(spec):
    bpy.ops.wm.open_mainfile(filepath=SRC_BLEND)
    arm = bpy.data.objects["Visitor_Rig"]
    hair_obj = bpy.data.objects.get("Visitor_Body.short02")
    beanie_obj = bpy.data.objects.get("Visitor_Beanie")
    scarf_obj = bpy.data.objects.get("Visitor_WerderScarf")
    jacket_obj = bpy.data.objects.get("Visitor_Body.male_casualsuit05")

    # Restore untucked hair if beanie is removed!
    if not spec["keep_beanie"]:
        if beanie_obj:
            bpy.data.objects.remove(beanie_obj, do_unlink=True)
        if hair_obj and "orig_hair_verts" in hair_obj:
            raw = hair_obj["orig_hair_verts"]
            for i, v in enumerate(hair_obj.data.vertices):
                v.co = Vector((raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]))
            hair_obj.data.update()

    if not spec["keep_scarf"] and scarf_obj:
        bpy.data.objects.remove(scarf_obj, do_unlink=True)

    # Apply clean Z-split jacket & trousers tinting (zero color bleed!)
    split_and_tint_casualsuit(jacket_obj, spec["jacket_rgb"], spec["pants_rgb"], spec["jacket_rough"])

    # Apply distinct skin tone & scarf wool weave textures
    for img in list(bpy.data.images):
        nm = img.name.lower()
        if ("young_caucasian" in nm or "skin" in nm or "body" in nm) and "norm" not in nm and "rough" not in nm and "sss" not in nm:
            tint_skin(img, spec["skin_mul"])
        elif "werder_scarf_albedo" in nm and spec.get("scarf_recolor"):
            make_woven_scarf_texture(img, spec["scarf_recolor"][0], spec["scarf_recolor"][1])
        elif img.size[0] > 512 or img.size[1] > 512:
            # Downscale remaining maps (normals, hair, eyes, shoes) to <= 512px for lean GLB size
            sc = 512.0 / max(img.size[0], img.size[1])
            try:
                img.scale(max(64, int(round(img.size[0] * sc))), max(64, int(round(img.size[1] * sc))))
                img.pack()
            except Exception:
                pass

    # Optional accessories & hairstyle
    if spec.get("bob_hair"):
        if hair_obj:
            bpy.data.objects.remove(hair_obj, do_unlink=True)
        build_bob_hair(arm, spec["bob_hair"])
    if spec.get("helmet"):
        build_cycling_helmet(arm, spec["helmet"])
    if spec.get("golf_cap"):
        build_golf_cap(arm, spec["golf_cap"])
    if spec.get("backpack"):
        build_backpack(arm, spec["backpack"])

    # Apply individual human proportion scaling cleanly on armature
    arm.scale = spec["scale"]
    bpy.context.view_layer.update()

    # Keep only Idle/Walk/Run/LookAround NLA tracks to cut animation data overhead
    if arm.animation_data:
        for tr in list(arm.animation_data.nla_tracks):
            if tr.name not in KEEP_ACTIONS:
                arm.animation_data.nla_tracks.remove(tr)
        idle = bpy.data.actions.get("Idle")
        if idle:
            arm.animation_data.action = idle
    bpy.context.scene.frame_set(0)

    # Select rig + all child meshes and export Draco + WebP GLB!
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for o in bpy.data.objects:
        if o.parent == arm and o.type == "MESH":
            o.select_set(True)
    bpy.context.view_layer.objects.active = arm

    out_glb = os.path.join(OUT_DIR, f"npc_{spec['id']}.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=80,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_skins=True,
        export_all_influences=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips=True,
        export_optimize_animation_size=True,
        export_lights=False,
        export_cameras=False,
    )
    mb = os.path.getsize(out_glb) / (1024 * 1024)

    # Render front-3/4 portrait verification thumbnail
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 380
    scene.render.resolution_y = 520
    scene.render.image_settings.file_format = "PNG"
    scene.world = scene.world or bpy.data.worlds.new("W")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.30, 0.36, 0.40, 1.0)
        bg.inputs[1].default_value = 0.9
    cam_d = bpy.data.cameras.new("NpcCam")
    cam_d.lens = 54
    cam_o = bpy.data.objects.new("NpcCam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o
    loc = Vector((0.55, -2.95, 1.18))
    tgt = Vector((0.0, -0.02, 1.00))
    cam_o.location = loc
    cam_o.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(VERIFY_DIR, f"npc_{spec['id']}.png")
    bpy.ops.render.render(write_still=True)

    print(f"[OK] npc_{spec['id']}.glb ({mb:.2f} MB)")


for sp in NPC_SPECS:
    build_npc(sp)
print("Finished generating all 5 photorealistic rigged Bremen NPCs!")
