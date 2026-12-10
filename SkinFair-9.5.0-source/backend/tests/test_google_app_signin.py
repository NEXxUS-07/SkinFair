"""Sign in with Google from the phone app: the ID token is checked with Google; new Google accounts are patients."""
import httpx

from tests.test_auth import browser, csrf
from tests.test_superadmin import super_browser

APP = {"X-Auth-Mode": "token"}
CID = "123-abc.apps.googleusercontent.com"


class FakeResp:
    def __init__(self, code, data):
        self.status_code, self._d = code, data

    def json(self):
        return self._d


def test_google_signin_settings_and_phone_id_token(client, monkeypatch):
    sa = super_browser()
    assert client.get("/api/auth/providers").json()["google_app_client_id"] is None
    assert browser().post("/api/auth/google/idtoken", json={"id_token": "x" * 40}, headers=APP).status_code == 404
    assert sa.put("/api/admin/google-signin", json={"client_id": "nonsense"}, headers=csrf(sa)).status_code == 422
    g = sa.put("/api/admin/google-signin", json={"client_id": CID, "client_secret": "s3cret-value"}, headers=csrf(sa)).json()
    assert g["client_id"] == CID and g["has_secret"] and g["web"] and g["android_package"] == "ai.skinfair.app"
    assert "s3cret" not in str(sa.get("/api/admin/google-signin").json())
    assert client.get("/api/auth/providers").json()["google_app_client_id"] == CID

    tokens = {
        "good": {"aud": CID, "iss": "https://accounts.google.com", "sub": "g-1001", "email": "Phone.User@Gmail.com",
                 "email_verified": "true", "name": "Phone User"},
        "other-app": {"aud": "999-other.apps.googleusercontent.com", "iss": "accounts.google.com", "sub": "g-2",
                      "email": "x@gmail.com", "email_verified": "true"},
    }
    monkeypatch.setattr(httpx, "get", lambda url, params=None, timeout=None: FakeResp(200, tokens[params["id_token"][:-30]])
                        if params["id_token"][:-30] in tokens else FakeResp(400, {}))
    pad = "_" * 30
    bad = browser().post("/api/auth/google/idtoken", json={"id_token": "other-app" + pad}, headers=APP)
    assert bad.status_code == 401 and "another app" in bad.json()["error"]["message"]
    assert browser().post("/api/auth/google/idtoken", json={"id_token": "forged-token" + pad}, headers=APP).status_code == 401
    r = browser().post("/api/auth/google/idtoken", json={"id_token": "good" + pad}, headers=APP)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["access_token"] and d["refresh_token"] and d["user"]["role"] == "patient" and d["user"]["email"] == "phone.user@gmail.com"
    # same Google account again: same user, signed in
    again = browser().post("/api/auth/google/idtoken", json={"id_token": "good" + pad}, headers=APP).json()
    assert again["user"]["id"] == d["user"]["id"]


def test_google_browser_fallback_for_the_app(client, monkeypatch):
    """The phone app's picker can fail (signing key not registered): it signs in in the browser and claims the session."""
    sa = super_browser()
    sa.put("/api/admin/google-signin", json={"client_id": CID, "client_secret": "s3cret-value"}, headers=csrf(sa))
    secret = "A" * 20 + "b-_" * 6
    app = browser()
    assert app.post("/api/auth/google/app-claim", json={"secret": secret}, headers=APP).json() == {"pending": True}

    web = browser()
    from config import settings
    local = web.get(f"/api/auth/google/login?app={secret}", follow_redirects=False)
    assert local.status_code == 200 and "public https address" in local.text   # Google refuses local redirect addresses
    assert client.get("/api/auth/providers").json()["google_app_browser"] is False
    monkeypatch.setattr(settings, "PUBLIC_URL", "https://skin.example.org")
    monkeypatch.setattr(settings, "COOKIE_SECURE", False)
    assert client.get("/api/auth/providers").json()["google_app_browser"] is True
    r = web.get(f"/api/auth/google/login?app={secret}", follow_redirects=False)
    assert r.status_code == 302 and "accounts.google.com" in r.headers["location"]
    state = r.headers["location"].split("state=")[1].split("&")[0]
    assert state.endswith(".app")

    class FakeClient:
        def __init__(self, *a, **k): pass
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def post(self, *a, **k): return R({"access_token": "t"})
        def get(self, *a, **k): return R({"sub": "g-77", "email": "browser.user@gmail.com", "email_verified": True, "name": "B U"})

    class R:
        def __init__(self, d): self.d = d
        def raise_for_status(self): pass
        def json(self): return self.d

    monkeypatch.setattr(httpx, "Client", FakeClient)
    done = web.get(f"/api/auth/google/callback?code=c&state={state}", follow_redirects=False)
    assert done.status_code == 200 and "Go back to the SkinFair app" in done.text
    assert "sf_access" not in str(done.cookies)            # the browser itself is not signed in

    assert app.post("/api/auth/google/app-claim", json={"secret": "Z" * 40}, headers=APP).json() == {"pending": True}
    got = app.post("/api/auth/google/app-claim", json={"secret": secret}, headers=APP).json()
    assert got["user"]["email"] == "browser.user@gmail.com" and got["user"]["role"] == "patient" and got["access_token"]
    # one use only
    assert app.post("/api/auth/google/app-claim", json={"secret": secret}, headers=APP).json() == {"pending": True}
