"""Runs a sample image through the full ML pipeline (Prompt 5B).

    cd backend && pytest -q tests/test_ml_service.py
    cd backend && python tests/test_ml_service.py path/to/image.jpg   # manual run
"""
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services.ml_service import CLASS_INFO, InvalidImageError, MLService  # noqa: E402


def _svc() -> MLService:
    svc = MLService.instance()
    if not svc.is_ready():
        svc.load()
    return svc


def test_models_load():
    svc = _svc()
    assert svc.is_ready(), svc.error
    assert svc.diffusion is not None


def test_predict_and_explain(sample_image):
    svc = _svc()
    img = Image.open(sample_image)
    res = svc.predict(img)
    assert res["predicted_class"] in CLASS_INFO
    assert abs(sum(res["all_class_scores"].values()) - 1) < 1e-3
    assert 0 <= res["confidence"] <= 1
    xai = svc.explain(img, res["predicted_class"], "pytest", shap=True)
    from config import settings

    assert (settings.STATIC_DIR / "explanations" / "pytest_gradcam.png").exists()
    assert (settings.STATIC_DIR / "explanations" / "pytest_shap.png").exists()
    assert len(xai["top_regions"]) == 3


def test_generate():
    urls = _svc().generate("df", 2, steps=10, seed=0)
    assert len(urls) == 2


def test_invalid_image():
    try:
        MLService.open_image(b"not an image")
    except InvalidImageError:
        return
    raise AssertionError("expected InvalidImageError")


if __name__ == "__main__":
    import json
    import time

    svc = _svc()
    path = sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / "assets" / "mel_sample.jpg"
    img = Image.open(path)
    t = time.time()
    r = svc.predict(img)
    r.update(svc.explain(img, r["predicted_class"]))
    print(json.dumps(r, indent=2))
    print(f"total {time.time() - t:.1f}s")
