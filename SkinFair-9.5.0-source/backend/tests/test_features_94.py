"""9.4: the newer parts of the app can be switched on or off per role in the admin panel."""
from services.settings_service import FEATURES, PATIENT_FEATURES, _defaults

NEW = ["full_dashboard", "look_switch", "share_app", "instant_alerts", "motion_background", "swipe_review", "update_prompt"]


def test_new_features_listed_with_labels():
    for k in NEW:
        assert k in FEATURES and FEATURES[k]


def test_default_roles():
    feats = _defaults()["features"]
    assert "patient" not in feats["full_dashboard"] and "clinician" in feats["full_dashboard"]
    assert "patient" in feats["share_app"] and "patient" in feats["update_prompt"]
    assert {"look_switch", "instant_alerts", "motion_background"} <= PATIENT_FEATURES
