#!/usr/bin/env python3
"""
Upgrade assets/models/sleeping-horse.glb from assets/models/sleeping-horse.blend:
  1. Anatomical gravity settlement so ribcage, rump, neck, cheek, and folded hooves
     rest genuinely ON and press ~2.5 cm into the Z=0 ground plane (zero air gaps).
  2. Pin BreathInhale ground-contact vertices (z < 0.08 -> delta = 0) while preserving
     Basis, BreathInhale, EarFlick, and TailRelax shape keys.
  3. Drape hanging SleepingHorse_Hair cleanly onto the grass (z >= -0.024).
  4. Synthesize 1024x1024 photorealistic PBR textures from 3D anatomy rasterized into
     UVMap (3D LIC brushed horsehair albedo, tangent-space hair/rib/hoof normal map,
     anatomical roughness map, detailed mane/tail strand albedo) and export compressed
     GLB (Draco level 6 + WebP textures).
  5. Render 2 EEVEE verification shots (/tmp/horse_verify_side.png & close.png).
"""

import os
import math
import json
import struct
import time
import bpy
import numpy as np
from PIL import Image

REPO_ROOT = "/home/parsa/projects/galopprennbahn-website"
BLEND_PATH = os.path.join(REPO_ROOT, "assets/models/sleeping-horse.blend")
GLB_OUT = os.path.join(REPO_ROOT, "assets/models/sleeping-horse.glb")
TEX_DIR = "/tmp/sleeping_horse_tex"
os.makedirs(TEX_DIR, exist_ok=True)


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def lerp(a, b, t):
    return a + (b - a) * t


# ---------------------------------------------------------------------------
# 1. Anatomical Gravity Settlement Field dz(x, y)
# ---------------------------------------------------------------------------
def compute_gravity_dz(x, y):
    """
    Smooth C1 vertical settlement field bringing the propped-up ribcage/rump/neck
    down onto Z=0 while keeping eyes locked to the skull and resting all four
    folded legs & hooves horizontally on the turf bed (z_min ~ -0.025 m).
    """
    # Spine / torso drop: -0.305 m across rump/ribcage/shoulder, easing across neck
    # to -0.044 m at the head/cheek (constant across x >= 0.92 so skull & eyes move rigidly!)
    t_head = smoothstep(0.42, 0.93, x)
    dz_spine = lerp(-0.305, -0.044, t_head)

    # Leg resting drop at hoof tips (y ~ -0.78):
    #   rear hind (x < -0.45): z_min ~ 0.13 -> drop -0.155
    #   mid hind (-0.45..0.05): z_min ~ 0.05 -> drop -0.078
    #   front legs (x > 0.15): z_min ~ -0.02 -> drop -0.005
    w_rear = smoothstep(-0.22, -0.68, x)
    w_front = smoothstep(-0.02, 0.36, x)
    dz_hoof = -0.078 * (1.0 - w_rear - w_front) + (-0.155) * w_rear + (-0.005) * w_front

    # Smooth blend from belly/shoulder attachment (y = 0.04) down along legs to hooves (y = -0.76)
    t_leg = smoothstep(0.04, -0.76, y)
    return lerp(dz_spine, dz_hoof, t_leg)


def soft_floor_z(z, floor_z=-0.025, knee=0.045):
    """Smooth C1 floor preventing limbs/belly from plunging below floor_z without faceting."""
    # Smoothly map values below floor_z + knee via exponential C-infinity cushion
    d = (floor_z + knee) - z
    mask = d > 0.0
    out = z.copy()
    out[mask] = (floor_z + knee) - knee * np.tanh(d[mask] / knee)
    return out


def settle_meshes():
    body = bpy.data.objects["SleepingHorse_Body"]
    eyes = bpy.data.objects["SleepingHorse_Eyes"]
    hair = bpy.data.objects["SleepingHorse_Hair"]

    # First settle Body & Eyes with identical smooth dz(x, y) field
    for obj in (body, eyes, hair):
        mesh = obj.data
        sk = mesh.shape_keys
        if sk is not None:
            basis_kb = sk.key_blocks["Basis"]
            base_co = np.array([v.co[:] for v in basis_kb.data], dtype=np.float64)
            # Store original deltas for all non-basis shape keys
            deltas = {}
            for kb in sk.key_blocks[1:]:
                kb_co = np.array([v.co[:] for v in kb.data], dtype=np.float64)
                deltas[kb.name] = kb_co - base_co
        else:
            base_co = np.array([v.co[:] for v in mesh.vertices], dtype=np.float64)
            deltas = {}

        dz = compute_gravity_dz(base_co[:, 0], base_co[:, 1])
        new_co = base_co.copy()
        new_co[:, 2] += dz

        if obj is body:
            # Subtle bottom-contact cushion: pull very small remaining underside gaps (0..0.04m)
            # slightly closer to -0.020 m on torso/neck/cheek so the 500 kg body seats deeply
            near_ground = (new_co[:, 2] > -0.025) & (new_co[:, 2] < 0.065)
            # Only on downward-facing or underside torso/neck/head vertices
            pull = smoothstep(0.065, -0.005, new_co[:, 2]) * 0.018
            new_co[:, 2] -= np.where(near_ground, pull, 0.0)
            new_co[:, 2] = soft_floor_z(new_co[:, 2], floor_z=-0.025, knee=0.025)
        elif obj is hair:
            # Drape hanging mane & tail naturally ON the meadow surface (z >= -0.024)
            # instead of plunging 25 cm underground; fan out gently laterally as it meets grass
            deep = np.maximum(0.0, -0.018 - new_co[:, 2])
            if np.any(deep > 0):
                # Fan tail strands slightly back/outward along grass surface when compressed vertically
                tail_mask = new_co[:, 0] < -0.15
                new_co[:, 0] += np.where(tail_mask, -deep * 0.28, 0.0)
                new_co[:, 1] += np.where(tail_mask, -deep * 0.35, deep * 0.22)
                new_co[:, 2] = np.where(
                    new_co[:, 2] < -0.018,
                    -0.024 + 0.006 * np.exp(-deep * 10.0),
                    new_co[:, 2],
                )

        # Write back Basis & mesh vertices
        if sk is not None:
            for i, v in enumerate(basis_kb.data):
                v.co = (float(new_co[i, 0]), float(new_co[i, 1]), float(new_co[i, 2]))
            for i, v in enumerate(mesh.vertices):
                v.co = (float(new_co[i, 0]), float(new_co[i, 1]), float(new_co[i, 2]))

            # Update shape keys cleanly
            for kb in sk.key_blocks[1:]:
                d = deltas[kb.name].copy()
                if kb.name == "BreathInhale":
                    # Pin ground-contact bottom vertices cleanly (z < 0.08 -> delta = 0)
                    # while expanding upper ribcage & flank naturally!
                    z_pin = smoothstep(0.08, 0.28, new_co[:, 2])
                    # Keep head/ears & hooves calm during breathing, concentrate in ribcage/flank
                    torso_x = smoothstep(-1.05, -0.60, new_co[:, 0]) * (1.0 - smoothstep(0.32, 0.78, new_co[:, 0]))
                    torso_y = smoothstep(-0.35, 0.12, new_co[:, 1])
                    breath_w = z_pin * (0.18 + 0.82 * torso_x * torso_y)
                    # Strictly zero below z=0.08
                    breath_w = np.where(new_co[:, 2] < 0.08, 0.0, breath_w)
                    d *= breath_w[:, None]
                    # Also ensure BreathInhale expands slightly upward/outward on upper ribcage
                    # without any residual rigid vertical lift of low vertices
                    kb_co = new_co + d
                    if obj is hair:
                        kb_co[:, 2] = np.maximum(kb_co[:, 2], -0.024)
                elif kb.name == "TailRelax":
                    kb_co = new_co + d
                    if obj is hair:
                        # Keep wind-draped tail floating gently along the grass (never underground)
                        kb_co[:, 2] = np.maximum(kb_co[:, 2], -0.024)
                else:
                    kb_co = new_co + d

                for i, v in enumerate(kb.data):
                    v.co = (float(kb_co[i, 0]), float(kb_co[i, 1]), float(kb_co[i, 2]))
        else:
            for i, v in enumerate(mesh.vertices):
                v.co = (float(new_co[i, 0]), float(new_co[i, 1]), float(new_co[i, 2]))

        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        mesh.update()

    # Diagnostics
    bco = np.array([v.co[:] for v in body.data.vertices])
    hco = np.array([v.co[:] for v in hair.data.vertices])
    eco = np.array([v.co[:] for v in eyes.data.vertices])
    print("[Settle] Body bbox:", np.round(bco.min(0), 4), "->", np.round(bco.max(0), 4))
    for lbl, m in [
        ("rump", bco[:, 0] < -0.5),
        ("ribcage", (bco[:, 0] >= -0.5) & (bco[:, 0] < 0.35) & (bco[:, 1] > -0.15)),
        ("neck", (bco[:, 0] >= 0.35) & (bco[:, 0] < 0.78) & (bco[:, 1] > 0.1)),
        ("head", bco[:, 0] >= 0.78),
        ("hind_legs", (bco[:, 0] < 0.05) & (bco[:, 1] <= -0.15)),
        ("front_legs", (bco[:, 0] >= 0.05) & (bco[:, 1] <= -0.15)),
    ]:
        p = bco[m]
        print(f"  {lbl:12s}: z_min={p[:,2].min():+.4f}, z_p5={np.percentile(p[:,2],5):+.4f}, z_max={p[:,2].max():+.4f}")
    print("[Settle] Eyes bbox:", np.round(eco.min(0), 4), "->", np.round(eco.max(0), 4))
    print("[Settle] Hair bbox:", np.round(hco.min(0), 4), "->", np.round(hco.max(0), 4))

    sk = body.data.shape_keys
    b_basis = np.array([v.co[:] for v in sk.key_blocks["Basis"].data])
    b_inh = np.array([v.co[:] for v in sk.key_blocks["BreathInhale"].data]) - b_basis
    low_m = b_basis[:, 2] < 0.08
    print(
        f"[Settle] BreathInhale: max_delta={np.linalg.norm(b_inh, axis=1).max():.4f}, "
        f"max_low_z(<0.08)={np.linalg.norm(b_inh[low_m], axis=1).max():.6f}"
    )


# ---------------------------------------------------------------------------
# 2. Fast Vectorized UV Rasterization of 3D Position, Normal & Tangent Frame
# ---------------------------------------------------------------------------
def rasterize_mesh_uv_buffers(obj, res=1024):
    """
    Rasterize SleepingHorse_Body triangles into UVMap (res x res) float32 buffers:
      pos_buf (res, res, 3): 3D anatomical coordinates (x, y, z)
      nrm_buf (res, res, 3): smooth unit surface normal
      tu_buf  (res, res, 3): unit tangent along +U
      tv_buf  (res, res, 3): unit bitangent along +V (image top-down or UV +V)
      valid   (res, res)   : bool mask
    """
    t0 = time.time()
    mesh = obj.data
    mesh.calc_loop_triangles()

    n_verts = len(mesh.vertices)
    v_co = np.empty(n_verts * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", v_co)
    v_co = v_co.reshape(n_verts, 3)

    v_no = np.empty(n_verts * 3, dtype=np.float32)
    mesh.vertices.foreach_get("normal", v_no)
    v_no = v_no.reshape(n_verts, 3)

    uv_layer = mesh.uv_layers["UVMap"]
    n_loops = len(mesh.loops)
    l_uv = np.empty(n_loops * 2, dtype=np.float32)
    uv_layer.data.foreach_get("uv", l_uv)
    l_uv = l_uv.reshape(n_loops, 2)

    n_tris = len(mesh.loop_triangles)
    tri_verts = np.empty(n_tris * 3, dtype=np.int32)
    tri_loops = np.empty(n_tris * 3, dtype=np.int32)
    mesh.loop_triangles.foreach_get("vertices", tri_verts)
    mesh.loop_triangles.foreach_get("loops", tri_loops)
    tri_verts = tri_verts.reshape(n_tris, 3)
    tri_loops = tri_loops.reshape(n_tris, 3)

    # Pixel coordinates: px = u * (res - 1), py = v * (res - 1) (we flip vertically when saving to PNG/WebP)
    uv0 = l_uv[tri_loops[:, 0]] * (res - 1)
    uv1 = l_uv[tri_loops[:, 1]] * (res - 1)
    uv2 = l_uv[tri_loops[:, 2]] * (res - 1)

    p0 = v_co[tri_verts[:, 0]]
    p1 = v_co[tri_verts[:, 1]]
    p2 = v_co[tri_verts[:, 2]]

    n0 = v_no[tri_verts[:, 0]]
    n1 = v_no[tri_verts[:, 1]]
    n2 = v_no[tri_verts[:, 2]]

    # Per-triangle UV tangent & bitangent in 3D object space
    du1 = uv1[:, 0] - uv0[:, 0]
    dv1 = uv1[:, 1] - uv0[:, 1]
    du2 = uv2[:, 0] - uv0[:, 0]
    dv2 = uv2[:, 1] - uv0[:, 1]
    det = du1 * dv2 - du2 * dv1
    safe_det = np.where(np.abs(det) > 1e-8, det, 1.0)
    inv_det = (1.0 / safe_det)[:, None]

    dp1 = p1 - p0
    dp2 = p2 - p0
    tri_tu = (dp1 * dv2[:, None] - dp2 * dv1[:, None]) * inv_det
    tri_tv = (dp2 * du1[:, None] - dp1 * du2[:, None]) * inv_det
    # Normalize
    tri_tu /= np.maximum(np.linalg.norm(tri_tu, axis=1, keepdims=True), 1e-8)
    tri_tv /= np.maximum(np.linalg.norm(tri_tv, axis=1, keepdims=True), 1e-8)

    pos_buf = np.zeros((res, res, 3), dtype=np.float32)
    nrm_buf = np.zeros((res, res, 3), dtype=np.float32)
    tu_buf = np.zeros((res, res, 3), dtype=np.float32)
    tv_buf = np.zeros((res, res, 3), dtype=np.float32)
    valid = np.zeros((res, res), dtype=bool)

    min_x = np.maximum(0, np.floor(np.minimum(np.minimum(uv0[:, 0], uv1[:, 0]), uv2[:, 0])).astype(np.int32))
    max_x = np.minimum(res - 1, np.ceil(np.maximum(np.maximum(uv0[:, 0], uv1[:, 0]), uv2[:, 0])).astype(np.int32))
    min_y = np.maximum(0, np.floor(np.minimum(np.minimum(uv0[:, 1], uv1[:, 1]), uv2[:, 1])).astype(np.int32))
    max_y = np.minimum(res - 1, np.ceil(np.maximum(np.maximum(uv0[:, 1], uv1[:, 1]), uv2[:, 1])).astype(np.int32))

    # Fast bounding-box barycentric rasterization
    eps = -1e-4
    for i in range(n_tris):
        area = det[i]
        if abs(area) < 1e-6:
            continue
        x0, x1 = min_x[i], max_x[i]
        y0, y1 = min_y[i], max_y[i]
        if x1 < x0 or y1 < y0:
            continue

        xs = np.arange(x0, x1 + 1, dtype=np.float32)
        ys = np.arange(y0, y1 + 1, dtype=np.float32)
        gx, gy = np.meshgrid(xs, ys)

        u0x, u0y = uv0[i, 0], uv0[i, 1]
        u1x, u1y = uv1[i, 0], uv1[i, 1]
        u2x, u2y = uv2[i, 0], uv2[i, 1]

        inv_a = 1.0 / area
        w1 = ((gx - u0x) * (u2y - u0y) - (gy - u0y) * (u2x - u0x)) * inv_a
        w2 = ((u1x - u0x) * (gy - u0y) - (u1y - u0y) * (gx - u0x)) * inv_a
        w0 = 1.0 - w1 - w2

        inside = (w0 >= eps) & (w1 >= eps) & (w2 >= eps)
        if not np.any(inside):
            continue

        iy, ix = np.nonzero(inside)
        py = y0 + iy
        px = x0 + ix
        a0 = w0[iy, ix][:, None]
        a1 = w1[iy, ix][:, None]
        a2 = w2[iy, ix][:, None]

        pos_buf[py, px] = a0 * p0[i] + a1 * p1[i] + a2 * p2[i]
        nrm_buf[py, px] = a0 * n0[i] + a1 * n1[i] + a2 * n2[i]
        tu_buf[py, px] = tri_tu[i]
        tv_buf[py, px] = tri_tv[i]
        valid[py, px] = True

    # Normalize normals & orthogonalize tangent frame
    nlen = np.maximum(np.linalg.norm(nrm_buf, axis=2, keepdims=True), 1e-8)
    nrm_buf = np.where(valid[:, :, None], nrm_buf / nlen, np.array([0.0, 0.0, 1.0], dtype=np.float32))

    # Dilate valid pixels outward 12px to completely eliminate UV seam bleed in mipmaps!
    cur_valid = valid.copy()
    for _ in range(12):
        inv = ~cur_valid
        if not np.any(inv):
            break
        acc_pos = np.zeros_like(pos_buf)
        acc_nrm = np.zeros_like(nrm_buf)
        acc_tu = np.zeros_like(tu_buf)
        acc_tv = np.zeros_like(tv_buf)
        cnt = np.zeros((res, res), dtype=np.float32)

        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            sv = np.roll(np.roll(cur_valid, dy, axis=0), dx, axis=1)
            # Zero wrapped border
            if dy == 1:
                sv[0, :] = False
            elif dy == -1:
                sv[-1, :] = False
            if dx == 1:
                sv[:, 0] = False
            elif dx == -1:
                sv[:, -1] = False
            m = inv & sv
            if not np.any(m):
                continue
            w = 1.0 if (dy == 0 or dx == 0) else 0.707
            cnt[m] += w
            acc_pos[m] += np.roll(np.roll(pos_buf, dy, axis=0), dx, axis=1)[m] * w
            acc_nrm[m] += np.roll(np.roll(nrm_buf, dy, axis=0), dx, axis=1)[m] * w
            acc_tu[m] += np.roll(np.roll(tu_buf, dy, axis=0), dx, axis=1)[m] * w
            acc_tv[m] += np.roll(np.roll(tv_buf, dy, axis=0), dx, axis=1)[m] * w

        fill = inv & (cnt > 0)
        if not np.any(fill):
            break
        inv_c = (1.0 / cnt[fill])[:, None]
        pos_buf[fill] = acc_pos[fill] * inv_c
        nrm_buf[fill] = acc_nrm[fill] * inv_c
        tu_buf[fill] = acc_tu[fill] * inv_c
        tv_buf[fill] = acc_tv[fill] * inv_c
        cur_valid[fill] = True

    # Re-normalize interpolated vectors
    nrm_buf /= np.maximum(np.linalg.norm(nrm_buf, axis=2, keepdims=True), 1e-8)
    # Gram-Schmidt orthogonalize tu & tv against nrm
    tu_buf -= np.sum(tu_buf * nrm_buf, axis=2, keepdims=True) * nrm_buf
    tu_buf /= np.maximum(np.linalg.norm(tu_buf, axis=2, keepdims=True), 1e-8)
    tv_buf -= np.sum(tv_buf * nrm_buf, axis=2, keepdims=True) * nrm_buf
    tv_buf /= np.maximum(np.linalg.norm(tv_buf, axis=2, keepdims=True), 1e-8)

    print(
        f"[Raster] {n_tris} tris -> {res}x{res} UV buffers in {time.time() - t0:.2f}s "
        f"(coverage {valid.mean()*100:.1f}%, dilated {cur_valid.mean()*100:.1f}%)"
    )
    return pos_buf, nrm_buf, tu_buf, tv_buf, valid


# ---------------------------------------------------------------------------
# 3. Seamless 3D Value Noise & 3D Line-Integral Convolution (LIC) Horsehair
# ---------------------------------------------------------------------------
def hash3(ix, iy, iz):
    # Fast deterministic integer hash -> [0, 1) float32
    h = (ix * 374761393 + iy * 668265263 + iz * 2147483647) & 0x7FFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0x7FFFFFFF
    h = h ^ (h >> 16)
    return (h & 0xFFFF).astype(np.float32) * (1.0 / 65536.0)


def value_noise_3d(x, y, z):
    fx = np.floor(x)
    fy = np.floor(y)
    fz = np.floor(z)
    ix = fx.astype(np.int32)
    iy = fy.astype(np.int32)
    iz = fz.astype(np.int32)

    tx = x - fx
    ty = y - fy
    tz = z - fz
    # Smooth hermite
    ux = tx * tx * (3.0 - 2.0 * tx)
    uy = ty * ty * (3.0 - 2.0 * ty)
    uz = tz * tz * (3.0 - 2.0 * tz)

    c000 = hash3(ix, iy, iz)
    c100 = hash3(ix + 1, iy, iz)
    c010 = hash3(ix, iy + 1, iz)
    c110 = hash3(ix + 1, iy + 1, iz)
    c001 = hash3(ix, iy, iz + 1)
    c101 = hash3(ix + 1, iy, iz + 1)
    c011 = hash3(ix, iy + 1, iz + 1)
    c111 = hash3(ix + 1, iy + 1, iz + 1)

    c00 = c000 + (c100 - c000) * ux
    c10 = c010 + (c110 - c010) * ux
    c01 = c001 + (c101 - c001) * ux
    c11 = c011 + (c111 - c011) * ux

    c0 = c00 + (c10 - c00) * uy
    c1 = c01 + (c11 - c01) * uy
    return c0 + (c1 - c0) * uz


def compute_hair_flow_frame(pos, nrm):
    """
    Compute anatomically realistic 3D hair growth direction T(x,y,z) tangent to the skin:
      - Torso/neck/rump: flows head->tail (-X) with gentle downward curve around ribs (-Y)
      - Legs (y < -0.14): flows shoulder/hip -> hooves (-Y)
      - Head/muzzle (x > 0.78): flows poll/forehead -> nostrils (-Y, -X slightly)
    """
    x = pos[:, :, 0]
    y = pos[:, :, 1]
    z = pos[:, :, 2]

    # Base torso flow: backward (-X) and subtly down around flank (-0.28 Y)
    fx = np.full_like(x, -0.94)
    fy = np.full_like(y, -0.30)
    fz = -0.10 * np.sign(z - 0.30) * smoothstep(0.05, 0.35, np.abs(z - 0.30))

    # Legs (y < -0.10): flow strongly down toward hooves (-Y)
    w_leg = smoothstep(-0.06, -0.32, y)
    fx = lerp(fx, 0.15 * np.sign(x - 0.05), w_leg)
    fy = lerp(fy, -0.98, w_leg)
    fz = lerp(fz, 0.0, w_leg)

    # Head/face (x > 0.76): flow smoothly from poll/ears toward muzzle (-0.55 X, -0.83 Y)
    w_head = smoothstep(0.74, 0.90, x) * smoothstep(0.05, 0.30, y)
    fx = lerp(fx, -0.52, w_head)
    fy = lerp(fy, -0.84, w_head)
    fz = lerp(fz, -0.10, w_head)

    flow = np.stack([fx, fy, fz], axis=-1)
    # Project onto tangent plane perpendicular to nrm
    flow -= np.sum(flow * nrm, axis=2, keepdims=True) * nrm
    flen = np.linalg.norm(flow, axis=2, keepdims=True)
    # Fallback where flow is parallel to normal
    fallback = np.cross(nrm, np.array([0.0, 0.0, 1.0], dtype=np.float32))
    fallback_len = np.linalg.norm(fallback, axis=2, keepdims=True)
    fallback = np.where(fallback_len > 1e-4, fallback / np.maximum(fallback_len, 1e-8), np.array([1.0, 0.0, 0.0], dtype=np.float32))
    T = np.where(flen > 1e-4, flow / np.maximum(flen, 1e-8), fallback)
    B = np.cross(nrm, T)
    B /= np.maximum(np.linalg.norm(B, axis=2, keepdims=True), 1e-8)
    return T, B


def lic_hair_field(pos, T, freq, streak_len, taps=7):
    """3D Line Integral Convolution along hair tangent T -> seamless directional brushed fibers."""
    acc = np.zeros(pos.shape[:2], dtype=np.float32)
    wsum = 0.0
    offsets = np.linspace(-0.5, 0.5, taps)
    for o in offsets:
        w = math.cos(o * math.pi * 0.85) ** 2
        p = pos + T * (o * streak_len)
        acc += value_noise_3d(p[:, :, 0] * freq, p[:, :, 1] * freq, p[:, :, 2] * freq) * w
        wsum += w
    return acc / wsum


def synthesize_coat_textures(pos, nrm, tu, tv):
    t0 = time.time()
    res = pos.shape[0]
    x = pos[:, :, 0]
    y = pos[:, :, 1]
    z = pos[:, :, 2]
    nx = nrm[:, :, 0]
    ny = nrm[:, :, 1]
    nz = nrm[:, :, 2]

    T, B = compute_hair_flow_frame(pos, nrm)

    # Multi-scale seamless 3D directional brushed horsehair!
    # Long 11-tap 3D LIC along anatomical hair tangent T -> silky, sleek, fine brushed strands (zero chunky leather bumps!)
    hair_fine = lic_hair_field(pos, T, freq=360.0, streak_len=0.044, taps=11)
    hair_med = lic_hair_field(pos, T, freq=175.0, streak_len=0.072, taps=11)
    # Broad muscle-contour coat sheen & subtle thoroughbred dappling
    dapple = value_noise_3d(x * 13.0, y * 13.0, z * 13.0)
    macro = value_noise_3d(x * 4.0 + 3.1, y * 4.0 - 1.7, z * 4.0 + 0.9)
    micro_speck = value_noise_3d(x * 85.0 + 7.3, y * 85.0, z * 85.0 - 4.1)

    # Smooth balanced hair contrast around 0.5
    hair_fine_c = np.clip((hair_fine - 0.5) * 3.1 + 0.5, 0.0, 1.0)
    hair_med_c = np.clip((hair_med - 0.5) * 2.6 + 0.5, 0.0, 1.0)
    coat_grain = 0.55 * hair_fine_c + 0.45 * hair_med_c

    # ------------------------------------------------------------------
    # Anatomical Masks
    # ------------------------------------------------------------------
    # 1. Hooves (all 4 lower leg extremities)
    hoof_front = smoothstep(-0.66, -0.75, y) * smoothstep(0.38, 0.48, x) * (1.0 - smoothstep(0.68, 0.78, x))
    hoof_hind_r = smoothstep(-0.64, -0.72, y) * smoothstep(-1.08, -0.98, x) * (1.0 - smoothstep(-0.82, -0.72, x))
    hoof_hind_f = smoothstep(-0.54, -0.61, y) * smoothstep(-0.28, -0.18, x) * (1.0 - smoothstep(0.02, 0.12, x))
    hoof_mask = np.clip(hoof_front + hoof_hind_r + hoof_hind_f, 0.0, 1.0)

    # 2. Soft velvety muzzle, nostrils & lips (head tucked at x in 0.76..1.00, y in 0.08..0.42)
    # plus soft velvet on nose bridge (x > 0.88, y < 0.52)
    muzzle_core = smoothstep(0.74, 0.84, x) * (1.0 - smoothstep(0.95, 1.06, x)) * (1.0 - smoothstep(0.32, 0.46, y))
    muzzle_tip = smoothstep(0.86, 0.96, x) * (1.0 - smoothstep(0.42, 0.56, y))
    muzzle_mask = np.clip(muzzle_core + 0.65 * muzzle_tip, 0.0, 1.0)

    # 3. Ears (poll/ear tips x > 1.02, y > 0.56)
    ear_mask = smoothstep(1.00, 1.09, x) * smoothstep(0.54, 0.64, y)

    # 4. Sunlit warm espresso-chestnut muscle/flank/shoulder undertones
    # Upper exposed flank, ribcage curve, shoulder muscle, rump crest
    upper_facing = smoothstep(-0.10, 0.72, nz)
    flank_zone = smoothstep(-0.98, -0.55, x) * (1.0 - smoothstep(0.55, 0.90, x)) * smoothstep(-0.20, 0.35, y)
    warm_muscle = upper_facing * (0.45 + 0.55 * flank_zone) * (0.45 + 0.55 * macro)
    # Subtle warm bay undertones along muzzle bridge & inner flank
    warm_muscle = np.clip(warm_muscle + 0.25 * dapple * upper_facing, 0.0, 1.0)

    # 5. Subtle earthy Bremen meadow dust / damp soil on ground-facing underside & hooves (z < 0.10)
    low_z = 1.0 - smoothstep(-0.01, 0.11, z)
    down_facing = smoothstep(0.35, -0.55, nz)
    dust_noise = smoothstep(0.30, 0.78, 0.6 * value_noise_3d(x * 22.0, y * 22.0, z * 22.0) + 0.4 * micro_speck)
    dust_mask = np.clip((low_z * (0.45 + 0.55 * down_facing) + hoof_mask * 0.55 * (1.0 - smoothstep(0.0, 0.14, z))) * (0.38 + 0.62 * dust_noise), 0.0, 0.85)

    # 6. Baked ground-contact Ambient Occlusion (strongly darkens downward-facing surfaces within 0-14 cm of Z=0!)
    ground_prox = 1.0 - smoothstep(-0.02, 0.15, z)
    ao_down = smoothstep(0.45, -0.65, nz)
    ground_ao = 1.0 - 0.76 * ground_prox * (0.38 + 0.62 * ao_down)
    # Extra crease AO where legs tuck against belly/chest
    leg_crease = smoothstep(0.18, -0.15, y) * (1.0 - smoothstep(0.28, 0.55, z)) * smoothstep(0.3, -0.4, ny)
    ground_ao *= (1.0 - 0.24 * leg_crease)
    ground_ao = np.clip(ground_ao, 0.18, 1.0)

    # ------------------------------------------------------------------
    # ALBEDO MAP (sRGB) -> horse_coat_albedo.webp
    # Rich dark thoroughbred black-bay (#161311 - #28211c) with real hair fiber streaks!
    # ------------------------------------------------------------------
    # Base coat colors in sRGB [0..1]
    c_deep_black = np.array([0.078, 0.068, 0.062], dtype=np.float32)    # #141110 shadow hair
    c_rich_coat = np.array([0.135, 0.114, 0.098], dtype=np.float32)     # #221d19 mid black-bay
    c_espresso = np.array([0.198, 0.142, 0.104], dtype=np.float32)      # #32241a warm chestnut muscle highlight
    c_hair_sheen = np.array([0.225, 0.192, 0.165], dtype=np.float32)    # #39312a fine specular hair fiber
    c_muzzle = np.array([0.148, 0.138, 0.132], dtype=np.float32)        # #262321 charcoal-velvet muzzle
    c_hoof_dark = np.array([0.115, 0.102, 0.092], dtype=np.float32)     # #1d1a17 dark keratin horn
    c_hoof_band = np.array([0.185, 0.162, 0.138], dtype=np.float32)     # #2f2923 keratin ridge highlight
    c_meadow_soil = np.array([0.175, 0.160, 0.122], dtype=np.float32)   # #2d291f earthy Bremen meadow dust/loam

    # Build base coat with directional fiber variation
    albedo = c_deep_black[None, None, :] + (c_rich_coat - c_deep_black)[None, None, :] * (0.35 + 0.65 * coat_grain[:, :, None])
    # Add warm espresso-chestnut muscle/flank undertones
    albedo = lerp(albedo, c_espresso[None, None, :] * (0.78 + 0.42 * coat_grain[:, :, None]), (warm_muscle * 0.52)[:, :, None])
    # Subtle fine individual brushed-hair sheen fibers catching low sun
    fiber_hi = smoothstep(0.60, 0.92, hair_fine_c) * (0.30 + 0.70 * upper_facing)
    albedo = lerp(albedo, c_hair_sheen[None, None, :], (fiber_hi * 0.28)[:, :, None])
    # Subtle dark dapples on rump/barrel
    dapple_mod = 0.90 + 0.18 * smoothstep(0.28, 0.74, dapple)
    albedo *= dapple_mod[:, :, None]

    # Velvety charcoal muzzle & nostrils (finer velvet grain)
    muzzle_col = c_muzzle[None, None, :] * (0.86 + 0.22 * micro_speck[:, :, None])
    albedo = lerp(albedo, muzzle_col, (muzzle_mask * 0.88)[:, :, None])

    # Ribbed dark keratin hooves (vertical tubules ONLY on curved wall, dark earthy sole where normal points along -Y!)
    hoof_sole = smoothstep(-0.45, -0.82, ny) * hoof_mask
    hoof_wall = hoof_mask * (1.0 - hoof_sole)
    hoof_vert = 0.5 + 0.5 * np.sin((x * 165.0 + z * 165.0) + value_noise_3d(x * 28.0, y * 10.0, z * 28.0) * 2.5)
    hoof_ring = 0.5 + 0.5 * np.sin(y * 120.0)
    hoof_wall_col = lerp(c_hoof_dark[None, None, :], c_hoof_band[None, None, :], (0.65 * hoof_vert + 0.35 * hoof_ring)[:, :, None] * 0.48)
    hoof_sole_col = np.array([0.075, 0.068, 0.056], dtype=np.float32)[None, None, :] * (0.85 + 0.28 * micro_speck[:, :, None])
    albedo = lerp(albedo, hoof_wall_col, hoof_wall[:, :, None])
    albedo = lerp(albedo, hoof_sole_col, hoof_sole[:, :, None])

    # Subtle earthy Bremen meadow dust/damp soil on underside & hooves
    albedo = lerp(albedo, c_meadow_soil[None, None, :] * (0.85 + 0.28 * micro_speck[:, :, None]), (dust_mask * 0.52)[:, :, None])

    # Apply baked ground-contact AO
    albedo = np.clip(albedo * ground_ao[:, :, None], 0.015, 0.95)

    # ------------------------------------------------------------------
    # NORMAL MAP (OpenGL Tangent Space) -> horse_coat_normal.webp
    # Delicate silky directional horsehair grain + subtle muscle/rib micro-relief + vertical hoof grooves
    # ------------------------------------------------------------------
    eps_b = 0.0018
    eps_t = 0.0040
    h_b_plus = lic_hair_field(pos + B * eps_b, T, freq=360.0, streak_len=0.044, taps=9)
    h_b_minus = lic_hair_field(pos - B * eps_b, T, freq=360.0, streak_len=0.044, taps=9)
    h_t_plus = lic_hair_field(pos + T * eps_t, T, freq=180.0, streak_len=0.055, taps=7)
    h_t_minus = lic_hair_field(pos - T * eps_t, T, freq=180.0, streak_len=0.055, taps=7)

    # Delicate fine brushed hair micro-grooves (NOT wet bumpy leather!)
    d_across = (h_b_plus - h_b_minus) * 0.78
    d_along = (h_t_plus - h_t_minus) * 0.18

    # Subtle anatomical ribcage & flank muscle micro-relief (on ribcage x in [-0.45, 0.22], upper flank)
    rib_zone = smoothstep(-0.48, -0.25, x) * (1.0 - smoothstep(0.10, 0.32, x)) * smoothstep(0.02, 0.28, y) * upper_facing
    rib_grad_x = np.cos(x * 112.0 + y * 14.0) * 0.09 * rib_zone
    coat_bump_w = (1.0 - 0.72 * muzzle_mask) * (1.0 - hoof_mask)
    d_across *= coat_bump_w
    d_along *= coat_bump_w

    # Vertical keratin hoof grooves on hoof wall only (zero noisy speckles on flat sole!)
    hoof_groove_grad = np.cos((x * 165.0 + z * 165.0) + value_noise_3d(x * 28.0, y * 10.0, z * 28.0) * 2.5) * 0.28 * hoof_wall

    # World-space perturbed normal: N' = normalize(N - d_across * B - d_along * T - rib - hoof)
    world_grad = (
        B * (d_across + hoof_groove_grad)[:, :, None]
        + T * d_along[:, :, None]
        + np.stack([rib_grad_x, np.zeros_like(rib_grad_x), np.zeros_like(rib_grad_x)], axis=-1)
    )
    # Project gradient onto UV tangent space (tu, tv)
    # Note: image rows flip vertically (V=0 at bottom in UV, top in image), and glTF expects +Y = up in UV (+V).
    # Since tu is +U and tv is +V, OpenGL tangent-space normal has:
    #   tx = -dot(world_grad, tu), ty = -dot(world_grad, tv), tz = 1.0
    nt_x = -np.sum(world_grad * tu, axis=2)
    nt_y = -np.sum(world_grad * tv, axis=2)
    nt_z = np.ones((res, res), dtype=np.float32)
    nt_len = np.sqrt(nt_x * nt_x + nt_y * nt_y + nt_z * nt_z)
    nt_x /= nt_len
    nt_y /= nt_len
    nt_z /= nt_len

    normal_rgb = np.stack([
        np.clip(nt_x * 0.5 + 0.5, 0.0, 1.0),
        np.clip(nt_y * 0.5 + 0.5, 0.0, 1.0),
        np.clip(nt_z * 0.5 + 0.5, 0.0, 1.0),
    ], axis=-1)

    # ------------------------------------------------------------------
    # ROUGHNESS / METALLIC MAP (Linear glTF MR: R=AO, G=Roughness, B=Metallic=0)
    # ------------------------------------------------------------------
    # Sleek brushed coat sheen (0.40-0.48) on sunlit shoulder/ribcage/rump (soft velvet sheen, not glossy plastic!)
    rough = 0.45 - 0.045 * (coat_grain - 0.5) - 0.025 * upper_facing + 0.035 * (1.0 - dapple)
    rough = np.clip(rough, 0.39, 0.51)
    # Matte velvety muzzle & ears (0.72-0.82)
    velvet = np.clip(muzzle_mask + 0.85 * ear_mask, 0.0, 1.0)
    rough = lerp(rough, 0.74 + 0.08 * micro_speck, velvet)
    # Dusty matte ground-contact underside (0.78-0.88)
    rough = lerp(rough, 0.80 + 0.08 * dust_noise, np.clip(dust_mask * 1.15 + (1.0 - ground_ao) * 0.45, 0.0, 0.92))
    # Satin dark keratin hooves (0.26 on wall, matte 0.82 on earthy hoof sole!)
    hoof_rough = 0.26 + 0.05 * (1.0 - hoof_vert) + 0.32 * dust_mask * hoof_wall
    rough = lerp(rough, hoof_rough, hoof_wall)
    rough = lerp(rough, 0.82, hoof_sole)
    rough = np.clip(rough, 0.24, 0.92)

    # Pack glTF ORM/MR: R=AO (ground_ao), G=Roughness, B=0 (non-metallic)
    mr_rgb = np.stack([
        np.clip(ground_ao, 0.0, 1.0),
        rough,
        np.zeros((res, res), dtype=np.float32),
    ], axis=-1)

    # Flip vertically (UV V=0 is bottom, PIL row 0 is top) and save as crisp WebP
    albedo_path = os.path.join(TEX_DIR, "horse_coat_albedo.webp")
    normal_path = os.path.join(TEX_DIR, "horse_coat_normal.webp")
    rough_path = os.path.join(TEX_DIR, "horse_coat_roughness.webp")

    Image.fromarray(np.round(albedo[::-1] * 255.0).astype(np.uint8), mode="RGB").save(albedo_path, "WEBP", quality=92)
    Image.fromarray(np.round(normal_rgb[::-1] * 255.0).astype(np.uint8), mode="RGB").save(normal_path, "WEBP", quality=94)
    Image.fromarray(np.round(mr_rgb[::-1] * 255.0).astype(np.uint8), mode="RGB").save(rough_path, "WEBP", quality=94)

    print(
        f"[CoatTex] Synthesized 3x 1024px WebP coat maps in {time.time() - t0:.2f}s "
        f"| albedo mean={np.round(albedo.mean((0,1)),3)}, rough=[{rough.min():.2f},{rough.mean():.2f},{rough.max():.2f}]"
    )
    return albedo_path, normal_path, rough_path


def synthesize_hair_texture():
    """
    Upgrade horse_black_hair_diffuse -> horse_hair_albedo.webp preserving exact hair-card
    alpha mask while painting coarse black-brown mane & tail strands with subtle warm
    espresso highlight fibers and slightly dusty ground tips.
    """
    orig_img = bpy.data.images.get("horse_black_hair_diffuse")
    if orig_img and orig_img.size[0] > 0:
        w, h = orig_img.size[0], orig_img.size[1]
        px = np.array(orig_img.pixels[:], dtype=np.float32).reshape(h, w, 4)
        alpha = px[:, :, 3]
    else:
        w = h = 1024
        alpha = np.ones((h, w), dtype=np.float32)

    # Hair cards run vertically along V (y axis) in standard equine hair sheets; check anisotropy
    ys = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    xs = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]

    # High-frequency coarse strand ridges across X, gentle wave along Y
    wave = 0.008 * np.sin(ys * 18.0 + xs * 25.0) + 0.004 * np.cos(ys * 37.0 - xs * 42.0)
    u_warp = xs + wave
    s1 = value_noise_3d(u_warp * 340.0, ys * 14.0, np.zeros_like(u_warp))
    s2 = value_noise_3d(u_warp * 150.0 + 11.3, ys * 8.0, np.ones_like(u_warp))
    s3 = value_noise_3d(u_warp * 680.0 - 4.7, ys * 22.0, np.full_like(u_warp, 2.0))
    strand = np.clip(0.45 * s1 + 0.35 * s2 + 0.20 * s3, 0.0, 1.0)
    strand_hi = smoothstep(0.58, 0.90, strand)

    c_root = np.array([0.055, 0.048, 0.045], dtype=np.float32)      # deep raven black
    c_mid = np.array([0.112, 0.092, 0.078], dtype=np.float32)       # coarse dark black-brown
    c_warm = np.array([0.215, 0.160, 0.118], dtype=np.float32)      # warm sun-bleached espresso fiber
    c_dust_tip = np.array([0.178, 0.158, 0.125], dtype=np.float32)  # slightly dusty meadow tips

    rgb = lerp(c_root[None, None, :], c_mid[None, None, :], (0.25 + 0.75 * strand[:, :, None]))
    rgb = lerp(rgb, c_warm[None, None, :], (strand_hi * 0.42)[:, :, None])

    # Subtle dusty lightening toward bottom tips (low V in Blender = row 0) & thinned alpha edges
    tip_mask = (1.0 - smoothstep(0.0, 0.28, ys)) * (0.45 + 0.55 * (1.0 - alpha))
    rgb = lerp(rgb, c_dust_tip[None, None, :], np.clip(tip_mask * 0.55, 0.0, 0.55)[:, :, None])

    rgba = np.concatenate([np.clip(rgb, 0.0, 1.0), np.clip(alpha, 0.0, 1.0)[:, :, None]], axis=-1)
    hair_path = os.path.join(TEX_DIR, "horse_hair_albedo.webp")
    # Flip vertically from Blender bottom-up to PIL top-down
    Image.fromarray(np.round(rgba[::-1] * 255.0).astype(np.uint8), mode="RGBA").save(hair_path, "WEBP", quality=92)
    print(f"[HairTex] Synthesized {w}x{h} horse_hair_albedo.webp (alpha preserved, mean={alpha.mean():.3f})")
    return hair_path


# ---------------------------------------------------------------------------
# 4. Wire Materials Cleanly for Principled BSDF & glTF 2.0 Export
# ---------------------------------------------------------------------------
def wire_materials(albedo_path, normal_path, rough_path, hair_path):
    def load_img(path, colorspace):
        img = bpy.data.images.load(path, check_existing=False)
        img.colorspace_settings.name = colorspace
        img.pack()
        return img

    img_albedo = load_img(albedo_path, "sRGB")
    img_normal = load_img(normal_path, "Non-Color")
    img_rough = load_img(rough_path, "Non-Color")
    img_hair = load_img(hair_path, "sRGB")

    # --- M_Body ---
    mat_body = bpy.data.materials["M_Body"]
    nt = mat_body.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (500, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (180, 0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 1.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.42

    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.location = (-360, 260)
    tex_col.image = img_albedo

    tex_mr = nt.nodes.new("ShaderNodeTexImage")
    tex_mr.location = (-360, -20)
    tex_mr.image = img_rough

    sep_mr = nt.nodes.new("ShaderNodeSeparateColor")
    sep_mr.location = (-80, -20)

    tex_nrm = nt.nodes.new("ShaderNodeTexImage")
    tex_nrm.location = (-360, -320)
    tex_nrm.image = img_normal

    nrm_map = nt.nodes.new("ShaderNodeNormalMap")
    nrm_map.location = (-60, -320)
    nrm_map.inputs["Strength"].default_value = 0.85

    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex_mr.outputs["Color"], sep_mr.inputs["Color"])
    nt.links.new(sep_mr.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep_mr.outputs["Blue"], bsdf.inputs["Metallic"])
    nt.links.new(tex_nrm.outputs["Color"], nrm_map.inputs["Color"])
    nt.links.new(nrm_map.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # --- M_Hair ---
    mat_hair = bpy.data.materials["M_Hair"]
    nt_h = mat_hair.node_tree
    nt_h.nodes.clear()

    out_h = nt_h.nodes.new("ShaderNodeOutputMaterial")
    out_h.location = (420, 0)
    bsdf_h = nt_h.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf_h.location = (140, 0)
    bsdf_h.inputs["Roughness"].default_value = 0.50
    bsdf_h.inputs["Metallic"].default_value = 0.0

    tex_h = nt_h.nodes.new("ShaderNodeTexImage")
    tex_h.location = (-220, 40)
    tex_h.image = img_hair

    nt_h.links.new(tex_h.outputs["Color"], bsdf_h.inputs["Base Color"])
    nt_h.links.new(tex_h.outputs["Alpha"], bsdf_h.inputs["Alpha"])
    nt_h.links.new(bsdf_h.outputs["BSDF"], out_h.inputs["Surface"])
    mat_hair.use_backface_culling = False

    # --- M_Eye ---
    mat_eye = bpy.data.materials.get("M_Eye")
    if mat_eye and mat_eye.node_tree:
        for n in mat_eye.node_tree.nodes:
            if n.type == "BSDF_PRINCIPLED":
                n.inputs["Base Color"].default_value = (0.025, 0.018, 0.012, 1.0)
                n.inputs["Roughness"].default_value = 0.08
                n.inputs["Metallic"].default_value = 0.02

    # Ensure active UV layer is UVMap on all 3 objects
    for name in ("SleepingHorse_Body", "SleepingHorse_Eyes", "SleepingHorse_Hair"):
        o = bpy.data.objects[name]
        if "UVMap" in o.data.uv_layers:
            o.data.uv_layers.active = o.data.uv_layers["UVMap"]
            o.data.uv_layers["UVMap"].active_render = True
        # Remove unused UVMap.001 to save GLB bytes!
        if "UVMap.001" in o.data.uv_layers:
            o.data.uv_layers.remove(o.data.uv_layers["UVMap.001"])


# ---------------------------------------------------------------------------
# 5. Export GLB (Draco Level 6 + WebP Textures + Shape Keys Preserved)
# ---------------------------------------------------------------------------
def export_glb():
    bpy.ops.object.select_all(action="DESELECT")
    targets = ["SleepingHorse_Body", "SleepingHorse_Eyes", "SleepingHorse_Hair"]
    for name in targets:
        obj = bpy.data.objects[name]
        obj.hide_viewport = False
        obj.hide_render = False
        obj.select_set(True)
    bpy.context.view_layer.objects.active = bpy.data.objects["SleepingHorse_Body"]

    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=85,
        export_morph=True,
        export_morph_normal=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
        export_draco_generic_quantization=12,
    )

    size_kb = os.path.getsize(GLB_OUT) / 1024.0
    # Inspect GLB JSON chunk to verify Draco, WebP, materials & morph targets
    with open(GLB_OUT, "rb") as f:
        magic, version, length = struct.unpack("<4sII", f.read(12))
        chunk_len, chunk_type = struct.unpack("<I4s", f.read(8))
        gltf = json.loads(f.read(chunk_len).decode("utf-8"))

    print(f"[Export] {GLB_OUT} -> {size_kb:.1f} KB ({size_kb/1024:.2f} MB)")
    print("[Export] extensionsUsed:", gltf.get("extensionsUsed"))
    print("[Export] images:", [(im.get("name"), im.get("mimeType")) for im in gltf.get("images", [])])
    for m in gltf.get("materials", []):
        pbr = m.get("pbrMetallicRoughness", {})
        print(
            f"[Export] mat {m.get('name')}: baseColorTex={pbr.get('baseColorTexture') is not None}, "
            f"mrTex={pbr.get('metallicRoughnessTexture') is not None}, "
            f"roughF={pbr.get('roughnessFactor')}, metalF={pbr.get('metallicFactor')}, "
            f"normalTex={m.get('normalTexture') is not None}"
        )
    for mesh in gltf.get("meshes", []):
        extras = mesh.get("extras", {})
        prims = mesh.get("primitives", [])
        n_targs = len(prims[0].get("targets", [])) if prims else 0
        print(f"[Export] mesh {mesh.get('name')}: targetNames={extras.get('targetNames')}, n_targets={n_targs}")


# ---------------------------------------------------------------------------
# 6. Render 2 EEVEE Verification Screenshots on Dark-Green Ground Plane
# ---------------------------------------------------------------------------
def render_verification_shots():
    scene = bpy.context.scene
    # Hide original standing horse/armature objects so only our 3 upgraded sleeping meshes render
    keep = {"SleepingHorse_Body", "SleepingHorse_Eyes", "SleepingHorse_Hair"}
    for o in bpy.data.objects:
        if o.name not in keep:
            o.hide_render = True
            o.hide_viewport = True

    # Add dark-green meadow ground plane at Z = 0
    bpy.ops.mesh.primitive_plane_add(size=12.0, location=(0.0, 0.0, 0.0))
    ground = bpy.context.active_object
    ground.name = "VerifyGround"
    gmat = bpy.data.materials.new("VerifyMeadowMat")
    gnt = gmat.node_tree
    gbsdf = gnt.nodes.get("Principled BSDF")
    gbsdf.inputs["Base Color"].default_value = (0.045, 0.088, 0.028, 1.0)
    gbsdf.inputs["Roughness"].default_value = 0.92
    ground.data.materials.append(gmat)

    # Set up warm low late-afternoon raking sunlight + sky world
    world = bpy.data.worlds.new("VerifyWorld")
    scene.world = world
    wnt = world.node_tree
    bg = wnt.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.28, 0.36, 0.48, 1.0)
    bg.inputs["Strength"].default_value = 0.95

    bpy.ops.object.light_add(type="SUN", location=(4.0, -4.0, 3.0))
    sun = bpy.context.active_object
    sun.data.energy = 4.2
    sun.data.color = (1.0, 0.90, 0.74)
    sun.data.angle = math.radians(1.8)
    sun.rotation_euler = (math.radians(66), math.radians(8), math.radians(-38))

    # Soft grass-bounce fill from camera/meadow side
    bpy.ops.object.light_add(type="AREA", location=(0.2, -2.8, 0.8))
    fill = bpy.context.active_object
    fill.data.energy = 28.0
    fill.data.size = 2.5
    fill.data.color = (0.55, 0.72, 0.42)
    fill.rotation_euler = (math.radians(78), 0.0, 0.0)

    # Camera helper
    bpy.ops.object.camera_add()
    cam = bpy.context.active_object
    scene.camera = cam
    cam.data.lens = 50.0

    def look_at(cam_obj, pos, target):
        from mathutils import Vector
        cam_obj.location = Vector(pos)
        direction = Vector(target) - cam_obj.location
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    # Configure EEVEE (Blender 5.x uses BLENDER_EEVEE)
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except Exception:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"

    # Shot 1: Low side-belly 3/4 view matching opening camera (check ground contact along entire body & legs!)
    look_at(cam, (0.35, -3.15, 0.55), (-0.05, 0.05, 0.24))
    scene.render.filepath = "/tmp/horse_verify_side.png"
    bpy.ops.render.render(write_still=True)

    # Shot 2: Close-up raking light over shoulder/ribcage/neck/head & hooves (check fur grain, sheen & flush turf contact!)
    cam.data.lens = 68.0
    look_at(cam, (0.72, -1.65, 0.48), (0.28, 0.16, 0.18))
    scene.render.filepath = "/tmp/horse_verify_close.png"
    bpy.ops.render.render(write_still=True)
    print("[Verify] Rendered /tmp/horse_verify_side.png and /tmp/horse_verify_close.png")


def main():
    bpy.ops.wm.open_mainfile(filepath=BLEND_PATH)
    settle_meshes()

    body = bpy.data.objects["SleepingHorse_Body"]
    pos_buf, nrm_buf, tu_buf, tv_buf, _ = rasterize_mesh_uv_buffers(body, res=1024)
    albedo_p, normal_p, rough_p = synthesize_coat_textures(pos_buf, nrm_buf, tu_buf, tv_buf)
    hair_p = synthesize_hair_texture()

    wire_materials(albedo_p, normal_p, rough_p, hair_p)
    export_glb()
    render_verification_shots()


if __name__ == "__main__":
    main()
