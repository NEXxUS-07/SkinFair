"""Run-time "not sure" decision for a dermoscopic prediction (thresholds from calibrate_uncertainty.py).

    u = Uncertainty.load(models_dir)
    u.assess(img, ensemble_probs, main_probs, member_probs, clip_embedding)
      -> {"status": "confident" | "uncertain", "reasons": [{"code", "message"}], "confidence", "ood_score", "quality"}
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image

MESSAGES = {
    "low_confidence": "The model's confidence is low for this image.",
    "disagreement": "The two AI models disagree about this lesion.",
    "out_of_distribution": "This image looks unlike the dermoscopic images the model was trained on "
                           "(different device, body area, zoom or a non-lesion image).",
    "blurry": "The image is blurry. Retake it in focus.",
    "too_dark": "The image is too dark. Retake it with more light.",
    "too_bright": "The image is over-exposed. Retake it with less direct light.",
    "low_contrast": "The image has very little contrast.",
    "melanoma_possible": "Melanoma cannot be ruled out: it has a real chance here even though it is not the top answer.",
}


def image_quality(img: Image.Image, q: dict) -> dict:
    """Cheap blur / exposure / contrast checks on a 256-px grey copy."""
    g = np.asarray(img.convert("L").resize((256, 256)), dtype=np.float32)
    lap = g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:] - 4 * g[1:-1, 1:-1]
    out = {"blur_var": float(lap.var()), "mean": float(g.mean()), "std": float(g.std())}
    issues = []
    if out["blur_var"] < q["min_blur_var"]:
        issues.append("blurry")
    if out["mean"] < q["min_mean"]:
        issues.append("too_dark")
    if out["mean"] > q["max_mean"]:
        issues.append("too_bright")
    if out["std"] < q["min_std"]:
        issues.append("low_contrast")
    out["issues"] = issues
    return out


class Uncertainty:
    def __init__(self, cfg: dict, means: np.ndarray | None, prec: np.ndarray | None):
        self.cfg, self.means, self.prec = cfg, means, prec

    @classmethod
    def load(cls, models_dir: Path) -> Uncertainty | None:
        p = Path(models_dir) / "uncertainty.json"
        if not p.exists():
            return None
        cfg = json.loads(p.read_text())
        npz = Path(models_dir) / "uncertainty_ood.npz"
        if npz.exists():
            d = np.load(npz)
            return cls(cfg, d["means"], d["prec"])
        return cls(cfg, None, None)

    def ood_score(self, emb: np.ndarray | None) -> float | None:
        if emb is None or self.means is None:
            return None
        e = np.asarray(emb, dtype=np.float32).reshape(-1)
        d = self.means - e
        return float(np.sqrt(np.einsum("kd,de,ke->k", d, self.prec, d).min()))

    def assess(self, img: Image.Image, probs: np.ndarray, main: np.ndarray | None = None, member: np.ndarray | None = None,
               emb: np.ndarray | None = None) -> dict:
        c = self.cfg
        conf = float(np.max(probs))
        reasons = []
        if conf < c["t_conf"]:
            reasons.append("low_confidence")
        if main is not None and member is not None and int(np.argmax(main)) != int(np.argmax(member)) and conf < c["t_disagree"]:
            reasons.append("disagreement")
        # 10.3: melanoma is not the answer but still has a real chance (MEL index 4) -> not sure, see a doctor
        t_mel = c.get("t_mel_notable")
        if t_mel is not None and len(probs) == 7:
            pm = float(probs[4])
            shown_as_mel = int(np.argmax(probs)) == 4 or pm >= c.get("t_mel_decide", 1.0)
            if not shown_as_mel and pm >= t_mel:
                reasons.append("melanoma_possible")
        ood = self.ood_score(emb)
        if ood is not None and ood > c["t_ood"]:
            reasons.append("out_of_distribution")
        quality = image_quality(img, c["quality"])
        reasons += quality["issues"]
        return {"status": "uncertain" if reasons else "confident",
                "reasons": [{"code": r, "message": MESSAGES[r]} for r in reasons],
                "confidence": conf, "ood_score": ood, "ood_threshold": c["t_ood"], "quality": quality}
