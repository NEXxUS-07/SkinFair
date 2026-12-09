"""Photo check before an analysis: good photos pass, blurry / dark / spot-less photos get clear advice."""
import cv2
import numpy as np

from services import photo_check


def enc(img):
    return cv2.imencode(".jpg", img)[1].tobytes()


def test_good_and_bad_photos():
    img = cv2.imread("tests/assets/mel_sample.jpg")
    big = cv2.resize(img, (1200, 900))
    good = photo_check.check(enc(big))
    assert good["ok"] and good["score"] >= 80, good
    blurry = photo_check.check(enc(cv2.GaussianBlur(big, (0, 0), 6)))
    assert not blurry["ok"] and "blurry" in [i["code"] for i in blurry["issues"]]
    dark = photo_check.check(enc((big * 0.25).astype(np.uint8)))
    assert not dark["ok"] and "dark" in [i["code"] for i in dark["issues"]]
    small = photo_check.check(enc(cv2.resize(img, (300, 225))))
    assert "low_resolution" in [i["code"] for i in small["issues"]]
    plain = np.full((900, 1200, 3), (150, 170, 200), np.uint8)
    noisy = np.clip(plain + np.random.default_rng(0).normal(0, 12, plain.shape), 0, 255).astype(np.uint8)
    nothing = photo_check.check(enc(noisy))
    assert not nothing["ok"] and any(i["code"] in ("no_spot", "too_far") for i in nothing["issues"])
    assert photo_check.check(b"not an image")["issues"][0]["code"] == "unreadable"


def test_check_endpoint(client, auth, sample_image):
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict/check", headers=auth, files={"file": ("x.jpg", f, "image/jpeg")})
    assert r.status_code == 200 and "score" in r.json() and r.json()["measures"]["lesion"]["area_pct"] > 2
