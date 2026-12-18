"""API integration tests: auth, predict, history, metrics, dashboard, generate."""


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["classifier"] is True


def test_auth_required(client):
    assert client.get("/api/history").status_code == 401
    assert client.get("/api/dashboard/stats").status_code == 401


def test_login_wrong_password(client):
    r = client.post("/api/auth/login", json={"email": "nobody@example.org", "password": "nope"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_credentials"


def test_predict_flow(client, auth, sample_image):
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("lesion.jpg", f, "image/jpeg")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["predicted_class"] in body["all_class_scores"]
    assert body["gradcam_image_url"].startswith("/static/explanations/")
    assert client.get(body["gradcam_image_url"], headers=auth).status_code == 200

    pid = body["id"]
    assert client.patch(f"/api/history/{pid}", headers=auth, json={"saved": True, "notes": "follow-up"}).json()["saved"]
    page = client.get("/api/history", headers=auth, params={"saved_only": True}).json()
    assert page["total"] >= 1
    csv = client.get("/api/history/export", headers=auth)
    assert csv.status_code == 200 and "predicted_class" in csv.text


def test_bad_uploads(client, auth):
    assert client.post("/api/predict", headers=auth, files={"file": ("a.txt", b"x", "text/plain")}).status_code == 415
    assert client.post("/api/predict", headers=auth, files={"file": ("a.png", b"x", "image/png")}).status_code == 400


def test_metrics_and_dashboard(client, auth):
    m = client.get("/api/metrics/fairness", headers=auth)
    assert m.status_code == 200
    data = m.json()
    assert len(data["per_class"]) == 7 and len(data["summary_cards"]) == 3
    d = client.get("/api/dashboard/stats", headers=auth).json()
    assert d["classes_covered"] == 7 and d["model_accuracy"] > 0.5


def test_generate(client, auth):
    r = client.post("/api/generate", headers=auth, json={"class_label": "vasc", "num_images": 2, "steps": 10})
    assert r.status_code == 200, r.text
    assert len(r.json()["images"]) == 2
    assert client.post("/api/generate", headers=auth, json={"class_label": "xyz", "num_images": 2}).status_code == 422


def test_patient_metadata_and_risk_filter(client, auth, sample_image):
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("p.jpg", f, "image/jpeg")},
                        data={"patient_ref": "MRN-1", "patient_age": "58", "patient_sex": "male",
                              "lesion_site": "back", "explain": "false"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["patient_ref"] == "MRN-1" and body["patient_age"] == 58 and body["gradcam_image_url"] is None
    page = client.get("/api/history", headers=auth, params={"search": "mrn-1"}).json()
    assert page["total"] >= 1 and page["items"][0]["lesion_site"] == "back"
    assert client.get("/api/history", headers=auth, params={"risk": body["risk_level"]}).json()["total"] >= 1


def test_profile_password_and_admin(client, auth):
    from tests.test_auth import token_from

    r = client.post("/api/auth/register", json={"email": "r@example.org", "full_name": "Res Earcher",
                                                "password": "pass1234", "role": "researcher"})
    assert r.status_code == 201
    assert client.post("/api/auth/verify-email", json={"token": token_from("verify_email", "r@example.org")}).status_code == 200
    client.cookies.clear()
    r = client.post("/api/auth/token", json={"email": "r@example.org", "password": "pass1234"})
    tok = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert r.json()["user"]["role"] == "patient" and r.json()["user"]["requested_role"] == "researcher"   # until approved
    assert client.patch("/api/auth/me", headers=tok, json={"full_name": "Dr Res"}).json()["full_name"] == "Dr Res"
    bad = client.post("/api/auth/change-password", headers=tok,
                      json={"current_password": "x", "new_password": "newpass99"})
    assert bad.status_code == 400
    ok = client.post("/api/auth/change-password", headers=tok,
                     json={"current_password": "pass1234", "new_password": "newpass99"})
    assert ok.status_code == 204
    assert client.post("/api/auth/token", json={"email": "r@example.org", "password": "newpass99"}).status_code == 200
    assert client.get("/api/admin/users", headers=tok).status_code == 403
    users = client.get("/api/admin/users", headers=auth).json()
    uid = next(u["id"] for u in users if u["email"] == "r@example.org")
    assert client.patch(f"/api/admin/users/{uid}", headers=auth, json={"is_active": False}).json()["is_active"] is False
    assert client.post("/api/auth/login", json={"email": "r@example.org", "password": "newpass99"}).status_code == 403
    assert client.get("/api/auth/me", headers=tok).status_code == 401  # existing sessions die with the account
    client.cookies.clear()


def test_dashboard_activity_and_model_card(client, auth):
    d = client.get("/api/dashboard/stats", headers=auth).json()
    assert len(d["activity"]) == 14 and set(d["risk_breakdown"]) == {"high", "medium", "low"}
    m = client.get("/api/metrics/model", headers=auth).json()
    assert m["classifier"]["img_size"] > 0


def _post(client, auth, name, **data):
    from pathlib import Path

    with open(Path(__file__).parent / "assets" / name, "rb") as f:
        return client.post("/api/predict", headers=auth, files={"file": (name, f, "image/jpeg")},
                           data={"explain": "false", **data})


def test_screening_routes_uploads(client, auth):
    from services.ml_service import MLService

    if MLService.instance().screener is None:
        import pytest
        pytest.skip("screening model not trained")
    face = _post(client, auth, "face_sample.jpg").json()
    assert face["analysis_type"] == "clinical" and face["skin_conditions"][0]["name"] == "Healthy skin"
    other = _post(client, auth, "not_skin_sample.jpg").json()
    assert other["analysis_type"] == "rejected" and "does not look like skin" in other["message"]
    acne = _post(client, auth, "acne_sample.jpg").json()
    assert acne["analysis_type"] == "clinical" and len(acne["skin_conditions"]) == 5
    derm = _post(client, auth, "mel_sample.jpg").json()
    assert derm["analysis_type"] == "dermoscopic" and derm["image_type_scores"]["dermoscopic"] > 0.9
    forced = _post(client, auth, "face_sample.jpg", force_dermoscopic="true").json()
    assert forced["analysis_type"] == "dermoscopic"


def test_assistant_chat(client, auth):
    ctx = {"predicted_class": "mel", "confidence": 0.7, "all_class_scores": {"mel": 0.7, "nv": 0.3}}
    r = client.post("/api/assistant/chat", headers=auth, json={"message": "Is this serious?", "context": ctx})
    assert r.status_code == 200 and "high risk" in r.json()["answer"].lower()
    r = client.post("/api/assistant/chat", headers=auth, json={"message": "what does the heatmap show?"})
    assert "Grad-CAM" in r.json()["answer"]
    assert client.post("/api/assistant/chat", json={"message": "hi"}).status_code == 401


def test_patient_timeline(client, auth):
    for name in ("mel_sample.jpg", "mel_sample.jpg"):
        r = _post(client, auth, name, patient_ref="TL-1", lesion_site="back", force_dermoscopic="true")
        assert r.status_code == 200
    pts = client.get("/api/history/patients", headers=auth).json()
    assert any(p["patient_ref"] == "TL-1" and p["analyses"] == 2 for p in pts)
    tl = client.get("/api/history/timeline", headers=auth, params={"patient_ref": "TL-1"}).json()
    assert tl["groups"][0]["site"] == "back" and len(tl["groups"][0]["items"]) == 2
    assert "change" in tl["groups"][0]["items"][1]
    assert client.get("/api/history/timeline", headers=auth, params={"patient_ref": "nobody"}).status_code == 404


def test_assistant_safety_net(client, auth):
    ctx = {"predicted_class": "nv", "confidence": 0.56, "all_class_scores": {"nv": 0.56, "mel": 0.26, "bkl": 0.18}}
    a = client.post("/api/assistant/chat", headers=auth, json={"message": "Is this serious?", "context": ctx}).json()["answer"]
    assert "cannot be ruled out" in a and "Melanoma" in a


def test_live_endpoint_and_ondemand_shap(client, auth):
    from pathlib import Path

    a = Path(__file__).parent / "assets"
    with open(a / "mel_sample.jpg", "rb") as f:
        live = client.post("/api/predict/live", headers=auth, files={"file": ("f.jpg", f, "image/jpeg")})
    assert live.status_code == 200 and live.json()["image_type"] == "dermoscopic" and live.json()["predicted_class"]
    with open(a / "not_skin_sample.jpg", "rb") as f:
        assert client.post("/api/predict/live", headers=auth, files={"file": ("f.jpg", f, "image/jpeg")}).json()["image_type"] == "not_skin"
    r = _post(client, auth, "mel_sample.jpg", explain="true").json()  # fast path: Grad-CAM only
    assert r["gradcam_image_url"] and r["shap_image_url"] is None
    s = client.post(f"/api/history/{r['id']}/shap", headers=auth)
    assert s.status_code == 200 and s.json()["shap_image_url"] and len(s.json()["top_regions"]) == 3


def test_condition_library(client, auth):
    lst = client.get("/api/conditions", headers=auth).json()
    assert len(lst) == 31
    mel = client.get("/api/conditions/mel", headers=auth).json()
    assert mel["name"] == "Melanoma" and mel["medications"] and mel["see_doctor"]
    fungal = client.get("/api/conditions/Tinea, Ringworm, Candidiasis (Fungal)", headers=auth).json()
    assert any(m["kind"] == "OTC" for m in fungal["medications"])
    assert client.get("/api/conditions/nonexistent", headers=auth).status_code == 404
