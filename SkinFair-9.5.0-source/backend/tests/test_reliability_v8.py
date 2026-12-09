"""Rate limits count per signed-in user (not per address), and a failing analysis engine repairs itself."""
from types import SimpleNamespace


def test_rate_limit_counts_per_user(client, auth):
    from limiter import rate_key
    me = client.get("/api/auth/me", headers=auth).json()["id"]
    req = SimpleNamespace(headers={"authorization": auth["Authorization"]}, cookies={},
                          client=SimpleNamespace(host="127.0.0.1"))
    assert rate_key(req) == f"user:{me}"
    anon = SimpleNamespace(headers={}, cookies={}, client=SimpleNamespace(host="10.0.0.7"))
    assert rate_key(anon) == "10.0.0.7"
    bad = SimpleNamespace(headers={"authorization": "Bearer nonsense"}, cookies={}, client=SimpleNamespace(host="10.0.0.8"))
    assert rate_key(bad) == "10.0.0.8"


def test_engine_repairs_itself_after_repeated_failures(monkeypatch):
    from services.ml_service import MLService
    svc = MLService.instance()
    calls = []
    monkeypatch.setattr(svc, "reload_in_background", lambda: calls.append(1))
    monkeypatch.setattr(svc, "_last_reload", 0, raising=False)
    svc._failures = 0
    try:
        raise RuntimeError("boom")
    except RuntimeError:
        svc.note_failure("test")
        assert calls == []                       # one failure: no reload yet
        svc.note_failure("test")
    assert calls == [1]                          # two in a row: the models are loaded again
    svc.note_ok()
    assert svc._failures == 0


def test_unexpected_analysis_error_is_a_retry_not_a_crash(client, auth, sample_image, monkeypatch):
    from services.ml_service import MLService
    svc = MLService.instance()
    monkeypatch.setattr(svc, "reload_in_background", lambda: None)
    monkeypatch.setattr(svc, "predict", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("engine hiccup")))
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("x.jpg", f, "image/jpeg")}, data={"force_dermoscopic": "true"})
    assert r.status_code == 503 and "repairing itself" in r.text
