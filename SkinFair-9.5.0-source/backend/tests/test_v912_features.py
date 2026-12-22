"""9.12: file-by-file phone updates."""
import hashlib


def test_ota_manifest_lists_every_file_with_its_hash(client, tmp_path, monkeypatch):
    from config import settings
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>SkinFair</title>")
    (dist / "assets" / "a.js").write_text("console.log(1)")
    (dist / "build.json").write_text('{"build": "9.12.0-test1", "min_native": 91100}')
    (dist / "ota-builtin-hashes.json").write_text("{}")
    monkeypatch.setattr(settings, "FRONTEND_DIST", dist)
    m = client.get("/api/app/web-manifest").json()
    assert m["build"] == "9.12.0-test1" and m["min_native"] == 91100
    files = {f["file_name"]: f for f in m["manifest"]}
    assert set(files) == {"index.html", "assets/a.js", "build.json"}
    assert files["assets/a.js"]["file_hash"] == hashlib.sha256(b"console.log(1)").hexdigest()
    r = client.get(files["assets/a.js"]["path"])
    assert r.status_code == 200 and r.content == b"console.log(1)"
    assert client.get("/api/app/web-file/9.11.0-old/assets/a.js").status_code == 410
    assert client.get("/api/app/web-file/9.12.0-test1/../build.json").status_code in (404, 400)
    assert client.get("/api/app/web-file/9.12.0-test1/%2e%2e/%2e%2e/etc/passwd").status_code in (404, 400)
