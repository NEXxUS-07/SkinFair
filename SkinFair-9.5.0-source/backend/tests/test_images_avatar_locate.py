"""Condition pictures (built-in gallery + live search through a proxy), profile pictures, approximate location."""
import io

import httpx
from PIL import Image

from tests.test_auth import csrf, verified_browser


class FakeResp:
    def __init__(self, json_data=None, content=b"", ctype="application/json", code=200):
        self._j, self.content, self.status_code = json_data, content, code
        self.headers = {"content-type": ctype}
        self.is_redirect = False

    def json(self):
        return self._j

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("x", request=None, response=None)


def _jpeg(w=40, h=30):
    b = io.BytesIO()
    Image.new("RGB", (w, h), (200, 120, 90)).save(b, "JPEG")
    return b.getvalue()


def test_built_in_gallery(client, auth):
    d = client.get("/api/conditions/melanoma/images", headers=auth).json()
    assert len(d["images"]) >= 4 and {i["kind"] for i in d["images"]} == {"dermoscopy", "clinical photo"}
    img = d["images"][0]
    assert img["license"] and img["credit"]
    r = client.get(img["url"])
    assert r.status_code == 200 and r.content[:2] == b"\xff\xd8"
    psor = client.get("/api/conditions/psoriasis/images", headers=auth).json()
    assert psor["images"] and all(i["kind"] == "clinical photo" for i in psor["images"])


def test_live_search_and_proxy(client, auth, monkeypatch):
    from routers import conditions
    conditions._search_cache.clear()
    thumb = "https://upload.wikimedia.org/wikipedia/commons/thumb/x/xy/Test.jpg/480px-Test.jpg"
    api = {"query": {"pages": {"1": {"index": 1, "title": "File:Psoriasis on elbow.jpg", "imageinfo": [{
        "mime": "image/jpeg", "thumburl": thumb, "descriptionurl": "https://commons.wikimedia.org/wiki/File:Test.jpg",
        "extmetadata": {"LicenseShortName": {"value": "CC BY-SA 4.0"}, "Artist": {"value": "<a href='x'>Dr. Example</a>"}}}]}}}}

    def fake_get(url, **kw):
        if url == conditions.COMMONS:
            assert "SkinFairAI" in kw["headers"]["User-Agent"]
            return FakeResp(api)
        if url == thumb:
            return FakeResp(content=_jpeg(), ctype="image/jpeg")
        raise AssertionError(url)

    monkeypatch.setattr(conditions.httpx, "get", fake_get)
    d = client.get("/api/conditions/image-search?q=psoriasis", headers=auth).json()
    assert d["offline"] and d["offline"][0]["slug"] == "psoriasis"
    live = d["live"][0]
    assert live["license"] == "CC BY-SA 4.0" and live["credit"] == "Dr. Example" and live["url"].startswith("/api/conditions/image-proxy")
    r = client.get(live["url"], headers=auth)
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    assert client.get("/api/conditions/image-proxy?u=https://evil.example/x.jpg", headers=auth).status_code == 400
    assert client.get(live["url"].split("&s=")[0] + "&s=" + "0" * 32).status_code == 403   # unsigned: refused
    assert client.get(live["url"]).status_code == 200   # signed: loads in an <img> without a sign-in header

    def offline_get(url, **kw):
        raise httpx.ConnectError("no internet")
    monkeypatch.setattr(conditions.httpx, "get", offline_get)
    conditions._search_cache.clear()
    d = client.get("/api/conditions/image-search?q=urticaria", headers=auth).json()
    assert d["live"] == [] and d["live_error"] and d["offline"]


def test_profile_picture(client):
    c = verified_browser(client, "avatar@example.org")
    r = c.post("/api/auth/me/avatar", files={"file": ("me.jpg", _jpeg(800, 500), "image/jpeg")}, headers=csrf(c))
    assert r.status_code == 200, r.text
    url = r.json()["avatar_url"]
    assert url.startswith("/static/avatars/") and c.get("/api/auth/me").json()["avatar_url"] == url
    img = Image.open(io.BytesIO(c.get(url).content))
    assert img.size == (256, 256)
    bad = c.post("/api/auth/me/avatar", files={"file": ("x.jpg", b"not an image", "image/jpeg")}, headers=csrf(c))
    assert bad.status_code == 400
    assert c.delete("/api/auth/me/avatar", headers=csrf(c)).json()["avatar_url"] is None
    assert c.get(url).status_code == 404


def test_approximate_location(client, auth, monkeypatch):
    from routers import care
    monkeypatch.setattr(care.httpx, "get", lambda url, **kw: FakeResp({"success": True, "latitude": 19.07, "longitude": 72.87,
                                                                        "city": "Mumbai", "country": "India"}))
    d = client.get("/api/care/locate", headers=auth).json()
    assert d["city"] == "Mumbai" and d["lat"] == 19.07 and d["accuracy_km"] == 10

    def down(url, **kw):
        raise httpx.ConnectError("offline")
    monkeypatch.setattr(care.httpx, "get", down)
    assert client.get("/api/care/locate", headers=auth).status_code == 502


def test_medicine_photos(client, auth, monkeypatch):
    """9.7.1: real, openly licensed photos of medicine forms (tablets, tube...) for the treatment panel."""
    from routers import conditions
    from config import settings
    (settings.DATA_DIR / "cache" / "medicine_photos.json").unlink(missing_ok=True)

    def page(title, lic, width=800):
        return {"index": 1, "title": f"File:{title}", "imageinfo": [{"mime": "image/jpeg", "width": width,
                "thumburl": f"https://upload.wikimedia.org/x/330px-{title}", "descriptionurl": "https://commons.wikimedia.org/x",
                "extmetadata": {"LicenseShortName": {"value": lic}, "Artist": {"value": "A. Photographer"}}}]}

    def fake_get(url, **kw):
        q = kw["params"]["gsrsearch"]
        pages = {"1": page("Brand logo tablets.jpg", "Fair use"), "2": {**page("White tablets.jpg", "CC BY-SA 4.0"), "index": 2},
                 "3": {**page("Ointment tube.jpg", "CC0"), "index": 3}} if "tablets" in q or "ointment" in q else {}
        return FakeResp({"query": {"pages": pages}})

    monkeypatch.setattr(conditions.httpx, "get", fake_get)
    d = client.get("/api/conditions/medicine-photos", headers=auth).json()
    assert d["tablet"]["license"] == "CC BY-SA 4.0" and "White_tablets" not in d["tablet"]["url"] and "&s=" in d["tablet"]["url"]
    assert d["tube"]["license"] == "CC0" and d["capsule"] is None

    def offline(url, **kw):
        raise httpx.ConnectError("offline")
    monkeypatch.setattr(conditions.httpx, "get", offline)
    assert client.get("/api/conditions/medicine-photos", headers=auth).json() == d   # cached
