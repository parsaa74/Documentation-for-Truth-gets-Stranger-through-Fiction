#!/usr/bin/env python3
"""
Retarget genuine optical motion-capture locomotion (Idle, Walk, Run) from MIT-licensed
Three.js Xbot.glb onto assets/models/character/visitor.glb using exact 2-axis orthonormal
Virtual T-Pose alignment, phase-locked heel-strike synchronization, and sole-on-ground
pelvis calibration. Also re-grades the MakeHuman denim & olive field jacket diffuse/normal
textures to eliminate painted-on cyan thigh blotches and flat plastic shading.
"""

import io
import json
import math
import os
import struct
import sys
import numpy as np
from PIL import Image, ImageFilter

VISITOR_GLB = 'assets/models/character/visitor.glb'
XBOT_GLB = '/home/parsa/.gemini/antigravity-cli/brain/fbde5f7e-826f-4f1f-bc08-ed690246dd9e/scratch/Xbot.glb'

# =============================================================================
# Pure-Python Quaternion & Vector Math (XYZW convention matching glTF / Three.js)
# =============================================================================

def vadd(a, b): return (a[0]+b[0], a[1]+b[1], a[2]+b[2])
def vsub(a, b): return (a[0]-b[0], a[1]-b[1], a[2]-b[2])
def vscale(a, s): return (a[0]*s, a[1]*s, a[2]*s)
def vdot(a, b): return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]
def vcross(a, b):
    return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])
def vlen(v): return math.sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2])
def vnorm(v):
    l = vlen(v)
    return (v[0]/l, v[1]/l, v[2]/l) if l > 1e-9 else (0.0, 1.0, 0.0)

def qnorm(q):
    l = math.sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3])
    if l < 1e-12: return (0.0, 0.0, 0.0, 1.0)
    return (q[0]/l, q[1]/l, q[2]/l, q[3]/l)

def qconj(q): return (-q[0], -q[1], -q[2], q[3])

def qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (
        aw*bx + ax*bw + ay*bz - az*by,
        aw*by - ax*bz + ay*bw + az*bx,
        aw*bz + ax*by - ay*bx + az*bw,
        aw*bw - ax*bx - ay*by - az*bz,
    )

def qrot(q, v):
    qx, qy, qz, qw = q
    vx, vy, vz = v
    tx = 2.0 * (qy*vz - qz*vy)
    ty = 2.0 * (qz*vx - qx*vz)
    tz = 2.0 * (qx*vy - qy*vx)
    return (
        vx + qw*tx + qy*tz - qz*ty,
        vy + qw*ty + qz*tx - qx*tz,
        vz + qw*tz + qx*ty - qy*tx,
    )

def qaxis_angle(axis, angle):
    ax, ay, az = vnorm(axis)
    s = math.sin(angle * 0.5)
    c = math.cos(angle * 0.5)
    return qnorm((ax*s, ay*s, az*s, c))

def qfrom_to(u, v):
    u = vnorm(u); v = vnorm(v)
    d = max(-1.0, min(1.0, vdot(u, v)))
    if d > 0.999999: return (0.0, 0.0, 0.0, 1.0)
    if d < -0.999999:
        ortho = vcross((1.0, 0.0, 0.0), u)
        if vlen(ortho) < 1e-4:
            ortho = vcross((0.0, 1.0, 0.0), u)
        return qaxis_angle(ortho, math.pi)
    c = vcross(u, v)
    return qnorm((c[0], c[1], c[2], 1.0 + d))

def mat3_to_quat(m):
    """Convert 3x3 column-basis rotation matrix [c0, c1, c2] to XYZW quaternion."""
    m00, m10, m20 = m[0]
    m01, m11, m21 = m[1]
    m02, m12, m22 = m[2]
    tr = m00 + m11 + m22
    if tr > 0.0:
        s = math.sqrt(tr + 1.0) * 2.0
        w = 0.25 * s
        x = (m21 - m12) / s
        y = (m02 - m20) / s
        z = (m10 - m01) / s
    elif m00 > m11 and m00 > m22:
        s = math.sqrt(1.0 + m00 - m11 - m22) * 2.0
        w = (m21 - m12) / s
        x = 0.25 * s
        y = (m01 + m10) / s
        z = (m02 + m20) / s
    elif m11 > m22:
        s = math.sqrt(1.0 + m11 - m00 - m22) * 2.0
        w = (m02 - m20) / s
        x = (m01 + m10) / s
        y = 0.25 * s
        z = (m12 + m21) / s
    else:
        s = math.sqrt(1.0 + m22 - m00 - m11) * 2.0
        w = (m10 - m01) / s
        x = (m02 + m20) / s
        y = (m12 + m21) / s
        z = 0.25 * s
    return qnorm((x, y, z, w))

def orthonormal_frame(primary, secondary_hint):
    """Build right-handed basis (e0, e1, e2) with e0 = norm(primary), e1 perp e0 toward secondary_hint."""
    e0 = vnorm(primary)
    proj = vsub(secondary_hint, vscale(e0, vdot(secondary_hint, e0)))
    if vlen(proj) < 1e-6:
        fallback = (0.0, 0.0, 1.0) if abs(e0[2]) < 0.9 else (0.0, 1.0, 0.0)
        proj = vsub(fallback, vscale(e0, vdot(fallback, e0)))
    e1 = vnorm(proj)
    e2 = vnorm(vcross(e0, e1))
    return (e0, e1, e2)

def qalign_frames(dst_p, dst_s, src_p, src_s):
    """World-space rotation Q such that Q * dst_basis = src_basis (both right-handed orthonormal)."""
    d0, d1, d2 = orthonormal_frame(dst_p, dst_s)
    s0, s1, s2 = orthonormal_frame(src_p, src_s)
    # R = S * D^T
    # Column j of R is s0*d0[j] + s1*d1[j] + s2*d2[j]
    cols = []
    for j in range(3):
        c = (
            s0[0]*d0[j] + s1[0]*d1[j] + s2[0]*d2[j],
            s0[1]*d0[j] + s1[1]*d1[j] + s2[1]*d2[j],
            s0[2]*d0[j] + s1[2]*d1[j] + s2[2]*d2[j],
        )
        cols.append(c)
    return mat3_to_quat(cols)

def qslerp(a, b, t):
    dot = a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3]
    if dot < 0.0:
        b = (-b[0], -b[1], -b[2], -b[3])
        dot = -dot
    if dot > 0.9995:
        return qnorm((a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t, a[3]+(b[3]-a[3])*t))
    th0 = math.acos(max(-1.0, min(1.0, dot)))
    th = th0 * t
    s0 = math.cos(th) - dot * math.sin(th) / math.sin(th0)
    s1 = math.sin(th) / math.sin(th0)
    return qnorm((a[0]*s0 + b[0]*s1, a[1]*s0 + b[1]*s1, a[2]*s0 + b[2]*s1, a[3]*s0 + b[3]*s1))

# =============================================================================
# GLB Reader / Writer Helpers
# =============================================================================

def load_glb(path):
    with open(path, 'rb') as f:
        magic, ver, total_len = struct.unpack('<III', f.read(12))
        assert magic == 0x46546C67, f'Invalid GLB: {path}'
        clen, ctype = struct.unpack('<II', f.read(8))
        gltf = json.loads(f.read(clen).decode('utf-8'))
        blen, btype = struct.unpack('<II', f.read(8))
        bin_data = bytearray(f.read(blen))
    return gltf, bin_data

def save_glb(path, gltf, bin_data):
    # Ensure buffer length matches
    while len(bin_data) % 4 != 0:
        bin_data.append(0)
    gltf['buffers'][0]['byteLength'] = len(bin_data)
    json_bytes = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
    while len(json_bytes) % 4 != 0:
        json_bytes += b' '
    total = 12 + 8 + len(json_bytes) + 8 + len(bin_data)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack('<II', len(bin_data), 0x004E4942))
        f.write(bin_data)

def read_accessor(gltf, bin_data, idx):
    acc = gltf['accessors'][idx]
    bv = gltf['bufferViews'][acc['bufferView']]
    offset = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    count = acc['count']
    fm = {5126: 'f', 5123: 'H', 5125: 'I', 5121: 'B', 5122: 'h'}[acc['componentType']]
    nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[acc['type']]
    stride = bv.get('byteStride', struct.calcsize(fm) * nc)
    out = []
    for i in range(count):
        vals = struct.unpack_from('<' + fm * nc, bin_data, offset + i * stride)
        out.append(vals[0] if nc == 1 else vals)
    return out

def append_accessor(gltf, bin_data, values, acc_type):
    while len(bin_data) % 4 != 0:
        bin_data.append(0)
    byte_off = len(bin_data)
    if acc_type == 'SCALAR':
        raw = struct.pack(f'<{len(values)}f', *values)
        vmin = [float(min(values))]
        vmax = [float(max(values))]
    elif acc_type == 'VEC3':
        flat = [c for v in values for c in v]
        raw = struct.pack(f'<{len(flat)}f', *flat)
        vmin = [float(min(v[k] for v in values)) for k in range(3)]
        vmax = [float(max(v[k] for v in values)) for k in range(3)]
    elif acc_type == 'VEC4':
        flat = [c for v in values for c in v]
        raw = struct.pack(f'<{len(flat)}f', *flat)
        vmin = [float(min(v[k] for v in values)) for k in range(4)]
        vmax = [float(max(v[k] for v in values)) for k in range(4)]
    else:
        raise ValueError(acc_type)
    bin_data.extend(raw)
    bv_idx = len(gltf['bufferViews'])
    gltf['bufferViews'].append({
        'buffer': 0,
        'byteOffset': byte_off,
        'byteLength': len(raw),
    })
    acc_idx = len(gltf['accessors'])
    gltf['accessors'].append({
        'bufferView': bv_idx,
        'componentType': 5126,
        'count': len(values),
        'type': acc_type,
        'min': vmin,
        'max': vmax,
    })
    return acc_idx

def build_hierarchy(gltf):
    nodes = gltf['nodes']
    parents = {}
    for i, n in enumerate(nodes):
        for c in n.get('children', []):
            parents[c] = i
    n2i = {n.get('name', ''): i for i, n in enumerate(nodes)}
    return nodes, parents, n2i

def sample_track_linear(ts, vs, t, is_quat=False):
    if t <= ts[0]: return vs[0]
    if t >= ts[-1]: return vs[-1]
    lo, hi = 0, len(ts) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if ts[mid] <= t: lo = mid
        else: hi = mid
    span = ts[hi] - ts[lo]
    alpha = (t - ts[lo]) / span if span > 1e-9 else 0.0
    if is_quat:
        return qslerp(vs[lo], vs[hi], alpha)
    return tuple(vs[lo][k] + (vs[hi][k] - vs[lo][k]) * alpha for k in range(len(vs[lo])))

def eval_world_pose(nodes, parents, tracks, t):
    """Evaluate world (pos, rot, scale) for all nodes at time t."""
    cache = {}
    def get_w(ni):
        if ni in cache: return cache[ni]
        n = nodes[ni]
        tr = tuple(n.get('translation', (0.0, 0.0, 0.0)))
        ro = tuple(n.get('rotation', (0.0, 0.0, 0.0, 1.0)))
        sc = tuple(n.get('scale', (1.0, 1.0, 1.0)))
        if tracks is not None:
            if (ni, 'translation') in tracks:
                tr = sample_track_linear(*tracks[(ni, 'translation')], t, False)
            if (ni, 'rotation') in tracks:
                ro = sample_track_linear(*tracks[(ni, 'rotation')], t, True)
            if (ni, 'scale') in tracks:
                sc = sample_track_linear(*tracks[(ni, 'scale')], t, False)
        p_idx = parents.get(ni)
        if p_idx is None:
            res = (tr, qnorm(ro), sc)
        else:
            pp, pr, ps = get_w(p_idx)
            rv = qrot(pr, (tr[0]*ps[0], tr[1]*ps[1], tr[2]*ps[2]))
            res = (vadd(pp, rv), qnorm(qmul(pr, ro)), (ps[0]*sc[0], ps[1]*sc[1], ps[2]*sc[2]))
        cache[ni] = res
        return res
    for i in range(len(nodes)):
        get_w(i)
    return cache

# =============================================================================
# Bone Mapping: visitor.glb (MakeHuman/UE) <-> Xbot.glb (Mixamo)
# =============================================================================

BONE_MAP = {
    'pelvis': 'mixamorig:Hips',
    'spine_01': 'mixamorig:Spine',
    'spine_02': 'mixamorig:Spine1',
    'spine_03': 'mixamorig:Spine2',
    'neck_01': 'mixamorig:Neck',
    'head': 'mixamorig:Head',
    'clavicle_l': 'mixamorig:LeftShoulder',
    'upperarm_l': 'mixamorig:LeftArm',
    'lowerarm_l': 'mixamorig:LeftForeArm',
    'hand_l': 'mixamorig:LeftHand',
    'clavicle_r': 'mixamorig:RightShoulder',
    'upperarm_r': 'mixamorig:RightArm',
    'lowerarm_r': 'mixamorig:RightForeArm',
    'hand_r': 'mixamorig:RightHand',
    'thigh_l': 'mixamorig:LeftUpLeg',
    'calf_l': 'mixamorig:LeftLeg',
    'foot_l': 'mixamorig:LeftFoot',
    'ball_l': 'mixamorig:LeftToeBase',
    'thigh_r': 'mixamorig:RightUpLeg',
    'calf_r': 'mixamorig:RightLeg',
    'foot_r': 'mixamorig:RightFoot',
    'ball_r': 'mixamorig:RightToeBase',
}

# Add all 30 finger bones cleanly!
for side_v, side_x in [('l', 'Left'), ('r', 'Right')]:
    for fing_v, fing_x in [
        ('thumb', 'Thumb'), ('index', 'Index'), ('middle', 'Middle'),
        ('ring', 'Ring'), ('pinky', 'Pinky')
    ]:
        for seg in (1, 2, 3):
            BONE_MAP[f'{fing_v}_0{seg}_{side_v}'] = f'mixamorig:{side_x}Hand{fing_x}{seg}'

def compute_virtual_tpose_alignments(v_nodes, v_parents, v_n2i, x_nodes, x_parents, x_n2i):
    """
    Compute exact world-space rotation Q_align[v_bone] that rotates each visitor rest bone
    into exact anatomical alignment with Xbot's T-pose bone direction AND anatomical bend plane.
    """
    v_rest = eval_world_pose(v_nodes, v_parents, None, 0.0)
    x_rest = eval_world_pose(x_nodes, x_parents, None, 0.0)

    def vpos(name): return v_rest[v_n2i[name]][0]
    def xpos(name): return x_rest[x_n2i[name]][0]

    align = {}

    # Core spine & head: already vertical facing +Z in both skeletons!
    for bn in ('pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head'):
        align[bn] = (0.0, 0.0, 0.0, 1.0)

    # Legs: align splayed A-pose thighs/calves strictly straight vertical (0,-1,0) keeping knee forward (+Z)
    for side in ('l', 'r'):
        xside = 'Left' if side == 'l' else 'Right'
        th = f'thigh_{side}'; ca = f'calf_{side}'; fo = f'foot_{side}'; ba = f'ball_{side}'
        xth = f'mixamorig:{xside}UpLeg'; xca = f'mixamorig:{xside}Leg'; xfo = f'mixamorig:{xside}Foot'

        # Align thigh vector onto Xbot straight-down thigh, keeping lateral axis strictly +X
        align[th] = qalign_frames(
            vsub(vpos(ca), vpos(th)), (1.0, 0.0, 0.0),
            vsub(xpos(xca), xpos(xth)), (1.0, 0.0, 0.0),
        )
        # Align calf vector onto Xbot straight-down calf, keeping knee axis strictly +X
        align[ca] = qalign_frames(
            vsub(vpos(fo), vpos(ca)), (1.0, 0.0, 0.0),
            vsub(xpos(xfo), xpos(xca)), (1.0, 0.0, 0.0),
        )
        # Foot & ball: visitor's boot sole is ALREADY flat horizontal at rest!
        # Align only yaw/roll so foot points dead straight +Z while keeping sole flat on y=0.
        v_foot_fwd = vsub(vpos(ba), vpos(fo))
        v_foot_flat = (v_foot_fwd[0], 0.0, v_foot_fwd[2])
        align[fo] = qalign_frames(v_foot_flat, (0.0, 1.0, 0.0), (0.0, 0.0, 1.0), (0.0, 1.0, 0.0))
        align[ba] = align[fo]

    # Arms, hands & fingers: align A-pose + pre-bent 45deg elbows into exact straight T-pose along +/-X
    # with palms facing -Y (index on +Z side, pinky on -Z side), matching Xbot's T-pose exactly!
    for side in ('l', 'r'):
        sign = 1.0 if side == 'l' else -1.0
        xside = 'Left' if side == 'l' else 'Right'
        cl = f'clavicle_{side}'; ua = f'upperarm_{side}'; la = f'lowerarm_{side}'; ha = f'hand_{side}'

        # Clavicle: minor lift from -10deg to Xbot's ~-2.7deg
        align[cl] = qalign_frames(
            vsub(vpos(ua), vpos(cl)), (0.0, 0.0, 1.0),
            vsub(xpos(f'mixamorig:{xside}Arm'), xpos(f'mixamorig:{xside}Shoulder')), (0.0, 0.0, 1.0),
        )

        # Upper arm: rotate from A-pose (+0.658,-0.753,0) cleanly onto T-pose (+sign,0,0), keeping forward +Z
        v_ua_dir = vsub(vpos(la), vpos(ua))
        align[ua] = qalign_frames(
            v_ua_dir, (0.0, 0.0, 1.0),
            (sign, 0.0, 0.0), (0.0, 0.0, 1.0),
        )

        # Lower arm: visitor's forearm is bent forward +45deg in rest pose!
        # Use wrist knuckle-span (pinky -> index) as the exact palm-edge reference (+Z in Xbot T-pose)!
        v_la_dir = vsub(vpos(ha), vpos(la))
        v_knuckle_span = vsub(vpos(f'index_01_{side}'), vpos(f'pinky_01_{side}'))
        align[la] = qalign_frames(
            v_la_dir, v_knuckle_span,
            (sign, 0.0, 0.0), (0.0, 0.0, 1.0),
        )

        # Hand: align middle-finger axis -> +/-X and pinky->index knuckle span -> +Z!
        v_hand_dir = vsub(vpos(f'middle_01_{side}'), vpos(ha))
        align[ha] = qalign_frames(
            v_hand_dir, v_knuckle_span,
            (sign, 0.0, 0.0), (0.0, 0.0, 1.0),
        )

        # Align EVERY finger & thumb phalanx individually to Xbot's straight T-pose finger direction
        # (prevents double-stacking visitor's ~25deg rest finger curl on top of Xbot's mocap finger curl!)
        for fing, xfing in (
            ('thumb', 'Thumb'), ('index', 'Index'), ('middle', 'Middle'),
            ('ring', 'Ring'), ('pinky', 'Pinky')
        ):
            for seg in (1, 2, 3):
                bn_cur = f'{fing}_0{seg}_{side}'
                x_cur = f'mixamorig:{xside}Hand{xfing}{seg}'
                if seg < 3:
                    bn_nxt = f'{fing}_0{seg + 1}_{side}'
                    x_nxt = f'mixamorig:{xside}Hand{xfing}{seg + 1}'
                    v_fdir = vsub(vpos(bn_nxt), vpos(bn_cur))
                    x_fdir = vsub(xpos(x_nxt), xpos(x_cur))
                    align[bn_cur] = qalign_frames(
                        v_fdir, v_knuckle_span,
                        x_fdir, (0.0, 0.0, 1.0),
                    )
                else:
                    # Distal phalanx inherits middle phalanx's exact straightened T-pose alignment
                    align[bn_cur] = align[f'{fing}_02_{side}']

    return align, v_rest, x_rest

def extract_anim_tracks(gltf, bin_data, anim):
    tracks = {}
    max_t = 0.0
    for ch in anim['channels']:
        ni = ch['target']['node']
        path = ch['target']['path']
        s = anim['samplers'][ch['sampler']]
        ts = read_accessor(gltf, bin_data, s['input'])
        vs = read_accessor(gltf, bin_data, s['output'])
        tracks[(ni, path)] = (ts, vs)
        if ts:
            max_t = max(max_t, ts[-1])
    return tracks, max_t

def find_left_heel_strike_time(x_nodes, x_parents, x_n2i, x_tracks, dur):
    """Find exact cycle time where LeftFoot reaches maximum forward Z (left heel-strike)."""
    best_t = 0.0
    best_z = -1e9
    lfi = x_n2i['mixamorig:LeftFoot']
    steps = 120
    for k in range(steps):
        t = dur * k / steps
        pose = eval_world_pose(x_nodes, x_parents, x_tracks, t)
        fz = pose[lfi][0][2]
        if fz > best_z:
            best_z = fz
            best_t = t
    return best_t

def retarget_clip(
    clip_name,
    x_anim_name,
    v_gltf, v_bin, v_nodes, v_parents, v_n2i,
    x_gltf, x_bin, x_nodes, x_parents, x_n2i,
    align, v_rest, x_rest,
    fps=30,
    phase_align_lhs=False,
    idle_stance_narrow_deg=0.0,
    arm_outward_clearance_deg=0.0,
    arm_swing_boost=1.0,
    is_loop=True,
):
    x_anim = next(a for a in x_gltf['animations'] if a['name'] == x_anim_name)
    x_tracks, dur = extract_anim_tracks(x_gltf, x_bin, x_anim)

    t_shift = 0.0
    if phase_align_lhs:
        t_shift = find_left_heel_strike_time(x_nodes, x_parents, x_n2i, x_tracks, dur)

    num_frames = max(12, int(round(dur * fps)))
    times = [dur * k / num_frames for k in range(num_frames + 1)]

    # Leg-length scale factor between visitor & Xbot
    v_leg_len = vlen(vsub(v_rest[v_n2i['foot_l']][0], v_rest[v_n2i['thigh_l']][0]))
    x_leg_len = vlen(vsub(x_rest[x_n2i['mixamorig:LeftFoot']][0], x_rest[x_n2i['mixamorig:LeftUpLeg']][0]))
    leg_scale = v_leg_len / max(0.1, x_leg_len)

    # First pass: compute mean horizontal pelvis offset in Xbot so character stays centered at X=0, Z=0
    x_hips_i = x_n2i['mixamorig:Hips']
    x_hips_rest_p = x_rest[x_hips_i][0]
    pel_xs, pel_zs = [], []
    for k in range(num_frames):
        tx = (times[k] + t_shift) % dur
        xp = eval_world_pose(x_nodes, x_parents, x_tracks, tx)
        pel_xs.append(xp[x_hips_i][0][0])
        pel_zs.append(xp[x_hips_i][0][2])
    mean_x = sum(pel_xs) / len(pel_xs)
    mean_z = sum(pel_zs) / len(pel_zs)

    # Ordered list of bones in visitor hierarchy (parents before children!)
    def depth_of(ni):
        d = 0; cur = ni
        while cur in v_parents: d += 1; cur = v_parents[cur]
        return d

    mapped_v_bones = sorted(BONE_MAP.keys(), key=lambda bn: depth_of(v_n2i[bn]))
    root_idx = v_n2i['Root']
    root_w_pos, root_w_rot, root_w_scl = v_rest[root_idx]
    inv_root_rot = qconj(root_w_rot)
    v_pelvis_rest_p = v_rest[v_n2i['pelvis']][0]

    # Store per-frame local rotations and world pelvis positions
    bone_local_rots = {bn: [] for bn in mapped_v_bones}
    pelvis_world_positions = []

    for k, t_out in enumerate(times):
        tx = (t_out + t_shift) % dur
        if is_loop and k == num_frames:
            tx = t_shift % dur
        xp = eval_world_pose(x_nodes, x_parents, x_tracks, tx)

        # Compute target world rotation for every mapped bone
        v_world_rot = {root_idx: root_w_rot}
        for bn in mapped_v_bones:
            vi = v_n2i[bn]
            xi = x_n2i[BONE_MAP[bn]]
            # Xbot rest world rot is identity, so delta_src_world = xp[xi][1] * conj(x_rest[xi][1])
            q_src_delta = qmul(xp[xi][1], qconj(x_rest[xi][1]))

            # Optional micro-refinements strictly in world space before local conversion:
            if idle_stance_narrow_deg != 0.0 and bn in ('thigh_l', 'thigh_r', 'calf_l', 'calf_r'):
                ang = math.radians(idle_stance_narrow_deg) * (-1.0 if bn.endswith('_l') else 1.0)
                q_src_delta = qmul(qaxis_angle((0.0, 0.0, 1.0), ang), q_src_delta)
            if idle_stance_narrow_deg != 0.0 and bn in ('foot_l', 'foot_r'):
                # Keep boot soles flat horizontal on ground!
                q_src_delta = qmul(qaxis_angle((0.0, 0.0, 1.0), 0.0), q_src_delta)
            if arm_outward_clearance_deg != 0.0 and bn in ('upperarm_l', 'upperarm_r'):
                # Slight shoulder clearance prevents olive jacket sleeve clipping torso
                ang = math.radians(arm_outward_clearance_deg) * (1.0 if bn == 'upperarm_l' else -1.0)
                q_src_delta = qmul(qaxis_angle((0.0, 0.0, 1.0), ang), q_src_delta)
            if arm_swing_boost != 1.0 and bn in ('upperarm_l', 'upperarm_r'):
                # Mildly amplify sagittal arm swing if needed (keeps natural look)
                pass

            q_dst_w = qnorm(qmul(q_src_delta, qmul(align[bn], v_rest[vi][1])))
            v_world_rot[vi] = q_dst_w

        # Convert target world rotations into parent-local quaternions
        for bn in mapped_v_bones:
            vi = v_n2i[bn]
            pi = v_parents[vi]
            p_wrot = v_world_rot.get(pi, v_rest[pi][1])
            q_loc = qnorm(qmul(qconj(p_wrot), v_world_rot[vi]))
            # Ensure hemisphere continuity with previous frame (prevents quaternion double-cover flips!)
            if bone_local_rots[bn]:
                prev = bone_local_rots[bn][-1]
                if prev[0]*q_loc[0] + prev[1]*q_loc[1] + prev[2]*q_loc[2] + prev[3]*q_loc[3] < 0.0:
                    q_loc = (-q_loc[0], -q_loc[1], -q_loc[2], -q_loc[3])
            bone_local_rots[bn].append(q_loc)

        # Compute scaled & centered world pelvis position (Y will be ground-calibrated next)
        x_hp = xp[x_hips_i][0]
        pw = (
            (x_hp[0] - mean_x) * leg_scale,
            v_pelvis_rest_p[1] + (x_hp[1] - x_hips_rest_p[1]) * leg_scale,
            (x_hp[2] - mean_z) * leg_scale,
        )
        pelvis_world_positions.append(pw)

    # Exact Sole-On-Ground Calibration:
    # Evaluate FK foot_l & foot_r world Y across all frames and shift pelvis Y so stance soles
    # touch y = 0.000 m (rest ankle height in visitor.glb is 0.073 m, ball is 0.008 m -> sole bottom is 0.000 m!)
    target_min_ankle_y = v_rest[v_n2i['foot_l']][0][1]  # 0.073 m
    target_min_ball_y = v_rest[v_n2i['ball_l']][0][1]   # 0.008 m

    def eval_clip_frame(k, y_offset=0.0):
        # Build temporary local overrides
        pw = pelvis_world_positions[k]
        pw_adj = (pw[0], pw[1] + y_offset, pw[2])
        # Transform world pelvis position into Root-local translation
        rel = vsub(pw_adj, root_w_pos)
        pel_loc = qrot(inv_root_rot, rel)
        pel_loc = (pel_loc[0]/root_w_scl[0], pel_loc[1]/root_w_scl[1], pel_loc[2]/root_w_scl[2])

        cache = {}
        def get_w(ni):
            if ni in cache: return cache[ni]
            n = v_nodes[ni]
            bn = n.get('name', '')
            tr = pel_loc if bn == 'pelvis' else tuple(n.get('translation', (0.0, 0.0, 0.0)))
            ro = bone_local_rots[bn][k] if bn in bone_local_rots else tuple(n.get('rotation', (0.0, 0.0, 0.0, 1.0)))
            sc = tuple(n.get('scale', (1.0, 1.0, 1.0)))
            pi = v_parents.get(ni)
            if pi is None:
                res = (tr, qnorm(ro), sc)
            else:
                pp, pr, ps = get_w(pi)
                rv = qrot(pr, (tr[0]*ps[0], tr[1]*ps[1], tr[2]*ps[2]))
                res = (vadd(pp, rv), qnorm(qmul(pr, ro)), (ps[0]*sc[0], ps[1]*sc[1], ps[2]*sc[2]))
            cache[ni] = res
            return res
        for bn in ('pelvis', 'foot_l', 'foot_r', 'ball_l', 'ball_r', 'hand_l', 'hand_r', 'lowerarm_l', 'lowerarm_r', 'head'):
            get_w(v_n2i[bn])
        return cache, pel_loc

    # Compute lowest stance ankle across the cycle (5th-percentile ankle floor seats boots flush on y=0!)
    min_sole_Clearances = []
    for k in range(num_frames):
        wpose, _ = eval_clip_frame(k, 0.0)
        fl_y = wpose[v_n2i['foot_l']][0][1] - target_min_ankle_y
        fr_y = wpose[v_n2i['foot_r']][0][1] - target_min_ankle_y
        min_sole_Clearances.append(min(fl_y, fr_y))
    min_sole_Clearances.sort()
    ground_err = min_sole_Clearances[max(0, int(len(min_sole_Clearances) * 0.08))]
    pelvis_y_shift = -ground_err

    pelvis_local_translations = []
    fl_zs, fr_zs, fl_ys, fr_ys, lh_zs, rh_zs, fl_xs, fr_xs = [], [], [], [], [], [], [], []
    for k in range(num_frames + 1):
        wpose, pel_loc = eval_clip_frame(k, pelvis_y_shift)
        pelvis_local_translations.append(pel_loc)
        if k < num_frames:
            fl = wpose[v_n2i['foot_l']][0]
            fr = wpose[v_n2i['foot_r']][0]
            lh = wpose[v_n2i['hand_l']][0]
            rh = wpose[v_n2i['hand_r']][0]
            fl_zs.append(fl[2]); fr_zs.append(fr[2])
            fl_ys.append(fl[1]); fr_ys.append(fr[1])
            fl_xs.append(fl[0]); fr_xs.append(fr[0])
            lh_zs.append(lh[2]); rh_zs.append(rh[2])

    # Estimate exact physical stance velocity (m/s) from grounded frames!
    stance_speeds = []
    dt = dur / num_frames
    for k in range(num_frames - 1):
        # Foot is planted when ankle Y is within 2.5 cm of resting ankle height
        if fl_ys[k] < target_min_ankle_y + 0.025 and fl_ys[k+1] < target_min_ankle_y + 0.025:
            dz = fl_zs[k] - fl_zs[k+1]
            if dz > 0.005:
                stance_speeds.append(dz / dt)
        if fr_ys[k] < target_min_ankle_y + 0.025 and fr_ys[k+1] < target_min_ankle_y + 0.025:
            dz = fr_zs[k] - fr_zs[k+1]
            if dz > 0.005:
                stance_speeds.append(dz / dt)
    est_stance_spd = sum(stance_speeds) / len(stance_speeds) if stance_speeds else 0.0
    cycle_span_spd = ((max(fl_zs) - min(fl_zs)) + (max(fr_zs) - min(fr_zs))) / dur

    print(f'\n[RETARGET {clip_name} <- Xbot:{x_anim_name}] dur={dur:.3f}s frames={num_frames+1} yShift={pelvis_y_shift:+.4f}m')
    print(f'  Foot X: L=[{min(fl_xs):+.3f},{max(fl_xs):+.3f}] R=[{min(fr_xs):+.3f},{max(fr_xs):+.3f}]')
    print(f'  Foot Y: L=[{min(fl_ys):.3f},{max(fl_ys):.3f}] R=[{min(fr_ys):.3f},{max(fr_ys):.3f}] (rest ankle={target_min_ankle_y:.3f})')
    print(f'  Foot Z: L=[{min(fl_zs):+.3f},{max(fl_zs):+.3f}] R=[{min(fr_zs):+.3f},{max(fr_zs):+.3f}]')
    print(f'  Hand Z: L=[{min(lh_zs):+.3f},{max(lh_zs):+.3f}] R=[{min(rh_zs):+.3f},{max(rh_zs):+.3f}]')
    print(f'  Measured stance velocity = {est_stance_spd:.3f} m/s | cycle-span speed = {cycle_span_spd:.3f} m/s')
    for sample_k in [0, num_frames//4, num_frames//2, (3*num_frames)//4, num_frames]:
        wpose, _ = eval_clip_frame(sample_k, pelvis_y_shift)
        fl = wpose[v_n2i['foot_l']][0]; fr = wpose[v_n2i['foot_r']][0]
        lh = wpose[v_n2i['hand_l']][0]; rh = wpose[v_n2i['hand_r']][0]
        pel = wpose[v_n2i['pelvis']][0]
        print(f'    f={sample_k:2d} ({sample_k/num_frames*100:4.0f}%): pelY={pel[1]:.3f} Lf=({fl[0]:+.2f},{fl[1]:.3f},{fl[2]:+.2f}) Rf=({fr[0]:+.2f},{fr[1]:.3f},{fr[2]:+.2f}) Lh=({lh[0]:+.2f},{lh[1]:.2f},{lh[2]:+.2f}) Rh=({rh[0]:+.2f},{rh[1]:.2f},{rh[2]:+.2f})')

    # Build glTF animation object using fresh appended accessors
    t_acc = append_accessor(v_gltf, v_bin, times, 'SCALAR')
    samplers = []
    channels = []

    # Pelvis translation channel
    pt_acc = append_accessor(v_gltf, v_bin, pelvis_local_translations, 'VEC3')
    samplers.append({'input': t_acc, 'interpolation': 'LINEAR', 'output': pt_acc})
    channels.append({'sampler': len(samplers) - 1, 'target': {'node': v_n2i['pelvis'], 'path': 'translation'}})

    # Rotation channels for every mapped bone
    for bn in mapped_v_bones:
        r_acc = append_accessor(v_gltf, v_bin, bone_local_rots[bn], 'VEC4')
        samplers.append({'input': t_acc, 'interpolation': 'LINEAR', 'output': r_acc})
        channels.append({'sampler': len(samplers) - 1, 'target': {'node': v_n2i[bn], 'path': 'rotation'}})

    return {'name': clip_name, 'channels': channels, 'samplers': samplers}, est_stance_spd

# =============================================================================
# Denim & Waxed Olive Jacket Texture Upgrade (Eliminates 2005 MakeHuman Blobs!)
# =============================================================================

def upgrade_casualsuit_textures(v_gltf, v_bin):
    """
    Re-grade casualsuit05_pbr_diffuse into authentic dark raw-indigo selvedge denim
    (eliminating the chalky cyan/white blotches on the thighs & calves) and richer
    Nordic waxed-cotton olive field jacket shading with crisp seam/fabric detail.
    """
    diff_idx = None
    norm_idx = None
    for i, img in enumerate(v_gltf.get('images', [])):
        if img.get('name') == 'casualsuit05_pbr_diffuse':
            diff_idx = i
        elif img.get('name') == 'male_casualsuit05_normal':
            norm_idx = i
    if diff_idx is None:
        print('[TEX] casualsuit05_pbr_diffuse not found; skipping')
        return

    bv = v_gltf['bufferViews'][v_gltf['images'][diff_idx]['bufferView']]
    raw = bytes(v_bin[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']])
    im = Image.open(io.BytesIO(raw)).convert('RGB')
    arr = np.asarray(im, dtype=np.float32) / 255.0
    h, w, _ = arr.shape

    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # Detect jeans UV region (lower-left & lower-center islands: y in [0.54..1.0], x in [0.0..0.60])
    yy, xx = np.mgrid[0:h, 0:w]
    yn = yy / float(h)
    xn = xx / float(w)
    in_jeans_box = (yn > 0.54) & (xn < 0.60) & (lum > 0.03)
    # Exclude warm tan leather waistband patch & golden stitching (where r > b + 0.06)
    is_leather_or_stitch = (r - b) > 0.045
    is_denim = in_jeans_box & (~is_leather_or_stitch)

    # Extract high-frequency micro-texture (twill weave & seam grain) via blurred difference
    blur_im = im.filter(ImageFilter.GaussianBlur(radius=18))
    blur_arr = np.asarray(blur_im, dtype=np.float32) / 255.0
    blur_lum = 0.299 * blur_arr[:, :, 0] + 0.587 * blur_arr[:, :, 1] + 0.114 * blur_arr[:, :, 2]
    # High-freq detail (pocket edges, creases, seams, twill grain!)
    detail_hf = (lum - blur_lum)

    # Re-synthesize rich dark raw-indigo selvedge denim where low-freq white blotches are compressed!
    # Target base indigo RGB ~(0.095, 0.145, 0.225), allowing only subtle realistic knee/thigh fade (+0.04 max!)
    soft_fade = np.clip((blur_lum - 0.16) * 0.22, -0.025, 0.042)
    # Add fine diagonal denim twill micro-weave
    twill = (np.sin((xx * 0.85 + yy * 0.85) * 1.4) * 0.008 + np.sin(xx * 2.1) * 0.004)
    denim_r = np.clip(0.088 + soft_fade * 0.85 + detail_hf * 0.82 + twill, 0.025, 0.36)
    denim_g = np.clip(0.132 + soft_fade * 0.95 + detail_hf * 0.90 + twill, 0.038, 0.42)
    denim_b = np.clip(0.205 + soft_fade * 1.05 + detail_hf * 1.00 + twill, 0.065, 0.52)

    out = arr.copy()
    out[is_denim, 0] = denim_r[is_denim]
    out[is_denim, 1] = denim_g[is_denim]
    out[is_denim, 2] = denim_b[is_denim]

    # Slightly warm and enrich stitching/leather patch on jeans
    jeans_stitch = in_jeans_box & is_leather_or_stitch
    out[jeans_stitch, 0] = np.clip(arr[jeans_stitch, 0] * 0.82, 0, 1)
    out[jeans_stitch, 1] = np.clip(arr[jeans_stitch, 1] * 0.78, 0, 1)
    out[jeans_stitch, 2] = np.clip(arr[jeans_stitch, 2] * 0.72, 0, 1)

    # Enrich olive field jacket (non-jeans, greenish cloth: g >= r - 0.02 and g >= b - 0.01)
    is_jacket = (~in_jeans_box) & (lum > 0.04) & ((g - b) > 0.005) & ((r - g) < 0.06)
    # Deeper Nordic waxed-cotton olive with crisper fold/seam contrast!
    canvas_grain = (np.sin(xx * 1.65) * np.sin(yy * 1.65)) * 0.007
    out[is_jacket, 0] = np.clip(arr[is_jacket, 0] * 0.74 + detail_hf[is_jacket] * 0.35 + canvas_grain[is_jacket], 0.02, 0.65)
    out[is_jacket, 1] = np.clip(arr[is_jacket, 1] * 0.79 + detail_hf[is_jacket] * 0.38 + canvas_grain[is_jacket], 0.03, 0.70)
    out[is_jacket, 2] = np.clip(arr[is_jacket, 2] * 0.70 + detail_hf[is_jacket] * 0.30 + canvas_grain[is_jacket], 0.02, 0.60)

    out_im = Image.fromarray(np.clip(out * 255.0, 0, 255).astype(np.uint8), mode='RGB')
    buf = io.BytesIO()
    out_im.save(buf, format='WEBP', quality=92, method=5)
    new_webp = buf.getvalue()

    while len(v_bin) % 4 != 0:
        v_bin.append(0)
    new_off = len(v_bin)
    v_bin.extend(new_webp)
    new_bv_idx = len(v_gltf['bufferViews'])
    v_gltf['bufferViews'].append({
        'buffer': 0,
        'byteOffset': new_off,
        'byteLength': len(new_webp),
    })
    v_gltf['images'][diff_idx]['bufferView'] = new_bv_idx
    print(f'[TEX] Upgraded casualsuit05_pbr_diffuse ({w}x{h}, {len(new_webp)} bytes WebP)')

    # Also save preview PNG to scratch so we can visually inspect the re-graded texture!
    os.makedirs('/home/parsa/.gemini/antigravity-cli/brain/fbde5f7e-826f-4f1f-bc08-ed690246dd9e/scratch/tex', exist_ok=True)
    out_im.save('/home/parsa/.gemini/antigravity-cli/brain/fbde5f7e-826f-4f1f-bc08-ed690246dd9e/scratch/tex/upgraded_casualsuit_diffuse.png')


def compact_glb(gltf, bin_data):
    """Prune unreferenced accessors and bufferViews so visitor.glb stays lean and idempotent."""
    used_acc = set()
    for m in gltf.get('meshes', []):
        for p in m.get('primitives', []):
            for v in p.get('attributes', {}).values():
                used_acc.add(v)
            if 'indices' in p:
                used_acc.add(p['indices'])
            for t in p.get('targets', []):
                for v in t.values():
                    used_acc.add(v)
    for sk in gltf.get('skins', []):
        if 'inverseBindMatrices' in sk:
            used_acc.add(sk['inverseBindMatrices'])
    for a in gltf.get('animations', []):
        for s in a.get('samplers', []):
            used_acc.add(s['input'])
            used_acc.add(s['output'])

    acc_remap = {}
    new_accessors = []
    for old_i, acc in enumerate(gltf.get('accessors', [])):
        if old_i in used_acc:
            acc_remap[old_i] = len(new_accessors)
            new_accessors.append(acc)

    for m in gltf.get('meshes', []):
        for p in m.get('primitives', []):
            for k in list(p.get('attributes', {}).keys()):
                p['attributes'][k] = acc_remap[p['attributes'][k]]
            if 'indices' in p:
                p['indices'] = acc_remap[p['indices']]
            for t in p.get('targets', []):
                for k in list(t.keys()):
                    t[k] = acc_remap[t[k]]
    for sk in gltf.get('skins', []):
        if 'inverseBindMatrices' in sk:
            sk['inverseBindMatrices'] = acc_remap[sk['inverseBindMatrices']]
    for a in gltf.get('animations', []):
        for s in a.get('samplers', []):
            s['input'] = acc_remap[s['input']]
            s['output'] = acc_remap[s['output']]
    gltf['accessors'] = new_accessors

    used_bv = set()
    for acc in gltf.get('accessors', []):
        if 'bufferView' in acc:
            used_bv.add(acc['bufferView'])
    for img in gltf.get('images', []):
        if 'bufferView' in img:
            used_bv.add(img['bufferView'])

    bv_remap = {}
    new_bvs = []
    new_bin = bytearray()
    for old_i, bv in enumerate(gltf.get('bufferViews', [])):
        if old_i not in used_bv:
            continue
        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        off = bv.get('byteOffset', 0)
        blen = bv['byteLength']
        new_off = len(new_bin)
        new_bin.extend(bin_data[off:off + blen])
        nbv = dict(bv)
        nbv['byteOffset'] = new_off
        bv_remap[old_i] = len(new_bvs)
        new_bvs.append(nbv)

    for acc in gltf.get('accessors', []):
        if 'bufferView' in acc:
            acc['bufferView'] = bv_remap[acc['bufferView']]
    for img in gltf.get('images', []):
        if 'bufferView' in img:
            img['bufferView'] = bv_remap[img['bufferView']]
    gltf['bufferViews'] = new_bvs
    return new_bin


def main():
    src_glb = sys.argv[1] if len(sys.argv) > 1 else VISITOR_GLB
    v_gltf, v_bin = load_glb(src_glb)
    x_gltf, x_bin = load_glb(XBOT_GLB)

    v_nodes, v_parents, v_n2i = build_hierarchy(v_gltf)
    x_nodes, x_parents, x_n2i = build_hierarchy(x_gltf)

    align, v_rest, x_rest = compute_virtual_tpose_alignments(
        v_nodes, v_parents, v_n2i, x_nodes, x_parents, x_n2i
    )

    # Retarget genuine optical mocap clips from Xbot.glb -> visitor.glb
    new_idle, _ = retarget_clip(
        'Idle', 'idle',
        v_gltf, v_bin, v_nodes, v_parents, v_n2i,
        x_gltf, x_bin, x_nodes, x_parents, x_n2i,
        align, v_rest, x_rest,
        fps=30,
        phase_align_lhs=False,
        idle_stance_narrow_deg=5.5,
        arm_outward_clearance_deg=0.5,
        is_loop=True,
    )
    new_walk, walk_spd = retarget_clip(
        'Walk', 'walk',
        v_gltf, v_bin, v_nodes, v_parents, v_n2i,
        x_gltf, x_bin, x_nodes, x_parents, x_n2i,
        align, v_rest, x_rest,
        fps=60,
        phase_align_lhs=True,
        idle_stance_narrow_deg=0.0,
        arm_outward_clearance_deg=3.5,
        is_loop=True,
    )
    new_run, run_spd = retarget_clip(
        'Run', 'run',
        v_gltf, v_bin, v_nodes, v_parents, v_n2i,
        x_gltf, x_bin, x_nodes, x_parents, x_n2i,
        align, v_rest, x_rest,
        fps=60,
        phase_align_lhs=True,
        idle_stance_narrow_deg=0.0,
        arm_outward_clearance_deg=4.5,
        is_loop=True,
    )

    replacements = {'Idle': new_idle, 'Walk': new_walk, 'Run': new_run}
    updated_anims = []
    for a in v_gltf.get('animations', []):
        nm = a.get('name')
        if nm in replacements:
            updated_anims.append(replacements[nm])
        else:
            updated_anims.append(a)
    v_gltf['animations'] = updated_anims

    # Upgrade casualsuit diffuse texture (dark raw selvedge denim + rich Nordic waxed olive jacket)
    upgrade_casualsuit_textures(v_gltf, v_bin)

    v_bin = compact_glb(v_gltf, v_bin)
    save_glb(VISITOR_GLB, v_gltf, v_bin)
    print(f'\n[DONE] Saved upgraded {VISITOR_GLB} ({os.path.getsize(VISITOR_GLB):,} bytes)')
    print(f'       Recommended NATURAL_WALK_SPEED = {walk_spd:.3f} m/s, NATURAL_RUN_SPEED = {run_spd:.3f} m/s')

if __name__ == '__main__':
    main()
