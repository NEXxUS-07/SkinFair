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
