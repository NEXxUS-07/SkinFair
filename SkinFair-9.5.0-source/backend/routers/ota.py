"""9.11 over-the-air update (9.12: file by file, see web_manifest) of the phone app's web layer (self-hosted). The server offers its own frontend build
(frontend/dist, the same build as inside its desktop app and APK) as a zip with a SHA-256, and the build id from
dist/build.json. The phone app downloads it when its build id differs and its native app is new enough."""
from __future__ import annotations

import hashlib
import json
import threading
import zipfile
from pathlib import Path

from fastapi import APIRouter, HTTPException, status
from fastapi.responses import FileResponse

from config import settings

router = APIRouter(prefix="/app", tags=["app updates"])
_lock = threading.Lock()


def _info() -> dict | None:
    p = Path(settings.FRONTEND_DIST) / "build.json"
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return None


def _bundle(build: str) -> tuple[Path, str]:
    """dist/ zipped once per build (index.html at the zip root, as the updater expects), with its SHA-256."""
    out = settings.DATA_DIR / "cache" / "ota"
    out.mkdir(parents=True, exist_ok=True)
    safe = "".join(c for c in build if c.isalnum() or c in "-._")[:60]
    z, h = out / f"web-{safe}.zip", out / f"web-{safe}.sha256"
    with _lock:
        if not (z.is_file() and h.is_file()):
            for old in out.glob("web-*"):
                old.unlink(missing_ok=True)
            dist = Path(settings.FRONTEND_DIST)
            tmp = z.with_suffix(".part")
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as f:
                for p in sorted(dist.rglob("*")):
                    if p.is_file():
                        f.write(p, p.relative_to(dist).as_posix())
            sha = hashlib.sha256()
            with tmp.open("rb") as fh:
                for chunk in iter(lambda: fh.read(1 << 20), b""):
                    sha.update(chunk)
            tmp.replace(z)
            h.write_text(sha.hexdigest())
    return z, h.read_text().strip()


def _ready(build: str) -> str | None:
    out = settings.DATA_DIR / "cache" / "ota"
    safe = "".join(c for c in build if c.isalnum() or c in "-._")[:60]
    h = out / f"web-{safe}.sha256"
    return h.read_text().strip() if h.is_file() and (out / f"web-{safe}.zip").is_file() else None


_warming = threading.Event()


def warm() -> None:
    """Pack the bundle in the background (called at server start), so the first phone does not wait for it."""
    info = _info()
    if not info or _warming.is_set():
        return
    _warming.set()

    def run():
        try:
            _bundle(info["build"])
        except OSError:
            pass
        finally:
            _warming.clear()
    threading.Thread(target=run, name="ota-pack", daemon=True).start()


@router.get("/web-update")
def web_update() -> dict:
    """What the phone app should run: build id, oldest native app it needs, and the bundle's SHA-256. While the
    bundle is still being packed: {"preparing": true} (the phone asks again at its next start)."""
    info = _info()
    if not info or not (Path(settings.FRONTEND_DIST) / "index.html").is_file():
        return {"build": None}
    sha = _ready(info["build"])
    if not sha:
        warm()
        return {"build": info["build"], "preparing": True}
    return {"build": info["build"], "min_native": info.get("min_native", 0), "sha256": sha, "version": settings.APP_VERSION,
            "size": (settings.DATA_DIR / "cache" / "ota" / f"web-{''.join(c for c in info['build'] if c.isalnum() or c in '-._')[:60]}.zip").stat().st_size}


@router.get("/web-bundle.zip")
def web_bundle():
    info = _info()
    if not info:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No update bundle on this server")
    z, _ = _bundle(info["build"])
    return FileResponse(z, media_type="application/zip", filename="skinfair-web.zip")


# ---------------------------------------------------------------- 9.12: delta updates, file by file
_manifest: dict = {}


def _file_hashes(build: str) -> list[dict]:
    """[{file_name, file_hash (SHA-256), size}] for every file of dist/, worked out once per build."""
    with _lock:
        if _manifest.get("build") != build:
            dist = Path(settings.FRONTEND_DIST)
            out = []
            for p in sorted(dist.rglob("*")):
                if not p.is_file() or p.name == "ota-builtin-hashes.json":
                    continue
                sha = hashlib.sha256()
                with p.open("rb") as fh:
                    for chunk in iter(lambda: fh.read(1 << 20), b""):
                        sha.update(chunk)
                out.append({"file_name": p.relative_to(dist).as_posix(), "file_hash": sha.hexdigest(), "size": p.stat().st_size})
            _manifest.clear()
            _manifest.update(build=build, files=out)
        return list(_manifest["files"])


@router.get("/web-manifest")
def web_manifest() -> dict:
    """The phone app's new web layer as a list of files with their SHA-256. The phone's updater copies every file it
    already has (inside the APK, or from an earlier update) and downloads only the ones that changed, so an update
    is usually a few MB instead of the whole ~100 MB bundle."""
    info = _info()
    if not info or not (Path(settings.FRONTEND_DIST) / "index.html").is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No update on this server")
    build = info["build"]
    safe = "".join(c for c in build if c.isalnum() or c in "-._")[:60]
    files = _file_hashes(build)
    return {"build": build, "version": settings.APP_VERSION, "min_native": info.get("min_native", 0),
            "total_size": sum(f["size"] for f in files),
            "manifest": [{"file_name": f["file_name"], "file_hash": f["file_hash"], "size": f["size"],
                          "path": f"/api/app/web-file/{safe}/{f['file_name']}"} for f in files]}


@router.get("/web-file/{build}/{path:path}")
def web_file(build: str, path: str):
    """One file of the current web layer (the build id in the address keeps old links from mixing builds)."""
    info = _info()
    safe = "".join(c for c in (info or {}).get("build", "") if c.isalnum() or c in "-._")[:60]
    if not info or build != safe:
        raise HTTPException(status.HTTP_410_GONE, "This update was replaced by a newer one")
    dist = Path(settings.FRONTEND_DIST).resolve()
    f = (dist / path).resolve()
    if dist not in f.parents or not f.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return FileResponse(f, headers={"Cache-Control": "public, max-age=31536000, immutable"})
