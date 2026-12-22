"""9.9: automatic size scale, care guide, scalp areas, model catalogue with versions/rollback/compare, evolving check."""
import io
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from config import settings

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "ml"))


def _jpg(img: Image.Image) -> bytes:
    b = io.BytesIO()
    img.save(b, "JPEG", quality=92)
    return b.getvalue()


def _sticker_photo(px_per_mm: float = 4.0) -> Image.Image:
    import cv2
    d = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    side = int(round(20 * px_per_mm))
    m = cv2.aruco.generateImageMarker(d, 7, side)
    img = np.full((600, 800, 3), (180, 140, 120), np.uint8)
    pad = side // 5
    img[100 - pad:100 + side + pad, 100 - pad:100 + side + pad] = 255
    img[100:100 + side, 100:100 + side] = m[..., None]
    return Image.fromarray(img)


def test_auto_scale_sticker_and_nothing():
    import auto_scale
    r = auto_scale.detect(_sticker_photo(4.0))
    assert r["found"] and r["method"] == "sticker" and abs(r["px_per_mm"] - 4.0) < 0.3
    blank = np.full((600, 800, 3), (180, 140, 120), np.uint8)
    assert auto_scale.detect(Image.fromarray(blank))["found"] is False


def test_scale_endpoint_and_sticker_sheet(client, auth):
    r = client.post("/api/checks/scale", files={"file": ("s.jpg", _jpg(_sticker_photo(5.0)), "image/jpeg")}, headers=auth)
    assert r.status_code == 200, r.text
    assert r.json()["found"] and abs(r.json()["px_per_mm"] - 5.0) < 0.4
    s = client.get("/api/checks/scale-sticker.svg", headers=auth)
    assert s.status_code == 200 and s.text.lstrip().startswith("<") and "svg" in s.text[:400]


def test_care_guide_covers_every_class_and_matches_frontend():
    from routers.checks import care_guide
    g = care_guide()
    fe = json.loads((ROOT / "frontend/src/data/care_guide.json").read_text())
    assert fe == g
    for kind in ("scalp", "wound"):
        ck = Path(settings.MODELS_DIR) / "screening" / f"{kind}_head.pt"
        if not ck.exists():
            continue
        import torch
        classes = torch.load(ck, map_location="cpu", weights_only=False)["classes"]
        for c in classes:
            e = g[kind][c]
            need = ("about", "self_care", "doctor", "see_doctor_if") if kind == "scalp" else ("self_care",)
            assert all(e.get(k) for k in need), (kind, c)
    assert set(g["severity"]) >= {"Mild", "Moderate", "Severe"}


def test_scalp_areas_on_synthetic_scalp():
    import scalp_areas
    rng = np.random.default_rng(0)
    img = np.full((400, 400, 3), (200, 160, 140), np.uint8)
    for _ in range(3000):                      # dark hair strands all over, except a bare patch in the middle
        x, y = rng.integers(0, 400, 2)
        if 140 < x < 260 and 140 < y < 260:
            continue
        img[y:y + 12, x:x + 2] = 25
    r = scalp_areas.analyse(Image.fromarray(img))
    assert 0 <= r["bare_share"] <= 1 and "summary" in r


def test_scalp_and_wound_include_care(client, auth, sample_image):
    av = client.get("/api/checks/available", headers=auth).json()
    if av["scalp"]:
        with open(sample_image, "rb") as f:
            d = client.post("/api/checks/scalp", files={"file": ("s.jpg", f, "image/jpeg")}, headers=auth).json()
        assert d.get("care")
        assert "areas" in d
    if av["wound"]:
        with open(sample_image, "rb") as f:
            r = client.post("/api/checks/wound", files={"file": ("w.jpg", f, "image/jpeg")},
                            data={"wound_name": "Care test"}, headers=auth)
        assert r.status_code == 200, r.text
        w = r.json()
        assert w.get("care") and "care_notes" in w
        client.delete(f"/api/checks/wounds/{w['id']}", headers=auth)


def _catalog_ok(client, auth):
    r = client.get("/api/plugins/catalog", headers=auth)
    assert r.status_code == 200, r.text
    c = r.json()
    if not [e for e in c["entries"] if e["source"] == "builtin"]:
        pytest.skip("built-in catalogue not installed")
    return c


def test_catalogue_install_versions_rollback_compare(client, auth):
    c = _catalog_ok(client, auth)
    keys = {e["key"]: e for e in c["entries"]}
    assert {"effnet-1", "effnet-2"} <= set(keys)
    ids = []
    for k in ("effnet-1", "effnet-2"):
        r = client.post("/api/plugins/catalog/install", json={"source": "builtin", "key": k}, headers=auth)
        assert r.status_code == 201, r.text
        assert r.json()["sha256"] == keys[k]["sha256"] and r.json()["enabled"] is False
        ids.append(r.json()["id"])
    assert client.post("/api/plugins/catalog/install", json={"source": "builtin", "key": "effnet-1"},
                       headers=auth).status_code == 409
    assert client.post("/api/plugins/catalog/install", json={"source": "builtin", "key": "nope"},
                       headers=auth).status_code == 404
    assert all(e["installed"] for e in client.get("/api/plugins/catalog", headers=auth).json()["entries"]
               if e["key"] in ("effnet-1", "effnet-2"))

    # use v2, then roll back to v1: only one version of a name is on at a time
    assert client.post(f"/api/plugins/{ids[1]}/use", headers=auth).status_code == 200
    r = client.post(f"/api/plugins/{ids[0]}/use", headers=auth)
    assert r.status_code == 200 and r.json()["previous_version"] == "2.0"
    v = [g for g in client.get("/api/plugins/versions", headers=auth).json()
         if g["name"] == keys["effnet-1"]["name"]][0]
    on = [x for x in v["versions"] if x["enabled"]]
    assert len(on) == 1 and on[0]["id"] == ids[0]

    # compare on a small zip test set (one folder per label)
    rng = np.random.default_rng(1)
    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, "w") as z:
        for lab in ("nv", "mel"):
            for i in range(3):
                z.writestr(f"{lab}/{i}.jpg", _jpg(Image.fromarray(rng.integers(0, 255, (96, 96, 3), np.uint8))))
    r = client.post("/api/plugins/compare", data={"ids": ",".join(ids)},
                    files={"testset": ("t.zip", zbuf.getvalue(), "application/zip")}, headers=auth)
    assert r.status_code == 200, r.text
    d = r.json()
    assert len(d["results"]) == 2 and d["best"] in ids
    assert all(0 <= x["balanced_accuracy"] <= 1 for x in d["results"])
    assert client.post("/api/plugins/compare", data={"ids": "bad"}, headers=auth).status_code == 422
    for i in ids:
        assert client.delete(f"/api/plugins/{i}", headers=auth).status_code == 204


def test_catalogue_sources_validation(client, auth):
    assert client.post("/api/plugins/catalog/sources", json={"url": "http://insecure.example/c.json"},
                       headers=auth).status_code == 422
    assert client.post("/api/plugins/catalog/sources", json={"url": "file:///etc/passwd"},
                       headers=auth).status_code == 422


def test_catalogue_needs_super_admin(client):
    assert client.get("/api/plugins/catalog").status_code in (401, 403)
    assert client.post("/api/plugins/compare", data={"ids": "0" * 12}).status_code in (401, 403)


def test_evolve_finds_growth_on_synthetic_pair():
    import lesion_evolve
    models = Path(settings.MODELS_DIR)
    if not (models / "seg" / "lesion_seg.onnx").exists():
        pytest.skip("outline model not installed")
    rng = np.random.default_rng(3)
    base = (rng.normal(0, 12, (512, 512, 3)) + (200, 160, 140)).clip(0, 255).astype(np.uint8)
    import cv2
    for _ in range(60):                       # skin texture to align on
        x, y = rng.integers(20, 490, 2)
        cv2.circle(base, (int(x), int(y)), int(rng.integers(2, 6)), (150, 110, 95), -1)
    a, b = base.copy(), base.copy()
    cv2.ellipse(a, (256, 256), (50, 45), 0, 0, 360, (70, 45, 35), -1)
    cv2.ellipse(b, (256, 256), (70, 64), 0, 0, 360, (70, 45, 35), -1)
    try:
        r = lesion_evolve.evolve(Image.fromarray(a), Image.fromarray(b), models)
    except ValueError:
        pytest.skip("outline model found no spot on the synthetic picture")
    assert r["change"]["area_pct"] > 20 and r["verdict"] != "stable"


def test_history_compare_reports_method(client, auth, sample_image):
    ids = []
    for _ in range(2):
        with open(sample_image, "rb") as f:
            r = client.post("/api/predict", headers=auth, files={"file": ("l.jpg", f, "image/jpeg")},
                            data={"patient_ref": "EVO-1", "lesion_site": "arm"})
        ids.append(r.json()["id"])
    r = client.post("/api/history/compare", headers=auth, json={"a": ids[0], "b": ids[1]})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["verdict"] == "stable" and d.get("method")
