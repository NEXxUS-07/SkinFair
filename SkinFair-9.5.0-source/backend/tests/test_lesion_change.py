"""Lesion change: measuring two photos of a spot, the compare endpoint and the automatic check on a new analysis."""
import time

import cv2
import numpy as np

from services import lesion_change as lc


def _variant(tmp_path, name, fn):
    img = cv2.imread("tests/assets/mel_sample.jpg")
    p = tmp_path / name
    cv2.imwrite(str(p), fn(img))
    return p


def test_measure_and_compare(tmp_path):
    src = "tests/assets/mel_sample.jpg"
    from pathlib import Path
    same = lc.compare(Path(src), Path(src))
    assert same["verdict"] == "stable" and same["change"]["size_pct"] == 0
    h, w = 450, 600

    def grow(img):
        h, w = img.shape[:2]
        big = cv2.resize(img, None, fx=1.3, fy=1.3)
        return big[int(h * 0.15):int(h * 0.15) + h, int(w * 0.15):int(w * 0.15) + w]

    r = lc.compare(Path(src), _variant(tmp_path, "big.jpg", grow))
    assert r["verdict"] == "changed" and r["change"]["size_pct"] > 25 and any("Larger" in f for f in r["findings"])

    def darker(img):
        lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.int16)
        lab[:, :, 0] -= 25
        lab[:, :, 1] += 12
        return cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)

    r = lc.compare(Path(src), _variant(tmp_path, "dark.jpg", darker))
    assert any("Colour changed" in f for f in r["findings"]) and r["change"]["delta_e"] >= 8
    assert len(r["b"]["outline"]) > 8 and all(0 <= x <= 1 and 0 <= y <= 1 for x, y in r["b"]["outline"])


def test_ciede2000_reference_values():
    # Sharma, Wu & Dalal (2005) test data, pairs 1 and 7
    assert round(lc.delta_e2000((50, 2.6772, -79.7751), (50, 0, -82.7485)), 4) == 2.0425
    assert round(lc.delta_e2000((50, 0, 0), (50, -1, 2)), 4) == 2.3669


def test_compare_endpoint_and_automatic_check(client, auth, sample_image):
    ids = []
    for _ in range(2):
        with open(sample_image, "rb") as f:
            r = client.post("/api/predict", headers=auth, files={"file": ("l.jpg", f, "image/jpeg")},
                            data={"patient_ref": "CHG-1", "lesion_site": "back"})
        assert r.status_code == 200, r.text
        ids.append(r.json()["id"])
    r = client.post("/api/history/compare", headers=auth, json={"a": ids[0], "b": ids[1]})
    assert r.status_code == 200 and r.json()["verdict"] == "stable"
    # the second analysis was compared with the first automatically (background task)
    for _ in range(20):
        item = client.get(f"/api/history/{ids[1]}", headers=auth).json()
        if item.get("change_check"):
            break
        time.sleep(0.25)
    assert item["change_check"]["previous_id"] == ids[0] and item["change_check"]["verdict"] == "stable"
    first = client.get(f"/api/history/{ids[0]}", headers=auth).json()
    assert first.get("change_check") is None   # nothing earlier to compare with
