"""Live updates: a device that listens on /api/events hears about a new analysis made on another device.
(The test client returns a stream only when it ends, so the listener asks for exactly one event.)"""
import json
import threading
import time


def test_events_need_sign_in(client):
    from tests.test_auth import browser
    assert browser().get("/api/events").status_code == 401   # a fresh browser without sign-in cookies


def test_new_analysis_reaches_the_other_device(client, auth, sample_image):
    from services import live_service
    me = client.get("/api/auth/me", headers=auth).json()["id"]
    box = {}

    def listen():
        r = client.get("/api/events", headers=auth, params={"max_events": 1})
        box["status"], box["type"], box["body"] = r.status_code, r.headers["content-type"], r.text

    t = threading.Thread(target=listen, daemon=True)
    t.start()
    for _ in range(100):                      # wait until the "computer" is listening
        if live_service.connected(me):
            break
        time.sleep(0.1)
    assert live_service.connected(me)
    with open(sample_image, "rb") as f:       # the "phone" uploads a photo
        r = client.post("/api/predict", headers=auth, files={"file": ("lesion.jpg", f, "image/jpeg")})
    assert r.status_code == 200, r.text
    t.join(60)
    assert box["status"] == 200 and box["type"].startswith("text/event-stream")
    events = [json.loads(line[5:]) for line in box["body"].splitlines() if line.startswith("data:")]
    assert events[0]["type"] == "hello"
    new = events[-1]
    assert new["type"] == "prediction.create" and new["id"] == r.json()["id"] and new["class"] == r.json()["predicted_class"]
    assert live_service.connected(me) == 0    # the stream closed and unsubscribed


def test_get_app_page_and_apk_download(client, tmp_path, monkeypatch):
    import main
    from config import settings
    monkeypatch.setattr(main, "_APK_BUILT", tmp_path / "none.apk")
    page = client.get("/get-app")
    assert page.status_code == 200 and "SkinFair on your phone" in page.text
    assert "?app=web" in page.text and "?app=apk" in page.text   # the same switch as the app's QR screen
    # two clear choices: the Android app and the web app
    assert 'data-choice="apk"' in page.text and 'data-choice="web"' in page.text and 'href="/"' in page.text
    assert "Not included" in page.text and client.get("/download/skinfair-ai.apk").status_code == 404
    apk = tmp_path / "SkinFair-AI.apk"
    apk.write_bytes(b"PK\x03\x04" + b"0" * 2_000_000)
    monkeypatch.setattr(settings, "APK_PATH", str(apk))
    page = client.get("/get-app")
    assert 'href="/download/skinfair-ai.apk"' in page.text and "2 MB" in page.text
    r = client.get("/download/skinfair-ai.apk")
    assert r.status_code == 200 and r.headers["content-type"] == "application/vnd.android.package-archive"
    assert r.content[:2] == b"PK" and "SkinFair-AI.apk" in r.headers["content-disposition"]


def test_app_version_for_phone_updates(client, tmp_path, monkeypatch):
    import json
    import main
    from config import settings
    monkeypatch.setattr(settings, "APK_PATH", "")
    monkeypatch.setattr(main, "_APK_BUILT", tmp_path / "none.apk")
    assert client.get("/api/app/version").json() == {"available": False}
    apk = tmp_path / "SkinFair-AI.apk"
    apk.write_bytes(b"PK\x03\x04" + b"0" * 1000)
    apk.with_suffix(".json").write_text(json.dumps({"version": "5.0.0", "versionCode": 50000}))
    monkeypatch.setattr(settings, "APK_PATH", str(apk))
    v = client.get("/api/app/version").json()
    assert v["available"] and v["version"] == "5.0.0" and v["version_code"] == 50000 and v["url"] == "/download/skinfair-ai.apk"


def test_get_app_opens_on_the_scanned_choice(client, tmp_path, monkeypatch):
    from config import settings
    apk = tmp_path / "SkinFair-AI.apk"
    apk.write_bytes(b"PK\x03\x04" + b"0" * 1000)
    monkeypatch.setattr(settings, "APK_PATH", str(apk))
    web = client.get("/get-app?app=web").text
    assert '<section data-pane="web">' in web and '<section data-pane="apk" hidden>' in web
    a = client.get("/get-app?app=apk").text
    assert '<section data-pane="apk">' in a and "Download the APK" in a
