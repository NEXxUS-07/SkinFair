"""Build the anatomical 3D body used by the dashboard and the sign-in screen.

The body is one smooth surface: anatomical shapes (torso profile, chest, shoulders, arms, open hands with fingers,
legs, feet and a face) are combined as a signed distance field with smooth blending, so there are no seams between
parts. Two surfaces are extracted with marching cubes: the skin (level 0) and the muscle layer 6 mm inside it.
The muscle layer gets fibre texture coordinates that run along the nearest muscle, and a groove value that
darkens the borders between muscles.

Output: frontend/public/models/body.bin + body.json (a tiny format read by src/three/anatomy.js).
Run:  python ml/build_body_model.py      (needs numpy, scikit-image, fast-simplification)
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import fast_simplification
import numpy as np
from skimage.measure import marching_cubes

OUT = Path(__file__).resolve().parents[1] / "frontend" / "public" / "models"
STEP = 0.0035          # grid spacing (m)
MUSCLE_DEPTH = 0.006   # muscle surface this far under the skin (m)

# ---------------------------------------------------------------- body plan (same joints as src/three/anatomy.js)
TORSO = [(0, 0.84), (0.11, 0.85), (0.16, 0.885), (0.168, 0.95), (0.152, 1.02), (0.142, 1.08), (0.152, 1.15),
         (0.172, 1.24), (0.19, 1.31), (0.205, 1.36), (0.19, 1.405), (0.13, 1.44), (0.07, 1.465), (0, 1.47)]
TSX, TSZ = 1.12, 0.62
V = lambda x, y, z: np.array([x, y, z], dtype=np.float64)  # noqa: E731


def arm(s):
    return V(s * 0.215, 1.375, 0), V(s * 0.335, 1.105, 0.005), V(s * 0.435, 0.865, 0.04)


def leg(s):
    return V(s * 0.095, 0.9, 0), V(s * 0.105, 0.49, 0.012), V(s * 0.1, 0.09, -0.005)


def hand(s):
    _, E, W = arm(s)
    d = (W - E) / np.linalg.norm(W - E)
    across = V(-d[1], d[0], 0)
    across /= np.linalg.norm(across)
    if across[0] * s < 0:
        across = -across
    return d, across, W + d * 0.058


def rot_z(v, ang):
    c, s_ = math.cos(ang), math.sin(ang)
    return V(c * v[0] - s_ * v[1], s_ * v[0] + c * v[1], v[2])


def fingers(s):
    d, across, P = hand(s)
    out = []
    for o, ln, spread, r in [(0.022, 0.075, 0.18, 0.0085), (0.007, 0.083, 0.05, 0.0088), (-0.008, 0.078, -0.06, 0.0084),
                             (-0.022, 0.063, -0.18, 0.0075)]:
        base = P + d * 0.04 + across * o
        dr = rot_z(d, spread * s * (1 if d[0] * s > 0 else -1))
        dr /= np.linalg.norm(dr)
        mid = base + dr * ln * 0.55 + V(0, 0, 0.004)
        out.append(("cap", base, mid, r, r * 0.93))
        out.append(("cap", mid, base + dr * ln + V(0, 0, 0.006), r * 0.93, r * 0.8))
    tb = P + across * 0.03 - d * 0.018
    td = d + across * 1.15
    td /= np.linalg.norm(td)
    tm = tb + td * 0.032 + V(0, 0, 0.008)
    out.append(("cap", tb, tm, 0.011, 0.0095))
    out.append(("cap", tm, tm + td * 0.03 + V(0, 0, 0.006), 0.0095, 0.008))
    return out


def ell(c, r, rz=0.0, rx=0.0):
    return ("ell", np.asarray(c, float), np.asarray(r, float), rz, rx)


def parts():
    """(group, primitive) list. Groups are blended with different smoothness."""
    body, face, hands = [], [], {1: [], -1: []}
    # torso: rounded rib cage, waist and pelvis (same widths as the rib profile used by the app)
    body += [ell(V(0, 1.27, 0.0), (0.205, 0.17, 0.115)),
             ell(V(0, 1.37, -0.005), (0.215, 0.075, 0.1)),
             ell(V(0, 1.07, 0.0), (0.165, 0.14, 0.093)),
             ell(V(0, 0.93, -0.008), (0.185, 0.1, 0.106)),
             ell(V(0, 0.86, 0.004), (0.075, 0.055, 0.07))]
    for s in (1, -1):
        body += [ell(V(s * 0.08, 1.3, 0.072), (0.095, 0.064, 0.045), s * -0.2),                # pectoral
                 ell(V(s * 0.105, 1.425, -0.012), (0.1, 0.04, 0.056), s * -0.32),              # trapezius
                 ell(V(s * 0.228, 1.352, 0.0), (0.072, 0.085, 0.07), s * 0.35),                # deltoid
                 ell(V(s * 0.13, 1.19, -0.05), (0.06, 0.13, 0.05), s * 0.12),                  # latissimus
                 ell(V(s * 0.072, 0.9, -0.052), (0.094, 0.098, 0.084)),                        # gluteus
                 ell(V(s * 0.05, 1.08, 0.075), (0.045, 0.11, 0.03))]                           # rectus abdominis
        S, E, W = arm(s)
        body += [("cap", S, E, 0.05, 0.04),
                 ell((S + E) / 2 + V(0, 0, 0.014), (0.044, 0.1, 0.045), s * 0.42),              # biceps
                 ell((S + E) / 2 - V(0, 0, 0.018), (0.042, 0.1, 0.04), s * 0.42),              # triceps
                 ("cap", E, W, 0.04, 0.026),
                 ell(E + (W - E) * 0.3, (0.042, 0.085, 0.04), s * 0.4)]                        # forearm
        d, across, P = hand(s)
        hands[s] += [ell(P, (0.044, 0.054, 0.018), math.atan2(d[1], d[0]) - math.pi / 2),       # palm
                     ell(P + across * 0.03 - d * 0.02 + V(0, 0, 0.006), (0.018, 0.03, 0.014),
                         math.atan2(d[1], d[0]) - math.pi / 2)]                                # thenar (thumb ball)
        hands[s] += fingers(s)
        H, K, A = leg(s)
        body += [("cap", H, K, 0.085, 0.054),
                 ell(V(s * 0.1, 0.68, 0.028), (0.072, 0.17, 0.068)),                          # quadriceps
                 ell(V(s * 0.09, 0.66, -0.035), (0.06, 0.15, 0.055)),                          # hamstrings
                 ell(V(s * 0.1, 0.5, 0.045), (0.042, 0.04, 0.03)),                             # knee cap
                 ("cap", K, A, 0.05, 0.032),
                 ell(V(s * 0.098, 0.34, -0.03), (0.048, 0.095, 0.045)),                        # calf
                 ell(V(s * 0.1, 0.04, 0.045), (0.042, 0.032, 0.1)),                            # foot
                 ell(V(s * 0.1, 0.03, -0.03), (0.034, 0.03, 0.04))]                            # heel
    body += [("cap", V(0, 1.43, -0.008), V(0, 1.575, 0.01), 0.062, 0.054)]                     # neck
    # head and face
    face += [ell(V(0, 1.68, -0.004), (0.088, 0.108, 0.104)),                                   # skull
             ell(V(0, 1.6, 0.04), (0.062, 0.05, 0.062)),                                       # jaw
             ell(V(0, 1.567, 0.075), (0.026, 0.02, 0.024)),                                    # chin
             ell(V(0, 1.705, 0.082), (0.07, 0.022, 0.028)),                                    # brow ridge
             ("cap", V(0, 1.69, 0.103), V(0, 1.64, 0.122), 0.007, 0.012),                      # nose bridge
             ell(V(0, 1.634, 0.116), (0.017, 0.012, 0.013)),                                   # nose tip
             ell(V(0, 1.6, 0.098), (0.024, 0.008, 0.012)),                                     # lips
             ell(V(0.098, 1.655, -0.004), (0.012, 0.03, 0.021)), ell(V(-0.098, 1.655, -0.004), (0.012, 0.03, 0.021)),
             ell(V(0.052, 1.645, 0.075), (0.03, 0.02, 0.025)), ell(V(-0.052, 1.645, 0.075), (0.03, 0.02, 0.025))]
    sockets = [V(0.034, 1.675, 0.1), V(-0.034, 1.675, 0.1)]
    return body, face, hands, sockets


# ---------------------------------------------------------------- distance functions (vectorised over points P[N,3])
def torso_r(y):
    ys = np.array([t[1] for t in TORSO])
    rs = np.array([t[0] for t in TORSO])
    return np.interp(y, ys, rs, left=0, right=0)


def sd(prim, P):
    kind = prim[0]
    if kind == "torso":
        q = np.sqrt((P[:, 0] / TSX) ** 2 + (P[:, 2] / TSZ) ** 2)
        r = torso_r(P[:, 1])
        d = (q - r) * 0.7
        cap = np.maximum(0.84 - P[:, 1], P[:, 1] - 1.47)   # flat ends, hidden by pelvis and neck
        return np.maximum(d, cap)
    if kind == "cap":
        _, a, b, r1, r2 = prim
        ba = b - a
        t = np.clip(((P - a) @ ba) / (ba @ ba), 0, 1)
        return np.linalg.norm(P - (a + t[:, None] * ba), axis=1) - (r1 + (r2 - r1) * t)
    _, c, r, rz, rx = prim
    Q = P - c
    if rz:
        cz, sz = math.cos(-rz), math.sin(-rz)
        Q = np.stack([cz * Q[:, 0] - sz * Q[:, 1], sz * Q[:, 0] + cz * Q[:, 1], Q[:, 2]], 1)
    k0 = np.linalg.norm(Q / r, axis=1)
    k1 = np.linalg.norm(Q / (r * r), axis=1)
    return k0 * (k0 - 1.0) / np.maximum(k1, 1e-9)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def field(P, plan):
    body, face, hands, sockets = plan
    d = sd(body[0], P)
    for p in body[1:5]:            # torso pieces blend widely: a smooth waist
        d = smin(d, sd(p, P), 0.06)
    for p in body[5:]:
        d = smin(d, sd(p, P), 0.028)
    f = sd(face[0], P)
    for p in face[1:]:
        f = smin(f, sd(p, P), 0.012)
    for c in sockets:   # eye sockets: gentle smooth subtraction
        e = np.linalg.norm(P - c, axis=1) - 0.019
        h = np.clip(0.5 - 0.5 * (f + e) / 0.01, 0, 1)
        f = f * (1 - h) + (-e) * h + 0.01 * h * (1 - h)
    d = smin(d, f, 0.02)
    for s in (1, -1):
        hd = sd(hands[s][0], P)
        for p in hands[s][1:]:
            hd = smin(hd, sd(p, P), 0.005)
        d = smin(d, hd, 0.014)
    return d


def evaluate(plan):
    xs = np.arange(-0.57, 0.57, STEP)
    ys = np.arange(-0.01, 1.87, STEP)
    zs = np.arange(-0.2, 0.23, STEP)
    vol = np.empty((len(xs), len(ys), len(zs)), np.float32)
    X, Z = np.meshgrid(xs, zs, indexing="ij")
    for j, y in enumerate(ys):
        P = np.stack([X.ravel(), np.full(X.size, y), Z.ravel()], 1)
        vol[:, j, :] = field(P, plan).reshape(X.shape)
    return vol, np.array([xs[0], ys[0], zs[0]])


def surface(vol, origin, level, target):
    v, f, _, _ = marching_cubes(vol, level=level, spacing=(STEP, STEP, STEP))
    v = v + origin
    reduction = max(0.0, 1 - target / len(f))
    v, f = fast_simplification.simplify(v.astype(np.float32), f.astype(np.int64), target_reduction=reduction)
    return v.astype(np.float64), f


def normals(v, plan):
    e = 0.0015
    g = np.zeros_like(v)
    for i in range(3):
        o = np.zeros(3)
        o[i] = e
        g[:, i] = field(v + o, plan) - field(v - o, plan)
    return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


def fibre_uv(v, plan):
    """Texture coordinates along the nearest muscle (fibres run along it) + groove darkness between muscles."""
    body, face, hands, _ = plan
    prims = body + face + hands[1] + hands[-1]
    D = np.stack([sd(p, v) for p in prims], 1)
    order = np.argsort(D, axis=1)
    near = order[:, 0]
    d1 = np.take_along_axis(D, order[:, :1], 1)[:, 0]
    d2 = np.take_along_axis(D, order[:, 1:2], 1)[:, 0]
    groove = np.clip((d2 - d1) / 0.012, 0, 1)
    uv = np.zeros((len(v), 2))
    for i in range(len(prims)):
        m = near == i
        if not m.any():
            continue
        if prims[i][0] == "cap":
            a, b = prims[i][1], prims[i][2]
            axis = (b - a) / np.linalg.norm(b - a)
        else:
            a, rz = prims[i][1], prims[i][3]
            axis = rot_z(V(0, 1, 0), rz)
        rel = v[m] - a
        along = rel @ axis
        side = rel - along[:, None] * axis[None]
        ref = np.cross(axis, V(0, 0, 1))
        if np.linalg.norm(ref) < 1e-6:
            ref = V(1, 0, 0)
        ref /= np.linalg.norm(ref)
        ang = np.arctan2(side @ np.cross(axis, ref), side @ ref)
        uv[m, 0] = ang / (2 * math.pi) * 3 + i * 0.37
        uv[m, 1] = along * 2.2
    return uv, groove


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    plan = parts()
    vol, origin = evaluate(plan)
    meta, blobs, off = {}, [], 0

    def put(name, arr, dtype):
        nonlocal off
        b = np.ascontiguousarray(arr, dtype=dtype).tobytes()
        meta[name] = {"offset": off, "count": int(np.asarray(arr).size), "type": np.dtype(dtype).name}
        blobs.append(b)
        off += len(b)
        pad = (-off) % 4
        if pad:
            blobs.append(b"\0" * pad)
            off += pad

    for name, level, target in (("skin", 0.0, 110_000), ("muscle", -MUSCLE_DEPTH, 140_000)):
        v, f = surface(vol, origin, level, target)
        n = normals(v, plan)
        put(f"{name}_position", v, np.float32)
        put(f"{name}_normal", np.round(n * 127), np.int8)
        put(f"{name}_index", f, np.uint32)
        if name == "muscle":
            uv, groove = fibre_uv(v, plan)
            put("muscle_uv", uv, np.float32)
            put("muscle_groove", np.round(groove * 255), np.uint8)
        print(f"{name}: {len(v)} vertices, {len(f)} triangles")
    (OUT / "body.bin").write_bytes(b"".join(blobs))
    (OUT / "body.json").write_text(json.dumps({"version": 1, "units": "m", "attributes": meta}, indent=1))
    print("wrote", OUT / "body.bin", f"{off / 1e6:.1f} MB")
    import pack_body_model  # 16-bit positions: about a third smaller for the app
    pack_body_model.main()


if __name__ == "__main__":
    main()
