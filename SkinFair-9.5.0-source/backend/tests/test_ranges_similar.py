"""Probability ranges ("60-75 % likely") and similar cases, for lesion (dermoscopy) and everyday skin photos."""
from pathlib import Path

ASSETS = Path(__file__).resolve().parent / "assets"


def _check_range(p, rng):
    assert rng is not None and len(rng) == 2
    lo, hi = rng
    assert 0 <= lo <= p + 1e-6 and p - 1e-6 <= hi <= 1 and hi - lo >= 0.049


def test_lesion_result_has_ranges_and_similar_cases(client, auth, sample_image):
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("lesion.jpg", f, "image/jpeg")})
    assert r.status_code == 200, r.text
    d = r.json()
    _check_range(d["confidence"], d["confidence_range"])
    for t in d["top_3_classes"]:
        _check_range(t["probability"], t["range"])
    from services import similar_service
    if similar_service._load():
        assert len(d["similar"]) == 3 and all(s["url"].startswith("/similar/") for s in d["similar"])
        assert {s["code"] for s in d["similar"]} <= {"akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"}   # dermoscopy pictures
        assert client.get(d["similar"][0]["url"]).status_code == 200
    # the saved analysis keeps its ranges (history, report)
    again = client.get(f"/api/history/{d['id']}", headers=auth).json()
    assert again["confidence_range"] == d["confidence_range"]
    # similar cases for an analysis opened again
    s = client.get("/api/predict/similar", headers=auth, params={"image": d["image_url"], "kind": "dermoscopy"})
    assert s.status_code == 200 and len(s.json()["similar"]) == (3 if similar_service._load() else 0)


def test_skin_photo_has_ranges_and_similar_cases(client, auth):
    with open(ASSETS / "clinical_sample.jpg", "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("rash.jpg", f, "image/jpeg")})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["analysis_type"] == "clinical"
    for c in d["skin_conditions"]:
        _check_range(c["probability"], c["range"])
    from services import similar_service
    if similar_service._load():
        assert len(d["similar"]) == 3
        assert all(s["code"] not in {"akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"} for s in d["similar"])


def test_similar_endpoint_is_safe(client, auth):
    assert client.get("/api/predict/similar", headers=auth, params={"image": "/etc/passwd"}).status_code == 422
    assert client.get("/api/predict/similar", headers=auth, params={"image": "/static/uploads/" + "0" * 32 + ".jpg"}).status_code == 404
    from tests.test_auth import browser
    assert browser().get("/api/predict/similar", params={"image": "/static/uploads/" + "0" * 32 + ".jpg"}).status_code == 401


def test_range_helper():
    import numpy as np
    from services.ml_service import prob_range
    p = np.array([0.7, 0.2, 0.1])
    lo, hi = prob_range(p, [np.array([0.9, 0.05, 0.05]), np.array([0.5, 0.3, 0.2])], 0)
    assert lo < 0.7 < hi and round(hi - lo, 2) == 0.4                      # +/- the std of 0.9 and 0.5
    lo, hi = prob_range(p, [np.array([0.7, 0.2, 0.1])], 0)                   # one opinion: at least 5 points wide
    assert round(hi - lo, 3) == 0.05
    assert prob_range(np.array([0.99, 0.01]), [np.array([0.99, 0.01]), np.array([0.97, 0.03])], 0)[1] <= 1.0
    # a low probability never jumps to the top of the scale (rounding at exactly 5 points wide)
    for c in (0.058, 0.055, 0.031, 0.2):
        lo, hi = prob_range(np.array([c, 1 - c]), [np.array([c, 1 - c]), np.array([c, 1 - c])], 0)
        assert lo <= c <= hi and hi < 0.5, (c, lo, hi)
    assert prob_range(np.array([0.01, 0.99]), [np.array([0.01, 0.99])], 0) == [0.0, 0.05]
    assert prob_range(np.array([0.99, 0.01]), [np.array([0.99, 0.01])], 0) == [0.95, 1.0]
