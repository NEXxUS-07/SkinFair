"""9.9: check the "E" (evolving) comparison on pairs with a known change.

For each test photo (ISIC 2019, every 120th), a second photo is made by zooming out 0.8x and turning 10 deg (a
different camera distance and angle). In the "grown" pair the spot itself is also enlarged 1.25x across (+56% area)
before that. A good check finds the growth in grown pairs and reports no change in the stable pairs.
Writes results/evolve_check.json.
"""
from __future__ import annotations

import glob
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

import lesion_evolve as le
import ml_config as config


def main(n: int = 40) -> None:
    fs = sorted(glob.glob("/home/user/data/isic2019/ISIC_2019_Training_Input/*.jpg"))[::120][:n]
    rows = []
    for f in fs:
        A = Image.open(f).convert("RGB")
        a = np.asarray(A)
        h, w = a.shape[:2]
        m = le._mask_full(A, config.MODELS_DIR)
        if m.sum() < 30:
            continue
        ys, xs = np.nonzero(m)
        cy, cx = ys.mean(), xs.mean()
        G = cv2.warpAffine(a, cv2.getRotationMatrix2D((cx, cy), 0, 1.25), (w, h), borderMode=cv2.BORDER_REFLECT)
        big = cv2.warpAffine(m.astype(np.uint8), cv2.getRotationMatrix2D((cx, cy), 0, 1.25), (w, h))
        soft = cv2.GaussianBlur(cv2.dilate(big, np.ones((25, 25), np.uint8)).astype(np.float32), (41, 41), 0)[..., None]
        grown = (G * soft + a * (1 - soft)).astype(np.uint8)
        T = cv2.getRotationMatrix2D((w / 2, h / 2), 10, 0.8)
        for kind, src in (("stable", a), ("grown", grown)):
            B = cv2.warpAffine(src, T, (w, h), borderMode=cv2.BORDER_REFLECT)
            try:
                r = le.evolve(A, Image.fromarray(B), config.MODELS_DIR)
                rows.append({"photo": Path(f).name, "pair": kind, "basis": r["basis"], "area_pct": r["change"]["area_pct"],
                             "flagged": r["evolving"], "size_flag": any(x.startswith("Larger") for x in r["findings"]),
                             "findings": r["findings"]})
            except ValueError:
                rows.append({"photo": Path(f).name, "pair": kind, "basis": "no outline", "flagged": None})
    ok = [r for r in rows if r["flagged"] is not None]
    gr = [r for r in ok if r["pair"] == "grown"]
    st = [r for r in ok if r["pair"] == "stable"]
    rep = {"pairs": len(rows), "measured": len(ok),
           "aligned_share": round(sum(r["basis"] == "aligned" for r in ok) / max(len(ok), 1), 3),
           "growth_found": round(sum(r["size_flag"] for r in gr) / max(len(gr), 1), 3),
           "stable_called_stable_size": round(sum(not r["size_flag"] for r in st) / max(len(st), 1), 3),
           "stable_any_flag": round(sum(r["flagged"] for r in st) / max(len(st), 1), 3),
           "stable_any_flag_when_aligned": round(sum(r["flagged"] for r in st if r["basis"] == "aligned")
                                                 / max(sum(r["basis"] == "aligned" for r in st), 1), 3),
           "growth_found_when_aligned": round(sum(r["size_flag"] for r in gr if r["basis"] == "aligned")
                                              / max(sum(r["basis"] == "aligned" for r in gr), 1), 3),
           "grown_area_pct_median": float(np.median([r["area_pct"] for r in gr])) if gr else None,
           "stable_area_pct_median_abs": float(np.median([abs(r["area_pct"]) for r in st])) if st else None,
           "true_change": "+56% area (1.25x across); second photo zoomed 0.8x and turned 10 deg", "rows": rows}
    (config.RESULTS_DIR / "evolve_check.json").write_text(json.dumps(rep, indent=1))
    print({k: v for k, v in rep.items() if k != "rows"})


if __name__ == "__main__":
    main()
