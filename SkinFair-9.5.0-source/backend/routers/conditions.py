"""Skin-condition library: GET /api/conditions, GET /api/conditions/{key}."""
from __future__ import annotations

import hashlib
import hmac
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
WIKI_UA = {"User-Agent": f"SkinFairAI/{settings.APP_VERSION} (skin-health app; picture search) python-httpx"}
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


def _sign(u: str) -> str:
    """Picture links carry a signature so an <img> can load them without a sign-in header (the phone app sends
    its sign-in as a header, which pictures cannot), while the proxy still fetches only pictures this server listed."""
    k = (settings.SECRET_KEY or "skinfair-image-proxy").encode()
    return hmac.new(k, u.encode(), hashlib.sha256).hexdigest()[:32]


def _proxy_url(u: str) -> str:
    return "/api/conditions/image-proxy?u=" + urllib.parse.quote(u, safe="") + "&s=" + _sign(u)


def _terms(q: str) -> set[str]:
    """Words a matching picture must mention: the search words and the names of the conditions they match."""
    ql = q.lower().strip()
    t = {w for w in re.findall(r"[a-z]{4,}", ql)}
    for c in CONDITIONS:
        if ql in c["name"].lower() or any(ql in a.lower() for a in c["aka"]):
            t |= {w for n in [c["name"], *c["aka"]] for w in re.findall(r"[a-z]{4,}", n.lower())}
    return t - {"skin", "disease", "other", "with", "and", "infection", "infections", "related"}


def commons_search(q: str, limit: int = 12) -> list[dict]:
    """Medical pictures from Wikimedia Commons (openly licensed), cached for a week. Only pictures whose title,
    description or categories name the condition are kept (no unrelated photos)."""
    key = q.lower().strip()
    hit = _search_cache.get(key)
    if hit and time.time() - hit[0] < 7 * 86400:
        return hit[1]
    r = httpx.get(COMMONS, headers=WIKI_UA, timeout=10, params={
        "action": "query", "format": "json", "generator": "search", "gsrnamespace": 6, "gsrlimit": limit * 2,
        "gsrsearch": f"{q} skin filetype:bitmap", "prop": "imageinfo", "iiprop": "url|extmetadata|mime",
        "iiurlwidth": 500})   # 500 px: one of Wikimedia's standard thumbnail sizes (others can be refused)
    r.raise_for_status()
    pages = sorted(((r.json().get("query") or {}).get("pages") or {}).values(), key=lambda p: p.get("index", 0))
    out, terms = [], _terms(q)
    for p in pages:
        info = (p.get("imageinfo") or [{}])[0]
        if info.get("mime") not in ("image/jpeg", "image/png") or not info.get("thumburl"):
            continue
        m = info.get("extmetadata") or {}
        about = " ".join([p.get("title", ""), *((m.get(k) or {}).get("value") or "" for k in ("ObjectName", "Categories"))]).lower()
        if terms and not any(t in about for t in terms):
            continue
        out.append({"url": _proxy_url(info["thumburl"]), "direct": info["thumburl"],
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
def image_proxy(u: str = Query(..., max_length=600), s: str = Query("", max_length=64)) -> Response:
    """Fetch a Wikimedia picture through the server (keeps the page's strict content policy; cached on disk).
    Only signed links from the picture search are served."""
    parsed = urllib.parse.urlparse(u)
    if parsed.scheme != "https" or parsed.hostname not in ALLOWED_IMAGE_HOSTS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Only Wikimedia images can be shown")
    if not hmac.compare_digest(s, _sign(u)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Unknown picture link")
    cache = settings.DATA_DIR / "cache" / "images"
    cache.mkdir(parents=True, exist_ok=True)
    f = cache / (hashlib.sha256(u.encode()).hexdigest() + ".img")
    if not f.exists():
        try:
            r = httpx.get(u, headers=WIKI_UA, timeout=15, follow_redirects=False)
            if r.is_redirect and urllib.parse.urlparse(r.headers.get("location", "")).hostname in ALLOWED_IMAGE_HOSTS:
                r = httpx.get(r.headers["location"], headers=WIKI_UA, timeout=15, follow_redirects=False)
            r.raise_for_status()
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Picture unavailable") from e
        if not r.headers.get("content-type", "").startswith("image/") or len(r.content) > 5 * 1024 * 1024:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Picture unavailable")
        f.write_bytes(r.content)
    data = f.read_bytes()
    kind = "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
    return Response(data, media_type=kind, headers={"Cache-Control": "private, max-age=604800"})



# ------------------------------------------------------------------ medicine pictures
# What each form of medicine looks like (tablets, capsules, cream tube...): real, openly licensed photos from
# Wikimedia Commons, found once by the server and kept for 30 days. Generic forms, never a brand's product.
MED_FORMS = {
    "tablet": ("tablets pills blister pack", ("tablet", "pill", "blister")),
    "capsule": ("capsules medicine", ("capsule",)),
    "tube": ("ointment tube medicine cream", ("tube", "ointment", "cream")),
    "bottle": ("lotion bottle medicine", ("bottle", "lotion", "solution")),
    "injection": ("syringe injection medicine", ("syringe", "injection")),
    "sun": ("sunscreen lotion", ("sunscreen", "sun cream", "sunblock", "sun screen")),
}
_OPEN = re.compile(r"^(cc0|public domain|pd|cc by(-sa)? [1-4]\.0)", re.I)


def _medicine_photo(form: str) -> dict | None:
    q, words = MED_FORMS[form]
    r = httpx.get(COMMONS, headers=WIKI_UA, timeout=10, params={
        "action": "query", "format": "json", "generator": "search", "gsrnamespace": 6, "gsrlimit": 20,
        "gsrsearch": f"{q} filetype:bitmap", "prop": "imageinfo", "iiprop": "url|extmetadata|mime|size", "iiurlwidth": 330})
    r.raise_for_status()
    for p in sorted(((r.json().get("query") or {}).get("pages") or {}).values(), key=lambda p: p.get("index", 0)):
        info = (p.get("imageinfo") or [{}])[0]
        m = info.get("extmetadata") or {}
        lic = _strip_html((m.get("LicenseShortName") or {}).get("value"))
        if (info.get("mime") != "image/jpeg" or not info.get("thumburl") or not _OPEN.match(lic)
                or (info.get("width") or 0) < 500 or not any(w in p.get("title", "").lower() for w in words)):
            continue
        return {"url": _proxy_url(info["thumburl"]), "direct": info["thumburl"], "license": lic,
                "credit": _strip_html((m.get("Artist") or {}).get("value")) or "Wikimedia Commons contributor",
                "page": info.get("descriptionurl"), "source": "Wikimedia Commons"}
    return None


@router.get("/medicine-photos")
def medicine_photos(_: User = Depends(get_current_user)) -> dict:
    """{form: photo or null}. Empty when offline: the app then shows its drawn pictures."""
    f = settings.DATA_DIR / "cache" / "medicine_photos.json"
    try:
        cached = json.loads(f.read_text())
        if time.time() - cached.get("at", 0) < 30 * 86400 and cached.get("photos"):
            return cached["photos"]
    except Exception:  # noqa: BLE001
        pass
    photos = {}
    for form in MED_FORMS:
        try:
            photos[form] = _medicine_photo(form)
        except Exception as e:  # noqa: BLE001
            log.info("medicine photo %s: %s", form, e)
            return {}          # offline or refused: try again next time
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps({"at": time.time(), "photos": photos}))
    return photos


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
