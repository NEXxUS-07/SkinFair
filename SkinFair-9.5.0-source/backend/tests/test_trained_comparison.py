"""Optional integration check with private, externally pinned checkpoints."""
import os
from pathlib import Path

import pytest


def test_trained_comparison(client, auth, monkeypatch):
    pin = os.getenv("SKINFAIR_TEST_REPORT_SHA256")
    if not pin:
        pytest.skip("Set SKINFAIR_TEST_REPORT_SHA256 to test local research checkpoints")
    from config import settings
    from routers import research
    root = Path(__file__).resolve().parents[1]
    with (root / "tests/assets/mel_sample.jpg").open("rb") as photo:
        saved = client.post("/api/predict", headers=auth, files={"file": ("test.jpg", photo, "image/jpeg")},
                            data={"explain": "false", "force_dermoscopic": "true"})
    assert saved.status_code == 200, saved.text
    pid = saved.json()["id"]
    monkeypatch.setattr(settings, "RESEARCH_ENSEMBLE_SHA256", pin)
    monkeypatch.setattr(settings, "DATA_DIR", root)
    monkeypatch.setattr(research, "_engine", None)
    outputs = []
    for _ in range(2):
        response = client.get("/api/research/ensemble/" + pid, headers=auth)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["research_only"] and result["review_required"]
        assert sum(result["scores"].values()) == pytest.approx(1.0)
        assert set(result["member_choices"]) == set(research._engine.spec["weights"])
        outputs.append(result)
    assert outputs[0]["scores"] == pytest.approx(outputs[1]["scores"], abs=1e-6)
    history = client.get("/api/history/" + pid, headers=auth).json()
    assert history["predicted_class"] == saved.json()["predicted_class"]
