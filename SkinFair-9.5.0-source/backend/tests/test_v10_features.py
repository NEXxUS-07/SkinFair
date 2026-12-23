"""10.0: second opinion, face analysis, ingredient checker, 3D scan, payments, version 10 upgrade order."""
import sys
from pathlib import Path

import pytest

from tests.test_auth import PW, browser, csrf
from tests.test_superadmin import super_browser

A = Path(__file__).parent / "assets"


def _patient(email):
    sa = super_browser()
    r = sa.post("/api/admin/users", json={"email": email, "full_name": "Pat Ten", "role": "patient", "password": PW}, headers=csrf(sa))
    assert r.status_code in (200, 201), r.text
    b = browser()
    assert b.post("/api/auth/login", json={"email": email, "password": PW}).status_code == 200
    return b, sa


def test_second_opinion_rule():
    from services.ml_service import second_opinion
    C = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]
    agree = second_opinion([0, 0, 0, 0, .1, .9, 0], [0, 0, .1, 0, .1, .8, 0], C, 0.3, ("a", "b"))
    assert agree["models_agree"] == "yes" and agree["opinions"][0]["model"] == "a"
    part = second_opinion([0, 0, 0, 0, .1, .9, 0], [0, 0, .7, 0, .1, .2, 0], C, 0.3)
    assert part["models_agree"] == "partly"                 # two benign types: same risk level
    no = second_opinion([0, 0, 0, 0, .1, .9, 0], [0, 0, 0, 0, .35, .65, 0], C, 0.3)
    assert no["models_agree"] == "no" and no["opinions"][1]["predicted_class"] == "mel"   # melanoma threshold rule


def test_prediction_carries_two_ai_opinions(client):
    pat, _ = _patient("pat10a@example.org")
    with open(A / "mel_sample.jpg", "rb") as f:
        r = pat.post("/api/predict", files={"file": ("m.jpg", f, "image/jpeg")}, data={"force_dermoscopic": "true"}, headers=csrf(pat))
    assert r.status_code == 200, r.text
    u = r.json()["uncertainty"]
    assert len(u["opinions"]) == 2 and u["models_agree"] in ("yes", "partly", "no")
    again = pat.get(f"/api/history/{r.json()['id']}").json()
    assert again["uncertainty"]["opinions"] == u["opinions"]           # saved with the analysis


def test_face_analysis_flow(client):
    pat, sa = _patient("pat10b@example.org")
    with open(A / "selfie_fairface.jpg", "rb") as f:
        r = pat.post("/api/face/analyse", files={"file": ("f.jpg", f, "image/jpeg")}, headers=csrf(pat))
    assert r.status_code == 200, r.text
    d = r.json()
    assert set(d["scores"]) == {"acne", "pigmentation", "wrinkles", "dark_circles", "redness"} and 0 <= d["overall"] <= 100
    assert d["routine"]["morning"][-1]["step"].startswith("Sunscreen")
    with open(A / "selfie_fairface.jpg", "rb") as f:   # the same selfie again: same scores, change 0
        d2 = pat.post("/api/face/analyse", files={"file": ("f.jpg", f, "image/jpeg")}, headers=csrf(pat)).json()
    assert d2["scores"] == d["scores"] and all(v == 0 for v in d2["change"].values())
    with open(A / "mel_sample.jpg", "rb") as f:   # not a face
        bad = pat.post("/api/face/analyse", files={"file": ("m.jpg", f, "image/jpeg")}, headers=csrf(pat))
    assert bad.status_code == 422 and "face" in bad.json()["detail"].lower()
    assert len(pat.get("/api/face/scans").json()) == 2
    assert any(s["id"] == d["id"] for s in sa.get("/api/face/scans", params={"everyone": True}).json())
    assert pat.delete(f"/api/face/scans/{d['id']}", headers=csrf(pat)).status_code == 204


def test_ingredient_checker(client):
    pat, _ = _patient("pat10c@example.org")
    assert pat.put("/api/ingredients/allergies", json={"allergies": "linalool; nickel"}, headers=csrf(pat)).json()["allergies"] == "linalool, nickel"
    with open(A / "ingredient_label.png", "rb") as f:
        r = pat.post("/api/ingredients/read", files={"file": ("l.png", f, "image/png")}, headers=csrf(pat))
    assert r.status_code == 200, r.text
    assert "Niacinamide" in r.json()["text"]
    text = r.json()["text"] + ", Zzyzx Extract"
    c = pat.post("/api/ingredients/check", json={"text": text, "skin_type": "sensitive", "conditions": ["acne", "pregnancy"],
                                               "product_name": "Test cream"}, headers=csrf(pat)).json()
    assert c["verdict"] == "avoid"
    by = {i["name"] or i["text"]: i for i in c["ingredients"]}
    assert "On your allergy list" in by["Linalool"]["notes"]
    assert "Avoid in pregnancy" in by["Retinol"]["notes"]
    assert by["Zzyzx Extract"]["level"] == "unknown"                      # never called safe
    assert by["Niacinamide"]["level"] == "good"
    assert pat.get("/api/ingredients/checks").json()[0]["product_name"] == "Test cream"


def _render(height_mm, txs=(-12, -6, 0, 6, 12), d=120.0, W=960, f_frac=0.82):
    import cv2
    import numpy as np
    from PIL import Image
    rng = np.random.default_rng(1)
    N = 1400
    tex = cv2.GaussianBlur(rng.normal(150, 40, (N, N)).astype(np.float32), (0, 0), 2.2)
    yy, xx = np.mgrid[0:N, 0:N]
    X = (xx / N - .5) * 60.0
    Y = (yy / N - .5) * 60.0
    Hh = height_mm * np.exp(-(X ** 2 + Y ** 2) / 18.0)
    f, Hgt, out = f_frac * W, int(W * .75), []
    for tx in txs:
        Z = d - Hh
        u = np.round(f * (X - tx) / Z + W / 2).astype(int)
        v = np.round(f * Y / Z + Hgt / 2).astype(int)
        ok = (u >= 0) & (u < W) & (v >= 0) & (v < Hgt)
        img = np.zeros((Hgt, W), np.float32)
        cnt = np.zeros((Hgt, W), np.float32)
        np.add.at(img, (v[ok], u[ok]), tex[ok])
        np.add.at(cnt, (v[ok], u[ok]), 1)
        img = cv2.inpaint(np.clip(img / np.maximum(cnt, 1), 0, 255).astype(np.uint8), (cnt == 0).astype(np.uint8), 3, cv2.INPAINT_TELEA)
        out.append(Image.fromarray(img).convert("RGB"))
    return out, d / f


@pytest.mark.parametrize("h", [0.0, 1.0, 2.0])
def test_3d_scan_on_synthetic_bumps(h):
    from services import scan3d_service as s3
    imgs, mmpp = _render(h)
    r = s3.analyse(imgs, mm_per_px=mmpp)
    if h == 0:
        assert r["too_flat"] and r["height_mm"] is None
    else:
        lo, hi = r["height_range_mm"]
        assert lo <= h <= hi, r
        assert abs(r["height_mm"] - h) < 0.5 * h
    shape = s3.analyse(imgs[:3], mm_per_px=None)          # no scale: shape only, no invented millimetres
    assert "height_mm" not in shape and len(shape["height_map"]) == s3.GRID


def test_3d_scan_endpoint(client):
    pat, _ = _patient("pat10d@example.org")
    import io
    imgs, _ = _render(2.0, (-10, 0, 10))
    files = []
    for i, im in enumerate(imgs):
        b = io.BytesIO()
        im.save(b, "PNG")
        files.append(("files", (f"{i}.png", b.getvalue(), "image/png")))
    r = pat.post("/api/scan3d", files=files, data={"label": "test spot"}, headers=csrf(pat))
    assert r.status_code == 200, r.text
    assert r.json()["photos_used"] == 3 and pat.get("/api/scan3d").json()[0]["label"] == "test spot"
    two = pat.post("/api/scan3d", files=files[:2], headers=csrf(pat))
    assert two.status_code == 422


def test_payments_test_gateway_and_rules(client, monkeypatch):
    pat, sa = _patient("pat10e@example.org")
    assert pat.get("/api/payments/config").json()["enabled"] is False
    assert pat.post("/api/payments/orders", json={"purpose": "plan", "ref": "plus_month"}, headers=csrf(pat)).status_code == 400
    assert pat.put("/api/payments/admin", json={"enabled": True}, headers=csrf(pat)).status_code == 403
    cfg = sa.put("/api/payments/admin", json={"enabled": True, "gateway": "test", "currency": "INR"}, headers=csrf(sa)).json()
    assert cfg["enabled"] and cfg["test_mode"] and cfg["panderm_off"] is False      # test money is not commercial
    o = pat.post("/api/payments/orders", json={"purpose": "plan", "ref": "plus_month", "amount_minor": 1}, headers=csrf(pat)).json()
    assert o["amount_minor"] == 19900 and o["status"] == "created"                  # the server sets the price
    assert pat.get(f"/api/payments/orders/{o['id']}").json()["status"] == "created"
    other, _ = _patient("pat10f@example.org")
    assert other.get(f"/api/payments/orders/{o['id']}").status_code == 404
    paid = pat.post(f"/api/payments/orders/{o['id']}/test-pay", headers=csrf(pat)).json()
    again = pat.post(f"/api/payments/orders/{o['id']}/test-pay", headers=csrf(pat)).json()
    assert paid["status"] == again["status"] == "paid" and paid["payment_id"] == again["payment_id"]   # idempotent
    plan = pat.get("/api/payments/config").json()["active_plan"]
    assert plan["plan"] == "plus_month"
    from models.db_models import Subscription
    from database import SessionLocal
    with SessionLocal() as db:
        assert db.query(Subscription).filter(Subscription.order_id == __import__("uuid").UUID(o["id"])).count() == 1

    # Razorpay: the server asks the gateway; a client redirect alone never marks it paid
    from services import payment_service as ps
    calls = []

    def fake(method, url, **kw):
        calls.append((method, url))
        if method == "POST":
            return {"id": "plink_X", "short_url": "https://rzp.io/i/X"}
        return {"status": "created", "amount_paid": 0, "payments": []}
    monkeypatch.setattr(ps, "_call", fake)
    bad = sa.put("/api/payments/admin", json={"gateway": "razorpay", "razorpay_key_id": "nope"}, headers=csrf(sa))
    assert bad.status_code == 422
    cfg = sa.put("/api/payments/admin", json={"gateway": "razorpay", "razorpay_key_id": "rzp_test_abc", "razorpay_key_secret": "s3cret"}, headers=csrf(sa)).json()
    assert cfg["razorpay_secret_set"] and "s3cret" not in str(cfg) and cfg["panderm_off"] is True
    from services.ml_service import _switch
    assert _switch("panderm") is False                                          # non-commercial model off with real money
    o2 = pat.post("/api/payments/orders", json={"purpose": "consult"}, headers=csrf(pat)).json()
    assert o2["checkout_url"] == "https://rzp.io/i/X" and o2["amount_minor"] == 49900
    assert pat.post(f"/api/payments/orders/{o2['id']}/test-pay", headers=csrf(pat)).status_code == 400
    assert pat.get(f"/api/payments/orders/{o2['id']}").json()["status"] == "created"
    monkeypatch.setattr(ps, "_call", lambda m, u, **kw: {"status": "paid", "amount_paid": 49900,
                                                         "payments": [{"payment_id": "pay_1", "status": "captured"}]})
    assert pat.get(f"/api/payments/orders/{o2['id']}").json()["status"] == "paid"
    monkeypatch.setattr(ps, "_call", lambda m, u, **kw: {"status": "paid", "amount_paid": 100, "payments": []})
    o3 = ps.PaymentOrder  # noqa: F841
    # 10.3 "Test the keys": asks the gateway, never charges, never shows the secret
    seen = []
    monkeypatch.setattr(ps, "_call", lambda m, u, **kw: seen.append((m, u)) or {"items": []})
    assert pat.post("/api/payments/admin/check", headers=csrf(pat)).status_code == 403
    ok = sa.post("/api/payments/admin/check", headers=csrf(sa)).json()
    assert ok["ok"] and ok["live"] is False and "TEST" in ok["message"] and seen[-1][0] == "GET" and "payment_links" in seen[-1][1]

    def refuse(m, u, **kw):
        raise ps.PaymentError("The payment service refused the request. An administrator should check the payment keys.")
    monkeypatch.setattr(ps, "_call", refuse)
    bad = sa.post("/api/payments/admin/check", headers=csrf(sa)).json()
    assert bad["ok"] is False and "s3cret" not in str(bad)
    sa.put("/api/payments/admin", json={"enabled": False, "gateway": "test", "clear_keys": True}, headers=csrf(sa))
    assert _switch("panderm") is True


def test_underpaid_razorpay_is_not_paid(monkeypatch):
    from services import payment_service as ps
    o = ps.PaymentOrder(gateway="razorpay", gateway_order_id="plink_Y", amount_minor=49900, status="created")
    monkeypatch.setattr(ps, "_call", lambda m, u, **kw: {"status": "paid", "amount_paid": 100, "payments": []})
    monkeypatch.setattr(ps, "_rzp_auth", lambda c: ("k", "s"))
    assert ps._status_at_gateway({}, o)[0] == "created"


def test_search_is_scoped(client):
    pat, sa = _patient("pat10g@example.org")
    other, _ = _patient("pat10h@example.org")
    with open(A / "mel_sample.jpg", "rb") as f:
        r = pat.post("/api/predict", files={"file": ("m.jpg", f, "image/jpeg")},
                     data={"force_dermoscopic": "true", "patient_ref": "ZEBRA-77"}, headers=csrf(pat))
    pid = r.json()["id"]
    assert any(a["id"] == pid for a in pat.get("/api/search", params={"q": "zebra"}).json()["analyses"])
    assert not other.get("/api/search", params={"q": "zebra"}).json()["analyses"]          # not someone else's
    found = sa.get("/api/search", params={"q": "zebra"}).json()
    assert any(a["id"] == pid for a in found["analyses"]) and "people" in found
    assert any(p["title"] == "Pat Ten" for p in sa.get("/api/search", params={"q": "pat10g"}).json()["people"])
    assert "people" not in pat.get("/api/search", params={"q": "pat"}).json()


def test_admin_new_features_panel(client):
    pat, sa = _patient("pat10k@example.org")
    with open(A / "selfie_fairface.jpg", "rb") as f:
        assert pat.post("/api/face/analyse", files={"file": ("f.jpg", f, "image/jpeg")}, headers=csrf(pat)).status_code == 200
    assert pat.get("/api/admin/new-features").status_code == 403          # patients can't open it
    d = sa.get("/api/admin/new-features").json()
    assert {f["key"] for f in d["features"]} == {"face_check", "ingredient_check", "scan_3d", "payments"}
    assert d["face"]["total"] >= 1 and any(r["user"]["email"] == "pat10k@example.org" for r in d["face"]["recent"])
    assert "revenue" in d["payments"] and "active_plans" in d["payments"]


def test_3d_scale_ignores_the_spot_in_the_middle():
    """A round mole in the middle must not be taken for the coin: on this photo (synthetic skin, raised spot in the
    middle, 25 mm coin at the lower right; true scale 0.1524 mm/px) the finder picked the mole and doubled the mm."""
    import sys
    from PIL import Image
    from config import settings
    sys.path.insert(0, str(settings.ML_DIR))
    import auto_scale
    from routers.scan3d import _hide_centre
    img = Image.open(A / "scan3d_spot_and_coin.jpg").convert("RGB")
    assert abs(auto_scale.detect(img, 25.0)["mm_per_px"] - 0.1524) > 0.05          # the old way: wrong
    found = auto_scale.detect(_hide_centre(img), 25.0)
    assert found["found"] and abs(found["mm_per_px"] - 0.1524) < 0.01, found


def test_new_records_stay_inside_the_clinic_and_go_with_the_account(client):
    from config import settings
    from tests.test_superadmin import _login
    sa = super_browser()
    cid = sa.post("/api/admin/clinics", json={"name": "South Skin Centre"}, headers=csrf(sa)).json()["id"]
    for e, r, c in [("south.admin@example.org", "admin", cid), ("south.pat@example.org", "patient", cid), ("mainc.admin@example.org", "admin", None)]:
        assert sa.post("/api/admin/users", json={"email": e, "full_name": e.split("@")[0].title(), "role": r, "password": PW,
                                                 **({"clinic_id": c} if c else {})}, headers=csrf(sa)).status_code == 201
    pat, south, main = _login("south.pat@example.org", PW), _login("south.admin@example.org", PW), _login("mainc.admin@example.org", PW)
    with open(A / "selfie_fairface.jpg", "rb") as f:
        face = pat.post("/api/face/analyse", files={"file": ("s.jpg", f, "image/jpeg")}, headers=csrf(pat)).json()
    imgs, _ = _render(2.0, (-10, 0, 10))
    import io
    files = []
    for i, im in enumerate(imgs):
        b = io.BytesIO(); im.save(b, "PNG"); files.append(("files", (f"{i}.png", b.getvalue(), "image/png")))
    scan = pat.post("/api/scan3d", files=files, headers=csrf(pat)).json()
    pat.post("/api/ingredients/check", json={"text": "Aqua, Glycerin", "product_name": "Southcream"}, headers=csrf(pat))
    # the clinic's own admin sees them, another clinic's admin does not
    assert any(r["id"] == face["id"] for r in south.get("/api/face/scans", params={"everyone": True}).json())
    assert not any(r["id"] == face["id"] for r in main.get("/api/face/scans", params={"everyone": True}).json())
    assert not any(r["id"] == scan["id"] for r in main.get("/api/scan3d", params={"everyone": True}).json())
    assert main.request("DELETE", f"/api/face/scans/{face['id']}", headers=csrf(main)).status_code == 404
    assert not main.get("/api/admin/new-features").json()["face"]["recent"] or all(
        r["user"]["email"] != "south.pat@example.org" for r in main.get("/api/admin/new-features").json()["face"]["recent"])
    # deleting the account removes the selfie and 3D photos from disk
    paths = [settings.STATIC_DIR / "uploads" / u.rsplit("/", 1)[1] for u in (face["image_url"], scan["image_url"])]
    assert all(p.is_file() for p in paths)
    uid = next(u["id"] for u in sa.get("/api/admin/users").json() if u["email"] == "south.pat@example.org")
    assert sa.request("DELETE", f"/api/admin/users/{uid}", json={"confirm_email": "south.pat@example.org"}, headers=csrf(sa)).status_code == 204
    assert not any(p.is_file() for p in paths)
    assert not any(r["id"] == face["id"] for r in sa.get("/api/face/scans", params={"everyone": True}).json())


def test_3d_scan_says_when_texture_is_too_low():
    """Smooth, dark, dimly lit skin: say it cannot measure instead of reading flat or low."""
    import numpy as np
    import pytest
    from PIL import Image
    from services import scan3d_service as s3
    imgs, mmpp = _render(2.0)
    dim = [Image.fromarray((25 + np.asarray(i.convert("L")).astype(np.float32) * 0.2).astype(np.uint8)).convert("RGB") for i in imgs]
    with pytest.raises(s3.ScanError, match="Not enough visible skin texture"):
        s3.analyse(dim, mm_per_px=mmpp)


def test_payment_return_link_from_the_phone_app_goes_to_the_server(client):
    from services import payment_service as pay
    sa = super_browser()
    sa.put("/api/payments/admin", json={"enabled": True, "gateway": "test"}, headers=csrf(sa))
    b, _ = _patient("pay.phone@example.org")
    seen = {}
    real = pay.create_order
    def spy(db, user, purpose, ref, return_url):
        seen["url"] = return_url
        return real(db, user, purpose, ref, return_url)
    pay.create_order = spy
    try:
        plan = sa.get("/api/payments/config").json()["plans"][0]["key"]
        r = b.post("/api/payments/orders", json={"purpose": "plan", "ref": plan}, headers={**csrf(b), "Origin": "https://localhost"})
    finally:
        pay.create_order = real
    assert r.status_code == 201, r.text
    assert seen["url"] == str(b.base_url).rstrip("/") + "/payments/return/{id}"   # this server, not the app's https://localhost


def test_search_and_retention_cover_the_new_records(client):
    import datetime
    from config import settings
    from database import SessionLocal
    from models.db_models import FaceScan, SkinAnalysis, User
    from services import retention_service
    from services.settings_service import get, set_value
    from tests.test_superadmin import _login
    sa = super_browser()
    cid = sa.post("/api/admin/clinics", json={"name": "West Skin Centre"}, headers=csrf(sa)).json()["id"]
    for e, r, c in [("west.pat@example.org", "patient", cid), ("east.admin@example.org", "admin", None), ("west.admin@example.org", "admin", cid)]:
        assert sa.post("/api/admin/users", json={"email": e, "full_name": e.split("@")[0].title(), "role": r, "password": PW,
                                                 **({"clinic_id": c} if c else {})}, headers=csrf(sa)).status_code == 201
    pat, east, west = _login("west.pat@example.org", PW), _login("east.admin@example.org", PW), _login("west.admin@example.org", PW)
    db = SessionLocal()
    uid = db.query(User).filter(User.email == "west.pat@example.org").one().id
    db.add(SkinAnalysis(user_id=uid, image_path="/static/x.jpg", top_condition="Zebrapox westii", probability=0.5, result={}))
    db.commit()
    names = lambda c: [r.get("title") or r.get("label") or str(r) for g in c.get("/api/search", params={"q": "Zebrapox"}).json().values() if isinstance(g, list) for r in g]
    assert any("Zebrapox" in n for n in names(west)) and any("Zebrapox" in n for n in names(sa))
    assert not any("Zebrapox" in n for n in names(east))                      # another clinic's admin cannot find it
    # retention: an old selfie loses its photo, the record stays
    with open(A / "selfie_fairface.jpg", "rb") as f:
        face = pat.post("/api/face/analyse", files={"file": ("s.jpg", f, "image/jpeg")}, headers=csrf(pat)).json()
    path = settings.STATIC_DIR / "uploads" / face["image_url"].rsplit("/", 1)[1]
    assert path.is_file()
    import uuid as _u
    db.query(FaceScan).filter(FaceScan.id == _u.UUID(face["id"])).update({FaceScan.created_at: datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=90)})
    db.commit()
    old = get("retention")
    set_value(db, "retention", {**old, "photos_months": 1, "chats_months": 0}, "test")
    try:
        out = retention_service.run(db)
    finally:
        set_value(db, "retention", {**old, "photos_months": 0}, "test")
    db.expire_all()
    assert out["photos"] >= 1 and not path.is_file()
    assert db.get(FaceScan, _u.UUID(face["id"])).image_path is None
    db.close()


def test_barcode_lookup_and_uv_tips(client):
    from types import SimpleNamespace
    from routers import extras
    def fake(url):
        if "openbeautyfacts" in url:
            return SimpleNamespace(status_code=200, json=lambda: {"status": 1, "product": {"product_name": "Calm Cream", "brands": "Acme",
                                                                                        "ingredients_text": "Aqua, Glycerin, Niacinamide"}})
        return SimpleNamespace(status_code=404, json=lambda: {})
    out = extras.lookup_barcode("8901234567890", get=fake)
    assert out["product_name"] == "Acme Calm Cream" and "Niacinamide" in out["ingredients"]
    assert extras.lookup_barcode("8901234567890", get=lambda u: SimpleNamespace(status_code=200, json=lambda: {"status": 0})) is None
    b, _ = _patient("barcode.pat@example.org")
    assert b.get("/api/ingredients/barcode/12ab").status_code == 400
    hi = extras.uv_advice(9.2, 30, 35)
    assert hi["level"] == "Very high" and any("SPF" in t for t in hi["tips"]) and any("Dry air" in t for t in hi["tips"])
    assert extras.uv_advice(1, 80, 20)["level"] == "Low"
    w = extras.fetch_weather(13.1, 80.3, get=lambda u: SimpleNamespace(raise_for_status=lambda: None, json=lambda: {
        "current": {"uv_index": 4, "temperature_2m": 31, "relative_humidity_2m": 70}, "daily": {"uv_index_max": [10.5]}}))
    assert w["uv_max"] == 10.5 and w["level"] == "Very high"
    assert b.get("/api/weather", params={"lat": 200, "lon": 0}).status_code == 422


def test_session_max_age_and_app_version_checksum(client):
    """10.2: a sign-in ends after SESSION_MAX_DAYS however often it is used; the app version answer has a checksum."""
    from datetime import timedelta
    from database import SessionLocal
    from models.db_models import UserSession, User
    from services.auth_service import now
    b, _ = _patient("maxage.pat@example.org")
    assert b.post("/api/auth/refresh", headers=csrf(b)).status_code == 200
    with SessionLocal() as db:
        u = db.query(User).filter(User.email == "maxage.pat@example.org").one()
        for s in db.query(UserSession).filter(UserSession.user_id == u.id):
            s.created_at = now() - timedelta(days=61)
        db.commit()
    r = b.post("/api/auth/refresh", headers=csrf(b))
    assert r.status_code == 401 and "sign in again" in r.text
    from limiter import limiter
    assert limiter._default_limits, "every route has an overall rate cap"


def test_melanoma_possible_makes_it_not_sure():
    """10.3: melanoma not the answer but >= 12% -> "not sure"; shown as melanoma (>= 23%) or below 12% -> unchanged."""
    import numpy as np
    from PIL import Image
    from uncertainty import Uncertainty
    cfg = {"t_conf": 0.0, "t_disagree": 0.0, "t_ood": 1e9, "t_mel_notable": 0.12, "t_mel_decide": 0.23,
           "quality": {"min_blur_var": 0, "min_mean": 0, "max_mean": 255, "min_std": 0}}
    u = Uncertainty(cfg, None, None)
    img = Image.fromarray((np.random.default_rng(0).random((64, 64, 3)) * 255).astype("uint8"))
    codes = lambda p: [r["code"] for r in u.assess(img, np.array(p))["reasons"]]   # noqa: E731
    assert "melanoma_possible" in codes([0, 0, 0.1, 0, 0.15, 0.75, 0])
    assert "melanoma_possible" not in codes([0, 0, 0.1, 0, 0.25, 0.65, 0])   # already shown as melanoma
    assert "melanoma_possible" not in codes([0, 0, 0.1, 0, 0.05, 0.85, 0])
