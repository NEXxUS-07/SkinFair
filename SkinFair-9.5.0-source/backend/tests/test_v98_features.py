"""9.8: plugins (ONNX models added without rebuilding), the outline maths, scalp and wound checks."""
import io
import json
import sys
from pathlib import Path

import numpy as np
import pytest

from config import settings


def _tiny_onnx(n_labels: int = 3) -> bytes:
    import torch

    class M(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.fc = torch.nn.Linear(3, n_labels)

        def forward(self, x):
            return self.fc(x.mean((2, 3)))
    buf = io.BytesIO()
    torch.onnx.export(M().eval(), torch.zeros(1, 3, 64, 64), buf, input_names=["image"], output_names=["out"],
                      opset_version=17, dynamo=False)
    return buf.getvalue()


def _upload_photo(client, auth, sample_image) -> str:
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict", files={"file": ("x.jpg", f, "image/jpeg")},
                        data={"explain": "false", "force_dermoscopic": "true"}, headers=auth)
    assert r.status_code == 200, r.text
    return r.json()["image_url"]


def test_plugin_upload_enable_run_delete(client, auth, sample_image):
    man = {"name": "Tiny test model", "version": "1.0", "labels": ["a", "b", "c"], "input_size": 64,
           "applies_to": ["dermoscopic"], "credit": "test"}
    files = {"model": ("m.onnx", _tiny_onnx(), "application/octet-stream")}
    r = client.post("/api/plugins", files=files, data={"manifest": json.dumps(man)}, headers=auth)
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["enabled"] is False and len(p["test"]) == 3
    # wrong number of labels: refused, nothing kept
    bad = {**man, "labels": ["a", "b"]}
    r = client.post("/api/plugins", files={"model": ("m.onnx", _tiny_onnx(), "application/octet-stream")},
                    data={"manifest": json.dumps(bad)}, headers=auth)
    assert r.status_code == 422 and "does not work" in r.json().get("detail", r.text)
    assert client.post("/api/plugins", files=files, data={"manifest": "{nope"}, headers=auth).status_code == 422
    assert len([x for x in client.get("/api/plugins", headers=auth).json() if x["name"] == man["name"]]) == 1

    img = _upload_photo(client, auth, sample_image)
    assert client.post("/api/plugins/run", data={"image": img}, headers=auth).json() == []   # not enabled yet
    assert client.patch(f"/api/plugins/{p['id']}", json={"enabled": True}, headers=auth).status_code == 200
    out = client.post("/api/plugins/run", data={"image": img, "kind": "dermoscopic"}, headers=auth).json()
    assert out[0]["name"] == man["name"] and abs(sum(x["probability"] for x in out[0]["results"]) - 1) < 1e-3
    assert client.post("/api/plugins/run", data={"image": img, "kind": "wound"}, headers=auth).json() == []
    assert client.post("/api/plugins/run", data={"image": "/static/uploads/../../x.jpg"}, headers=auth).status_code == 422
    assert client.delete(f"/api/plugins/{p['id']}", headers=auth).status_code == 204
    assert not (Path(settings.DATA_DIR) / "plugins" / p["id"]).exists()


def test_plugins_need_super_admin(client):
    from tests.test_auth import csrf, verified_browser
    c = verified_browser(client, "plugin-patient@example.org")
    r = c.post("/api/plugins", files={"model": ("m.onnx", b"x", "application/octet-stream")},
               data={"manifest": "{}"}, headers=csrf(c))
    assert r.status_code == 403
    assert c.get("/api/plugins").status_code == 200


def test_outline_measurements():
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ml"))
    import lesion_outline as lo
    yy, xx = np.mgrid[:200, :200]
    circle = ((xx - 100) ** 2 + (yy - 100) ** 2 < 60 ** 2).astype(np.uint8)
    assert lo.asymmetry(circle)["score"] < 0.05
    assert lo.border(circle)["irregularity"] < 0.15
    blob = circle.copy()
    blob[100:170, 100:190] = 1          # a lopsided shape
    blob[60:100, 20:60] = 0
    assert lo.asymmetry(blob)["score"] > lo.asymmetry(circle)["score"] + 0.05
    d = lo.diameter(circle, mm_per_px=0.1)
    assert 11 < d["mm"] < 12.5          # 120 px across at 0.1 mm/px
    assert lo.area(circle, 0.1)["cm2"] == pytest.approx(np.pi * 0.6 ** 2, rel=0.05)
    poly = lo.outline(circle)
    assert len(poly) == 1 and all(0 <= x <= 1 and 0 <= y <= 1 for x, y in poly[0])
    cam = np.zeros((200, 200), np.float32)
    cam[90:110, 90:110] = 1
    t = lo.heat_trust(cam, circle)
    assert t["inside"] > 0.99 and t["peak_inside"]


def test_checks_available(client, auth):
    r = client.get("/api/checks/available", headers=auth)
    assert r.status_code == 200 and set(r.json()) == {"scalp", "wound", "wound_outline", "lesion_outline"}


def test_wound_check_and_healing_chart(client, auth, sample_image):
    av = client.get("/api/checks/available", headers=auth).json()
    if not (av["wound"] or av["wound_outline"]):
        pytest.skip("wound models not installed")
    ids = []
    for name in ("Left heel", "Left heel"):
        with open(sample_image, "rb") as f:
            r = client.post("/api/checks/wound", files={"file": ("w.jpg", f, "image/jpeg")},
                            data={"wound_name": name, "scale_mm": "10", "scale_px": "100"}, headers=auth)
        assert r.status_code == 200, r.text
        ids.append(r.json()["id"])
    w = r.json()
    assert w["wound_name"] == "Left heel" and w["scale"]["mm_per_px"] == 0.1 and "urgent" in w
    if av["wound"]:
        assert w["types"] and w["severity"]
    g = [x for x in client.get("/api/checks/wounds", headers=auth).json() if x["wound_name"] == "Left heel"][0]
    assert g["count"] == 2 and len(g["series"]) == 2
    for i in ids:
        assert client.delete(f"/api/checks/wounds/{i}", headers=auth).status_code == 204


def test_scalp_check(client, auth, sample_image):
    if not client.get("/api/checks/available", headers=auth).json()["scalp"]:
        pytest.skip("scalp model not installed")
    with open(sample_image, "rb") as f:
        r = client.post("/api/checks/scalp", files={"file": ("s.jpg", f, "image/jpeg")}, headers=auth)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["conditions"] and "advice" in d["conditions"][0] and d["summary"]
    assert d.get("warning")   # a dermoscopy close-up of a mole is not a scalp photo


def test_lesion_outline_endpoint(client, auth, sample_image):
    if not client.get("/api/checks/available", headers=auth).json()["lesion_outline"]:
        pytest.skip("lesion outline model not installed")
    with open(sample_image, "rb") as f:
        p = client.post("/api/predict", files={"file": ("x.jpg", f, "image/jpeg")},
                        data={"explain": "false", "force_dermoscopic": "true"}, headers=auth).json()
    r = client.post(f"/api/history/{p['id']}/outline", headers=auth)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["found"] and d["outline"] and {"A", "B", "C", "D"} <= set(d["flags"]) and d["flags"]["D"] is None
    assert "heat_trust" in d and 0 <= d["heat_trust"]["inside"] <= 1
    r2 = client.post(f"/api/history/{p['id']}/outline", params={"mm_per_px": 0.02}, headers=auth).json()
    assert "mm" in r2["diameter"] and r2["flags"]["D"] in (True, False)


def test_abcde_uses_ai_outline(client, auth, sample_image):
    if not client.get("/api/checks/available", headers=auth).json()["lesion_outline"]:
        pytest.skip("lesion outline model not installed")
    with open(sample_image, "rb") as f:
        p = client.post("/api/predict", files={"file": ("x.jpg", f, "image/jpeg")},
                        data={"explain": "false", "force_dermoscopic": "true"}, headers=auth).json()
    d = client.get(f"/api/history/{p['id']}/abcde", headers=auth).json()
    assert d["available"] and d["method"] == "AI outline" and [i["key"] for i in d["items"]] == list("ABCDE")
    assert d["outlines"] and d["heat_method"]
    mm = client.get(f"/api/history/{p['id']}/abcde", params={"field_mm": 15}, headers=auth).json()
    assert "mm across" in mm["items"][3]["text"]


def test_advice_covers_every_model_class():
    import torch

    from routers.checks import SCALP_ADVICE, WOUND_ADVICE
    for name, advice in (("scalp", SCALP_ADVICE), ("wound", WOUND_ADVICE)):
        f = settings.MODELS_DIR / "screening" / f"{name}_head.pt"
        if f.exists():
            assert set(torch.load(f, map_location="cpu", weights_only=False)["classes"]) == set(advice)
