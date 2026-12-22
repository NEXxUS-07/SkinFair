"""ONNX inference, the "not sure" check and the reliability metrics endpoint."""
import numpy as np
import pytest
from PIL import Image, ImageFilter



def test_quality_checks():
    from uncertainty import image_quality
    q = {"min_blur_var": 25.0, "min_mean": 35, "max_mean": 230, "min_std": 12}
    rng = np.random.default_rng(0)
    sharp = Image.fromarray(rng.integers(40, 220, (256, 256, 3), dtype=np.uint8))
    assert image_quality(sharp, q)["issues"] == []
    assert "blurry" in image_quality(sharp.filter(ImageFilter.GaussianBlur(8)), q)["issues"]
    assert "too_dark" in image_quality(Image.new("RGB", (256, 256), (10, 10, 10)), q)["issues"]
    assert "low_contrast" in image_quality(Image.new("RGB", (256, 256), (150, 120, 100)), q)["issues"]


def test_uncertainty_rules():
    from uncertainty import Uncertainty
    cfg = {"t_conf": 0.5, "t_disagree": 0.8, "t_ood": 10.0, "quality": {"min_blur_var": 0, "min_mean": 0, "max_mean": 256, "min_std": 0}}
    u = Uncertainty(cfg, np.zeros((7, 4), np.float32), np.eye(4, dtype=np.float32))
    img = Image.new("RGB", (64, 64), (120, 100, 90))
    p = np.array([.9, .02, .02, .02, .02, .01, .01])
    assert u.assess(img, p, p, p, np.zeros(4))["status"] == "confident"
    low = np.array([.4, .3, .1, .1, .05, .03, .02])
    assert [r["code"] for r in u.assess(img, low)["reasons"]] == ["low_confidence"]
    other = np.roll(p, 1)
    r = u.assess(img, np.array([.7, .1, .1, .05, .03, .01, .01]), p, other)
    assert [x["code"] for x in r["reasons"]] == ["disagreement"]
    assert "out_of_distribution" in [x["code"] for x in u.assess(img, p, p, p, np.full(4, 50.0))["reasons"]]


def test_onnx_matches_pytorch():
    from services.ml_service import MLService
    svc = MLService.instance()
    if not svc.onnx:
        pytest.skip("ONNX models not exported")
    from config import ROOT_DIR
    img = Image.open(ROOT_DIR / "sample_images" / "mel_ISIC_0026545.jpg").convert("RGB")
    extra = svc.onnx.pop("extra", None)      # 9.10 ConvNeXt/DINO extras are ONNX only: compare the shared models
    try:
        p_onnx = svc._probs(img)
    finally:
        if extra is not None:
            svc.onnx["extra"] = extra
    onnx, svc.onnx = svc.onnx, None
    try:
        p_torch = svc._probs(img)
    finally:
        svc.onnx = onnx
    assert p_onnx.argmax() == p_torch.argmax() and np.abs(p_onnx - p_torch).max() < 0.06


def test_prediction_carries_uncertainty(client, auth, sample_image):
    from services.ml_service import MLService
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("l.jpg", f, "image/jpeg")}, data={"explain": "false"}).json()
    if MLService.instance().uncertainty is None:
        assert r.get("uncertainty") is None
    else:
        assert r["uncertainty"]["status"] in ("confident", "uncertain") and "quality" in r["uncertainty"]
        assert client.get(f"/api/history/{r['id']}", headers=auth).json()["uncertainty"]["status"] == r["uncertainty"]["status"]
    blurry = Image.open(sample_image).convert("RGB").filter(ImageFilter.GaussianBlur(10))
    import io
    buf = io.BytesIO()
    blurry.save(buf, "JPEG")
    r2 = client.post("/api/predict", headers=auth, files={"file": ("b.jpg", buf.getvalue(), "image/jpeg")},
                     data={"explain": "false", "force_dermoscopic": "true"}).json()
    if MLService.instance().uncertainty is not None:
        assert r2["uncertainty"]["status"] == "uncertain"
        assert "blurry" in {x["code"] for x in r2["uncertainty"]["reasons"]}


def test_reliability_endpoint(client, auth):
    r = client.get("/api/metrics/reliability", headers=auth)
    assert r.status_code == 200 and set(r.json()) == {"skin_tone", "uncertainty", "onnx"}
    assert client.get("/api/health", headers=auth).json()["runtime"]
