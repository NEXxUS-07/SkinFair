"""Where on the photo (pointer for clinical photos) and the share rules for extra models."""
import numpy as np
from PIL import Image, ImageDraw


def _skin_with_spot(cx=300, cy=100, r=22):
    img = Image.new("RGB", (400, 300), (222, 176, 146))
    d = ImageDraw.Draw(img)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(176, 52, 52))
    return img


def test_anomaly_map_finds_red_spot(client):   # client: puts ml/ on the path
    import skin_screening as ss
    img = _skin_with_spot()
    small = np.asarray(img.resize((192, 144)))
    m, mask = ss.anomaly_map(small, "red")
    assert mask.mean() > 0.9
    y, x = np.unravel_index(int(np.argmax(m)), m.shape)
    assert abs(x / 192 - 0.75) < 0.08 and abs(y / 144 - 0.333) < 0.1


def test_locate_points_at_spot(client):
    from services.ml_service import MLService
    import skin_screening as ss
    sc = MLService.instance().screener
    loc = sc.locate(_skin_with_spot(), ss.SKIN_CLASSES.index("Acne and Rosacea"))
    px, py = loc["point"]
    assert abs(px - 0.75) < 0.1 and abs(py - 0.333) < 0.12
    x1, y1, x2, y2 = loc["box"]
    assert 0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1
    assert loc["spots"] and all(0 <= s["point"][0] <= 1 for s in loc["spots"])
    assert len(loc["heat"]) >= 4 and max(max(r) for r in loc["heat"]) <= 1
    import json
    json.dumps({k: v for k, v in loc.items() if not k.startswith("_")})   # plain JSON, no numpy types


def test_shares_trained_and_zero_shot(monkeypatch):
    from services import model_registry as mr
    monkeypatch.setattr(mr, "active_extra", lambda: [{"key": "a", "weight": 0.5}, {"key": "b", "weight": 0.5}, {"key": "c", "weight": 0.5}])
    heads = {"a": (np.zeros((7, 4)), np.zeros(7), 0.2), "b": None, "c": None}
    monkeypatch.setattr(mr, "trained_head", lambda k: heads[k])
    s = mr.shares()
    assert s["a"] == 0.2                                   # trained: up to its tested share
    assert abs(s["b"] + s["c"] - mr.UNTRAINED_CAP) < 1e-6  # zero-shot: 15 % together
    assert sum(s.values()) <= mr.TRAINED_CAP + 1e-6
