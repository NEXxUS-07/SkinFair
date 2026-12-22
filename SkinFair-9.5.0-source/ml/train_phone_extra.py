"""9.9 offline: hair & scalp and wound checks on the phone, with no server.

The phone already runs the DINOv2 model (dino_dual_int8.onnx) that gives a 768-number description of the photo. Three
small heads on that description, trained here, give the scalp condition, the wound type and the wound severity.
They are exported as one small ONNX model (phone_extra_heads.onnx, embedding (N,768) -> scalp, wound, severity).

Photos and the split are the same as the server models (ml/train_extra_v99.py: near-identical photos kept together,
about 70/15/15 per class; scalp helper photos from other body sites in training only when they help validation).
The phone's way of preparing the photo (squash to 256 then 224 px, 4 views) is used for training and testing.

  python ml/train_phone_extra.py --dermnet /data/dermnet --scalp2 /data/scalp2 --wound /data/wound
Writes models/onnx/phone_extra_heads.onnx, results/phone_extra.json and copies the model to frontend/public/models/.
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch

import improve_skin_head as ih
import ml_config as config
import train_extra_conditions as tec
import train_extra_v99 as v99
import train_phone_skin as tps

OUT = config.MODELS_DIR / "onnx"
REPORT = config.RESULTS_DIR / "phone_extra.json"


class Heads(torch.nn.Module):
    def __init__(self, scalp, wound, sev):
        super().__init__()
        self.scalp, self.wound, self.sev = scalp, wound, sev

    def forward(self, e):
        return self.scalp(e), self.wound(e), self.sev(e)


def pick(e_tr, y_tr, e_va, y_va, k, classes, tag):
    best = (-1.0, 40)
    for ep in (20, 40, 80):
        s = ih.scores(tps.probs(tps.train(e_tr, y_tr, k, ep), e_va), y_va, classes)["balanced_accuracy"]
        print(f"  {tag} val epochs {ep}: {s:.4f}", flush=True)
        best = max(best, (s, ep))
    return best


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dermnet", type=Path, required=True)
    ap.add_argument("--scalp2", type=Path)
    ap.add_argument("--wound", type=Path, required=True)
    a = ap.parse_args()
    tps.FEATS.mkdir(parents=True, exist_ok=True)
    so = ort.SessionOptions()
    so.intra_op_num_threads = 4
    sess = ort.InferenceSession(str(OUT / "dino_dual_int8.onnx"), so, providers=["CPUExecutionProvider"])
    dino = ih.load_dino_backbone()
    rep = {}

    # scalp
    main_, aux, _ = v99.scalp_sets(a.dermnet, a.scalp2)
    y = np.array([c for _, c in main_])
    part = tec.split(y, tec.groups_of_copies(main_, dino))
    E = {p: tps.extract(f"pscalp99_{p}", iter([main_[i] for i in np.where(part == p)[0]]), 4, sess) for p in (0, 1, 2)}
    Ea = tps.extract("pscalp99_aux", iter(aux), 4, sess)
    k = len(v99.SCALP)
    v0, ep0 = pick(*E[0], *E[1], k, v99.SCALP, "phone scalp")
    v1, ep1 = pick(np.concatenate([E[0][0], Ea[0]]), np.concatenate([E[0][1], Ea[1]]), *E[1], k, v99.SCALP, "phone scalp+helpers")
    use_aux = v1 > v0
    xs = [E[0][0], E[1][0]] + ([Ea[0]] if use_aux else [])
    ys = [E[0][1], E[1][1]] + ([Ea[1]] if use_aux else [])
    scalp = tps.train(np.concatenate(xs), np.concatenate(ys), k, ep1 if use_aux else ep0)
    rep["scalp"] = {"test": ih.scores(tps.probs(scalp, E[2][0]), E[2][1], v99.SCALP), "helpers_used": bool(use_aux),
                    "validation": {"scalp_only": round(v0, 4), "with_helpers": round(v1, 4)}}
    print("phone scalp test", rep["scalp"]["test"]["balanced_accuracy"], flush=True)

    # wound type and severity
    photos, sev = tec.wound_photos(a.wound)
    yw = np.array([c for _, c in photos])
    part = tec.split(yw, tec.groups_of_copies(photos, dino))
    W = {}
    for p in (0, 1, 2):
        idx = np.where(part == p)[0]
        e, yy = tps.extract(f"pwound99_{p}", iter([photos[i] for i in idx]), 4, sess)
        W[p] = (e, yy, sev[idx])
    classes = list(tec.WOUND.values())
    vw, epw = pick(W[0][0], W[0][1], W[1][0], W[1][1], len(classes), classes, "phone wound")
    vs, eps = pick(W[0][0], W[0][2], W[1][0], W[1][2], 3, tec.SEVERITY, "phone severity")
    eall = np.concatenate([W[0][0], W[1][0]])
    wound = tps.train(eall, np.concatenate([W[0][1], W[1][1]]), len(classes), epw)
    sevh = tps.train(eall, np.concatenate([W[0][2], W[1][2]]), 3, eps)
    rep["wound"] = {"test": ih.scores(tps.probs(wound, W[2][0]), W[2][1], classes)}
    rep["severity"] = {"test": ih.scores(tps.probs(sevh, W[2][0]), W[2][2], tec.SEVERITY)}
    print("phone wound test", rep["wound"]["test"]["balanced_accuracy"], "severity", rep["severity"]["test"]["balanced_accuracy"], flush=True)

    model = Heads(scalp, wound, sevh).eval()
    dst = OUT / "phone_extra_heads.onnx"
    torch.onnx.export(model, (torch.randn(4, 768),), str(dst), input_names=["embedding"],
                      output_names=["scalp", "wound", "severity"], opset_version=17,
                      dynamic_axes={"embedding": {0: "n"}, "scalp": {0: "n"}, "wound": {0: "n"}, "severity": {0: "n"}}, dynamo=False)
    rep.update({"classes": {"scalp": v99.SCALP, "wound": classes, "severity": tec.SEVERITY},
                "how": "phone DINOv2 int8 description (768) + small heads; 4 views averaged; same split as the server models",
                "size_mb": round(dst.stat().st_size / 1048576, 2)})
    REPORT.write_text(json.dumps(rep, indent=1))
    pub = Path(__file__).resolve().parents[1] / "frontend" / "public" / "models"
    shutil.copy2(dst, pub / dst.name)
    for kind in ("lesion", "wound"):     # the outline models run on the phone too
        shutil.copy2(config.MODELS_DIR / "seg" / f"{kind}_seg.onnx", pub / f"{kind}_seg.onnx")
    print("saved", dst, flush=True)


if __name__ == "__main__":
    main()
