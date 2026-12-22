"""Prompt 2B — one-call explainability for a single image or a batch.

    python ml/explainer.py path/to/lesion.jpg [more.jpg ...]

For each image writes to results/explanations/:
    <id>_gradcam.png   Grad-CAM overlay for the predicted class
    <id>_shap.png      SHAP maps for the top-3 classes (+ top-3 regions boxed)
    <id>.json          {predicted_class, confidence, top_3_classes, explanation_path, ...}
"""
from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from classifier import load_classifier, predict_tta, preprocess  # noqa: E402
from gradcam import GradCAMExplainer  # noqa: E402
from shap_analysis import ShapExplainer, render  # noqa: E402


class Explainer:
    def __init__(self, ckpt: Path = config.MODELS_DIR / "best_model.pth", device: str = "cpu",
                 shap_samples: int = 24):
        self.model, ck = load_classifier(ckpt, device)
        self.size = ck["img_size"]
        self.device = device
        self.cam = GradCAMExplainer(self.model, models_dir=Path(ckpt).resolve().parent)
        self.shap = ShapExplainer(self.model, nsamples=shap_samples)

    def predict(self, img: Image.Image) -> dict:
        x = preprocess(img, self.size).to(self.device)
        p = predict_tta(self.model, x)[0].cpu().numpy()
        order = np.argsort(-p)
        return {
            "predicted_class": config.CLASSES[order[0]],
            "confidence": float(p[order[0]]),
            "all_class_scores": {c: float(p[i]) for i, c in enumerate(config.CLASSES)},
            "top_3_classes": [{"class": config.CLASSES[i], "probability": float(p[i])} for i in order[:3]],
        }

    def gradcam(self, img: Image.Image, cls: int, path: Path) -> Path:
        x = preprocess(img, self.size).to(self.device)
        cam = self.cam.heatmaps(x, [cls])[0]
        rgb = np.asarray(img.convert("RGB").resize((self.size, self.size), Image.BICUBIC))
        Image.fromarray(self.cam.overlay(rgb, cam)).save(path)
        return path

    def cam_array(self, img: Image.Image, cls: int) -> np.ndarray:
        """The raw heat map (size x size, 0..1) for one class."""
        return self.cam.heatmaps(preprocess(img, self.size).to(self.device), [cls])[0]

    def shap_map(self, img: Image.Image, path: Path) -> tuple[Path, list[dict]]:
        x = preprocess(img, self.size).to(self.device)
        sv, idx = self.shap.values(x, top_k=3)
        p = predict_tta(self.model, x)[0].cpu().numpy()  # same probabilities as predict()
        regions = self.shap.top_regions(sv[0, 0])
        rgb = np.asarray(img.convert("RGB").resize((self.size, self.size), Image.BICUBIC))
        render(rgb, sv[0], [config.CLASSES[i] for i in idx[0]], [float(p[i]) for i in idx[0]], path, regions)
        return path, regions

    def explain(self, img: Image.Image, out_dir: Path = config.RESULTS_DIR / "explanations",
                stem: str | None = None) -> dict:
        out_dir.mkdir(parents=True, exist_ok=True)
        stem = stem or uuid.uuid4().hex[:12]
        res = self.predict(img)
        g = self.gradcam(img, config.CLASS_TO_IDX[res["predicted_class"]], out_dir / f"{stem}_gradcam.png")
        s, regions = self.shap_map(img, out_dir / f"{stem}_shap.png")
        res.update({"gradcam_path": str(g), "shap_path": str(s), "explanation_path": str(out_dir / f"{stem}.json"),
                    "top_regions": regions})
        Path(res["explanation_path"]).write_text(json.dumps(res, indent=2))
        return res


if __name__ == "__main__":
    ex = Explainer()
    for f in sys.argv[1:]:
        r = ex.explain(Image.open(f), stem=Path(f).stem)
        print(json.dumps({k: r[k] for k in ("predicted_class", "confidence", "top_3_classes", "explanation_path")},
                         indent=2))
