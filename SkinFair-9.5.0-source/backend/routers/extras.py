"""10.1 extras: product lookup by barcode (Open Beauty Facts / Open Food Facts) and today's UV and weather with
skin-care tips (Open-Meteo). Both services are free and need no key; answers are cached for a while."""
from __future__ import annotations

import re
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from config import settings
from limiter import limiter
from models.db_models import User
from services.auth_service import feature_required, get_current_user

router = APIRouter(tags=["extras"])
UA = {"User-Agent": f"SkinFair/{settings.APP_VERSION} (skin-care app)"}
_cache: dict[str, tuple[float, dict | None]] = {}


def _cached(key: str, ttl: float):
    hit = _cache.get(key)
    return hit[1] if hit and time.time() - hit[0] < ttl else ...


def _keep(key: str, value):
    if len(_cache) > 2000:
        _cache.clear()
    _cache[key] = (time.time(), value)
    return value


# ------------------------------------------------------------------ barcode
SOURCES = ("https://world.openbeautyfacts.org", "https://world.openfoodfacts.org")


def lookup_barcode(code: str, get=None) -> dict | None:
    get = get or (lambda url: httpx.get(url, headers=UA, timeout=8.0))
    for base in SOURCES:
        try:
            r = get(f"{base}/api/v2/product/{code}.json?fields=product_name,brands,ingredients_text,ingredients_text_en,image_front_small_url")
        except httpx.HTTPError:
            continue
        if r.status_code != 200:
            continue
        j = r.json()
        p = j.get("product") or {}
        if j.get("status") != 1 or not p:
            continue
        text = (p.get("ingredients_text_en") or p.get("ingredients_text") or "").strip()
        name = " ".join(x for x in ((p.get("brands") or "").split(",")[0].strip(), (p.get("product_name") or "").strip()) if x)
        return {"code": code, "product_name": name[:120] or None, "ingredients": text[:6000], "image": p.get("image_front_small_url"),
                "source": "Open Beauty Facts" if "beauty" in base else "Open Food Facts"}
    return None


@router.get("/ingredients/barcode/{code}")
@limiter.limit("30/minute")
def barcode(code: str, request: Request, user: User = Depends(feature_required("ingredient_check"))) -> dict:
    code = re.sub(r"\D", "", code)
    if not 8 <= len(code) <= 14:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That does not look like a product barcode (8 to 14 digits).")
    hit = _cached(f"bc:{code}", 7 * 86400)
    out = hit if hit is not ... else _keep(f"bc:{code}", lookup_barcode(code))
    if not out:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This product is not in the open product databases yet. Type or photograph the ingredients instead.")
    if not out["ingredients"]:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Found {out['product_name'] or 'the product'}, but its ingredients are not listed. Photograph the ingredients instead.")
    return out


# ------------------------------------------------------------------ UV & weather
def uv_advice(uv: float | None, humidity: float | None, temp: float | None) -> dict:
    if uv is None:
        level, tone = "unknown", "slate"
    elif uv < 3:
        level, tone = "Low", "emerald"
    elif uv < 6:
        level, tone = "Moderate", "amber"
    elif uv < 8:
        level, tone = "High", "orange"
    elif uv < 11:
        level, tone = "Very high", "red"
    else:
        level, tone = "Extreme", "violet"
    tips = []
    if uv is not None:
        if uv >= 3:
            tips.append("Use SPF 30+ sunscreen and put it on again every 2 hours outdoors.")
        if uv >= 6:
            tips.append("Stay in the shade from 11 am to 3 pm; wear a hat and sunglasses.")
        if uv >= 8:
            tips.append("Skin can burn in under 20 minutes today: cover up and avoid direct sun.")
        if uv < 3:
            tips.append("Low UV: sunscreen is still good for your face if you are outside for long.")
    if humidity is not None:
        if humidity < 35:
            tips.append("Dry air: use a richer moisturiser and drink water; skin may feel tight.")
        elif humidity > 75:
            tips.append("Humid: a light, gel moisturiser; wash sweat off to avoid breakouts and fungal rashes.")
    if temp is not None and temp >= 33:
        tips.append("Hot day: loose cotton clothes help prevent heat rash.")
    if temp is not None and temp <= 8:
        tips.append("Cold: protect lips and hands; avoid very hot showers.")
    return {"level": level, "tone": tone, "tips": tips[:4]}


def fetch_weather(lat: float, lon: float, get=None) -> dict:
    get = get or (lambda url: httpx.get(url, headers=UA, timeout=8.0))
    r = get("https://api.open-meteo.com/v1/forecast?latitude=%.2f&longitude=%.2f&current=uv_index,temperature_2m,relative_humidity_2m,is_day"
            "&daily=uv_index_max&timezone=auto&forecast_days=1" % (lat, lon))
    r.raise_for_status()
    j = r.json()
    cur, daily = j.get("current") or {}, j.get("daily") or {}
    uv_now, uv_max = cur.get("uv_index"), (daily.get("uv_index_max") or [None])[0]
    uv = uv_max if uv_max is not None else uv_now
    return {"uv_now": uv_now, "uv_max": uv_max, "temperature": cur.get("temperature_2m"), "humidity": cur.get("relative_humidity_2m"),
            **uv_advice(uv, cur.get("relative_humidity_2m"), cur.get("temperature_2m"))}


@router.get("/weather")
@limiter.limit("20/minute")
def weather(request: Request, lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180),
            user: User = Depends(get_current_user)) -> dict:
    key = f"wx:{lat:.1f},{lon:.1f}"                 # ~10 km: the exact place is never stored or sent on
    hit = _cached(key, 1800)
    if hit is not ...:
        return hit
    try:
        return _keep(key, fetch_weather(round(lat, 1), round(lon, 1)))
    except (httpx.HTTPError, ValueError) as e:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "The weather service could not be reached. Try again later.") from e
