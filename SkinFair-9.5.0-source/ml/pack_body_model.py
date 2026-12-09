"""Packs frontend/public/models/body.bin smaller (version 2) for the app download and the APK.

Positions and texture coordinates are stored as 16-bit numbers over each attribute's own range (for a 1.8 m figure
that is a step of about 0.03 mm, far below one screen pixel); the corner list of a mesh with
fewer than 65,536 corners uses 16-bit numbers too; normals and groove shading stay as they are.
anatomy.js turns them back into float32 when it loads. Running it on a version 2 file does nothing.

    python ml/pack_body_model.py
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

PUB = Path(__file__).resolve().parents[1] / "frontend" / "public" / "models"
TYPES = {"float32": np.float32, "int8": np.int8, "uint8": np.uint8, "uint32": np.uint32}
DIMS = {"position": 3, "uv": 2}


def main() -> None:
    meta = json.loads((PUB / "body.json").read_text())
    if meta.get("version", 1) >= 2:
        print("body model already packed")
        return
    buf = (PUB / "body.bin").read_bytes()
    out, attrs = bytearray(), {}
    for name, a in meta["attributes"].items():
        x = np.frombuffer(buf, TYPES[a["type"]], a["count"], a["offset"])
        kind = name.split("_", 1)[1]
        while len(out) % 4:
            out.append(0)
        if a["type"] == "float32" and kind in DIMS:
            v = x.reshape(-1, DIMS[kind]).astype(np.float64)
            lo, hi = v.min(0), v.max(0)
            scale = np.where(hi > lo, (hi - lo) / 65535.0, 1.0)
            q = np.round((v - lo) / scale).astype(np.uint16)
            attrs[name] = {"offset": len(out), "count": int(a["count"]), "type": "uint16q",
                           "min": [float(f) for f in lo], "scale": [float(f) for f in scale]}
            out += q.tobytes()
            err = np.abs(q * scale + lo - v).max()
            print(f"{name}: float32 -> 16 bit, largest change {err * 1000:.4f} mm" if kind == "position" else f"{name}: largest change {err:.6f}")
        elif kind == "index" and x.max() < 65536:   # few enough corners for 16-bit numbers
            attrs[name] = {"offset": len(out), "count": int(a["count"]), "type": "uint16"}
            out += x.astype(np.uint16).tobytes()
            print(f"{name}: 32 -> 16 bit")
        else:
            attrs[name] = {"offset": len(out), "count": int(a["count"]), "type": a["type"]}
            out += x.tobytes()
    (PUB / "body.bin").write_bytes(bytes(out))
    (PUB / "body.json").write_text(json.dumps({"version": 2, "units": meta.get("units", "m"), "attributes": attrs}, indent=1))
    print(f"body.bin: {len(buf) / 1e6:.2f} MB -> {len(out) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
