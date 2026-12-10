"""The melanoma decision threshold (models/ensemble.json "melanoma_threshold", ml/tune_melanoma.py)."""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services.ml_service import decision_order  # noqa: E402

C = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]


def test_without_threshold_most_likely_first():
    p = np.array([0.05, 0.05, 0.05, 0.05, 0.25, 0.5, 0.05])
    assert [C[i] for i in decision_order(p, C)][:2] == ["nv", "mel"]


def test_melanoma_first_when_it_reaches_the_threshold():
    p = np.array([0.05, 0.05, 0.05, 0.05, 0.25, 0.5, 0.05])
    order = decision_order(p, C, 0.2)
    assert [C[i] for i in order][:3] == ["mel", "nv", "akiec"]
    assert sorted(order) == list(range(len(C)))


def test_below_the_threshold_nothing_changes():
    p = np.array([0.05, 0.05, 0.05, 0.05, 0.15, 0.6, 0.05])
    assert C[decision_order(p, C, 0.2)[0]] == "nv"


def test_deployed_config_has_a_sensible_threshold():
    cfg = json.loads((Path(__file__).resolve().parents[2] / "models" / "ensemble.json").read_text())
    assert 0.1 <= cfg["melanoma_threshold"] <= 0.5
