"""Skin-condition library: GET /api/conditions, GET /api/conditions/{key}."""
from __future__ import annotations

import hashlib
import json
import logging
import re
import time
import urllib.parse
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from config import settings

from models.db_models import User
from services.auth_service import get_current_user
from services.conditions_kb import CONDITIONS, lookup

router = APIRouter(prefix="/conditions", tags=["conditions"])
log = logging.getLogger("skinfair.conditions")
SUMMARY = ("slug", "name", "aka", "group", "urgency", "model_key", "contagious", "overview")


@router.get("")
def list_conditions(_: User = Depends(get_current_user)) -> list[dict]:
    return [{k: c[k] for k in SUMMARY} | {"n_medications": len(c["medications"])} for c in CONDITIONS]


# ------------------------------------------------------------------ pictures
GALLERY = Path(__file__).resolve().parents[1] / "gallery"
WIKI_UA = {"User-Agent": "SkinFairAI/3.2 (https://github.com/skinfair-ai/skinfair-ai; skin-health app)"}
COMMONS = "https://commons.wikimedia.org/w/api.php"
ALLOWED_IMAGE_HOSTS = {"upload.wikimedia.org"}
_search_cache: dict[str, tuple[float, list]] = {}


def _manifest() -> dict:
    try:
        return json.loads((GALLERY / "manifest.json").read_text())
    except Exception:  # noqa: BLE001
        return {}


def _offline(slug: str) -> list[dict]:
    return [{**i, "url": f"/gallery/{i['file']}"} for i in _manifest().get(slug, [])]


def _strip_html(s: str | None) -> str:
    return re.sub(r"<[^>]+>", "", s or "").strip()[:160]


def commons_search(q: str, limit: int = 12) -> list[dict]:
    """Medical pictures from Wikimedia Commons (openly licensed), cached for a week."""
    key = q.lower().strip()
    hit = _search_cache.get(key)
    if hit and time.time() - hit[0] < 7 * 86400:
        return hit[1]
    r = httpx.get(COMMONS, headers=WIKI_UA, timeout=10, params={
        "action": "query", "format": "json", "generator": "search", "gsrnamespace": 6, "gsrlimit": limit * 2,
        "gsrsearch": f"{q} skin filetype:bitmap", "prop": "imageinfo", "iiprop": "url|extmetadata|mime", "iiurlwidth": 480})
    r.raise_for_status()
    pages = sorted(((r.json().get("query") or {}).get("pages") or {}).values(), key=lambda p: p.get("index", 0))
    out = []
    for p in pages:
        info = (p.get("imageinfo") or [{}])[0]
        if info.get("mime") not in ("image/jpeg", "image/png") or not info.get("thumburl"):
            continue
        m = info.get("extmetadata") or {}
        out.append({"url": "/api/conditions/image-proxy?u=" + urllib.parse.quote(info["thumburl"], safe=""),
                    "kind": "photo", "caption": _strip_html((m.get("ObjectName") or {}).get("value")) or p.get("title", "")[5:],
                    "source": "Wikimedia Commons", "license": _strip_html((m.get("LicenseShortName") or {}).get("value")),
                    "credit": _strip_html((m.get("Artist") or {}).get("value")) or "Wikimedia Commons contributor",
                    "page": info.get("descriptionurl")})
        if len(out) >= limit:
            break
    _search_cache[key] = (time.time(), out)
    return out


@router.get("/image-search")
def image_search(q: str = Query(..., min_length=2, max_length=80), _: User = Depends(get_current_user)) -> dict:
    """Pictures for a disease name: built-in gallery matches first, then live results from Wikimedia Commons."""
    ql = q.lower().strip()
    matches = [c for c in CONDITIONS if ql in c["name"].lower() or any(ql in a.lower() for a in c["aka"])
               or any(w in c["name"].lower() for w in ql.split() if len(w) > 3)]
    offline = [{"condition": c["name"], "slug": c["slug"], "images": _offline(c["slug"])} for c in matches[:4]]
    try:
        live, live_error = commons_search(q), None
    except Exception as e:  # noqa: BLE001
        log.info("commons search failed: %s", e)
        live, live_error = [], "Online pictures are unavailable right now (no internet or the image service refused). Built-in pictures are shown."
    return {"query": q, "offline": [o for o in offline if o["images"]], "live": live, "live_error": live_error}


@router.get("/image-proxy")
def image_proxy(u: str = Query(..., max_length=600), _: User = Depends(get_current_user)) -> Response:
    """Fetch a Wikimedia picture through the server (keeps the page's strict content policy; cached on disk)."""
    parsed = urllib.parse.urlparse(u)
    if parsed.scheme != "https" or parsed.hostname not in ALLOWED_IMAGE_HOSTS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Only Wikimedia images can be shown")
    cache = settings.DATA_DIR / "cache" / "images"
    cache.mkdir(parents=True, exist_ok=True)
    f = cache / (hashlib.sha256(u.encode()).hexdigest() + ".img")
    if not f.exists():
        try:
            r = httpx.get(u, headers=WIKI_UA, timeout=15, follow_redirects=False)
            r.raise_for_status()
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Picture unavailable") from e
        if not r.headers.get("content-type", "").startswith("image/") or len(r.content) > 5 * 1024 * 1024:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Picture unavailable")
        f.write_bytes(r.content)
    data = f.read_bytes()
    kind = "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
    return Response(data, media_type=kind, headers={"Cache-Control": "private, max-age=604800"})


@router.get("/{slug}/images")
def condition_images(slug: str, _: User = Depends(get_current_user)) -> dict:
    c = lookup(slug)
    if not c:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown condition")
    return {"condition": c["name"], "slug": c["slug"], "images": _offline(c["slug"]),
            "search_terms": [c["name"].split("(")[0].strip(), *c["aka"][:2]]}


@router.get("/{key:path}")
def get_condition(key: str, _: User = Depends(get_current_user)) -> dict:
    c = lookup(key)
    if not c:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown condition")
    return c
