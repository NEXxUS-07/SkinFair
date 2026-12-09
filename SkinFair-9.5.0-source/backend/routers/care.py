"""Find nearby dermatologists, clinics, hospitals and pharmacies (OpenStreetMap, no API key).

GET /api/care/nearby?lat=..&lon=..&radius_km=5
GET /api/care/geocode?q=Mumbai

Primary source is the Overpass API (rich tags incl. ``healthcare:speciality=dermatology``);
if it is unreachable or slow we fall back to Nominatim POI search inside a bounding box.
Results are cached for 6 hours per rounded location. Respect the OSM usage policies:
low volume, a descriptive User-Agent and caching.
"""
from __future__ import annotations

import logging
import math
import re
import time
import urllib.parse
from typing import Literal
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from limiter import limiter

from models.db_models import User
from services.auth_service import feature_required, get_current_user

router = APIRouter(prefix="/care", tags=["care"])
log = logging.getLogger("skinfair.care")
UA = {"User-Agent": "SkinFairAI/6.1 (skin-health app)"}
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
NOMINATIM = "https://nominatim.openstreetmap.org"
_cache: dict[tuple, tuple[float, object]] = {}
TTL = 6 * 3600


_pool = ThreadPoolExecutor(max_workers=6, thread_name_prefix="care")


def _race(calls):
    """Run the zero-argument callables at the same time; return the first result that is not None (or raise the
    last error). Much faster than trying slow map mirrors / location services one after another."""
    pending = {_pool.submit(c) for c in calls}
    last = None
    while pending:
        done, pending = wait(pending, return_when=FIRST_COMPLETED)
        for f in done:
            try:
                v = f.result()
            except Exception as ex:  # noqa: BLE001
                last = ex
                continue
            if v is not None:
                for o in pending:
                    o.cancel()
                return v
    raise RuntimeError(str(last) if last else "no answer")


def _cached(key, fn):
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < TTL:
        return hit[1]
    val = fn()
    _cache[key] = (time.time(), val)
    return val


def _km(lat1, lon1, lat2, lon2) -> float:
    p = math.pi / 180
    a = 0.5 - math.cos((lat2 - lat1) * p) / 2 + math.cos(lat1 * p) * math.cos(lat2 * p) * (1 - math.cos((lon2 - lon1) * p)) / 2
    return 12742 * math.asin(math.sqrt(a))


def _category(tags: dict) -> str:
    spec = (tags.get("healthcare:speciality") or "") + " " + (tags.get("name") or "")
    if "dermatolog" in spec.lower() or "skin" in spec.lower():
        return "dermatology"
    t = tags.get("amenity") or tags.get("healthcare") or ""
    return {"hospital": "hospital", "clinic": "clinic", "doctors": "doctor", "doctor": "doctor",
            "pharmacy": "pharmacy", "chemist": "pharmacy"}.get(t, "clinic")


def _address(tags: dict) -> str | None:
    parts = [" ".join(x for x in (tags.get("addr:housenumber"), tags.get("addr:street")) if x),
             tags.get("addr:city") or tags.get("addr:suburb"), tags.get("addr:postcode")]
    s = ", ".join(p for p in parts if p)
    return s or tags.get("addr:full")


def _split(v: str | None) -> list[str]:
    return [x.strip().replace("_", " ") for x in (v or "").replace(",", ";").split(";") if x.strip()]


def _place(name, cat, lat, lon, tags, origin, osm_type, osm_id, address=None) -> dict:
    phone = tags.get("phone") or tags.get("contact:phone") or tags.get("contact:mobile")
    return {
        "name": name, "category": cat, "lat": lat, "lon": lon,
        "distance_km": round(_km(origin[0], origin[1], lat, lon), 2),
        "address": address or _address(tags),
        "phone": phone,
        "phones": _split(phone) if phone else [],
        "whatsapp": tags.get("contact:whatsapp"),
        "email": tags.get("email") or tags.get("contact:email"),
        "website": tags.get("website") or tags.get("contact:website") or tags.get("url"),
        "opening_hours": tags.get("opening_hours"),
        "emergency": tags.get("emergency") == "yes" or tags.get("healthcare") == "emergency",
        "speciality": tags.get("healthcare:speciality"),
        "specialities": _split(tags.get("healthcare:speciality")),
        "wheelchair": tags.get("wheelchair"),
        "operator": tags.get("operator") or tags.get("brand"),
        "operator_type": tags.get("operator:type"),
        "beds": tags.get("beds"),
        "description": tags.get("description"),
        "fee": tags.get("fee"),
        "check_date": tags.get("check_date") or tags.get("survey:date"),
        "city": tags.get("addr:city") or tags.get("addr:suburb"),
        "postcode": tags.get("addr:postcode"),
        "osm_note_url": f"https://www.openstreetmap.org/note/new#map=19/{lat}/{lon}",
        "osm_url": f"https://www.openstreetmap.org/{osm_type}/{osm_id}",
        "directions_url": "https://www.google.com/maps/dir/?api=1&destination=" + urllib.parse.quote(f"{lat},{lon}"),
    }


def _overpass(lat: float, lon: float, r_m: int) -> list[dict]:
    q = f"""[out:json][timeout:15];
(
  nwr(around:{r_m},{lat},{lon})["healthcare:speciality"~"dermatology",i];
  nwr(around:{r_m},{lat},{lon})[amenity~"^(hospital|clinic|doctors)$"];
  nwr(around:{r_m},{lat},{lon})[healthcare~"^(hospital|clinic|doctor|centre)$"];
  nwr(around:{r_m},{lat},{lon})[amenity=pharmacy];
);
out center tags 300;"""
    def ask(url):
        r = httpx.post(url, data={"data": q}, headers=UA, timeout=8)
        r.raise_for_status()
        out = []
        for e in r.json().get("elements", []):
            t = e.get("tags", {})
            if not t.get("name"):
                continue
            la, lo = e.get("lat") or e.get("center", {}).get("lat"), e.get("lon") or e.get("center", {}).get("lon")
            if la is None:
                continue
            out.append(_place(t["name"], _category(t), la, lo, t, (lat, lon), e["type"], e["id"]))
        return out
    try:   # all mirrors at once, the first good answer wins
        return _race([lambda u=u: ask(u) for u in OVERPASS])
    except RuntimeError as ex:
        raise RuntimeError(f"overpass unavailable: {ex}") from ex


def _nominatim(lat: float, lon: float, r_km: float) -> list[dict]:
    dlat = r_km / 111.0
    dlon = r_km / (111.0 * max(0.2, math.cos(math.radians(lat))))
    box = f"{lon - dlon},{lat + dlat},{lon + dlon},{lat - dlat}"
    out, seen = [], set()
    for term in ("dermatologist", "skin clinic", "hospital", "clinic", "doctors", "pharmacy"):
        try:
            r = httpx.get(f"{NOMINATIM}/search", headers=UA, timeout=10, params={
                "q": term, "viewbox": box, "bounded": 1, "format": "jsonv2", "limit": 25,
                "extratags": 1, "addressdetails": 1})
            r.raise_for_status()
            for x in r.json():
                key = (x.get("osm_type"), x.get("osm_id"))
                if key in seen or not x.get("name"):
                    continue
                seen.add(key)
                t = dict(x.get("extratags") or {})
                t.setdefault(x.get("category", "amenity"), x.get("type"))
                t["name"] = x["name"]
                a = x.get("address") or {}
                addr = ", ".join(p for p in (" ".join(v for v in (a.get("house_number"), a.get("road")) if v),
                                             a.get("city") or a.get("town") or a.get("suburb"), a.get("postcode")) if p)
                cat = "dermatology" if term in ("dermatologist", "skin clinic") else _category(t)
                out.append(_place(x["name"], cat, float(x["lat"]), float(x["lon"]), t, (lat, lon),
                                  x.get("osm_type", "node"), x.get("osm_id"), addr or None))
        except Exception as ex:  # noqa: BLE001
            log.warning("nominatim %s failed: %s", term, ex)
        time.sleep(1.05)  # Nominatim policy: max 1 request / second
    return out


def _reuse_nearby(lat: float, lon: float, radius_km: float):
    """A recent search that already covers this circle (bigger radius, centre close by): answer from it at once
    instead of asking the map service again (moving a little or shrinking the radius is then instant)."""
    for k, (t, val) in list(_cache.items()):
        if k[0] != "nearby" or time.time() - t >= TTL:
            continue
        d = _km(lat, lon, k[1], k[2])
        if d < 0.5 and k[3] >= radius_km + d:
            places = []
            for p in val["places"]:
                q = {**p, "distance_km": round(_km(lat, lon, p["lat"], p["lon"]), 2)}
                if q["distance_km"] <= radius_km * 1.05:
                    places.append(q)
            places.sort(key=lambda p: p["distance_km"])
            return {"source": val["source"], "places": places}
    return None


@router.get("/nearby")
def nearby(lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180),
           radius_km: float = Query(5, ge=0.5, le=30), _: User = Depends(feature_required("care_finder"))) -> dict:
    key = ("nearby", round(lat, 2), round(lon, 2), radius_km)
    reuse = _reuse_nearby(lat, lon, radius_km)
    if reuse is not None and key not in _cache:
        _cache[key] = (time.time(), reuse)

    def fetch():
        try:
            places, source = _overpass(lat, lon, int(radius_km * 1000)), "overpass"
        except Exception as ex:  # noqa: BLE001
            log.info("falling back to nominatim (%s)", ex)
            places, source = _nominatim(lat, lon, radius_km), "nominatim"
        places = [p for p in places if p["distance_km"] <= radius_km * 1.05]
        rank = {"dermatology": 0, "hospital": 1, "clinic": 2, "doctor": 2, "pharmacy": 3}
        places.sort(key=lambda p: (p["distance_km"] > 2 and rank[p["category"]] > 0, p["distance_km"]))
        return {"source": source, "places": places[:120]}

    try:
        data = _cached(key, fetch)
    except Exception as ex:  # noqa: BLE001
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"map service unavailable: {ex}") from ex
    counts: dict[str, int] = {}
    for p in data["places"]:
        counts[p["category"]] = counts.get(p["category"], 0) + 1
    return {"center": {"lat": lat, "lon": lon}, "radius_km": radius_km, "counts": counts, **data}


EMERGENCY = {  # country code -> (ambulance, general) numbers
    "in": ("108", "112"), "us": ("911", "911"), "ca": ("911", "911"), "gb": ("999", "111 (non-urgent)"),
    "au": ("000", "000"), "nz": ("111", "111"), "pk": ("1122", "115"), "bd": ("999", "999"), "lk": ("1990", "119"),
    "np": ("102", "100"), "ae": ("998", "999"), "sa": ("997", "911"), "sg": ("995", "995"), "my": ("999", "999"),
    "za": ("10177", "112"), "ng": ("112", "112"), "ke": ("999", "112"), "jp": ("119", "119"), "cn": ("120", "120"),
    "br": ("192", "190"), "mx": ("911", "911"), "ph": ("911", "911"), "id": ("118", "112"),
}


@router.get("/reverse")
def reverse(lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180),
            _: User = Depends(get_current_user)) -> dict:
    """Area name + local emergency numbers for a coordinate."""
    def fetch():
        r = httpx.get(f"{NOMINATIM}/reverse", headers=UA, timeout=10,
                      params={"lat": lat, "lon": lon, "format": "jsonv2", "zoom": 14, "addressdetails": 1})
        r.raise_for_status()
        return r.json()

    try:
        d = _cached(("rev", round(lat, 3), round(lon, 3)), fetch)
    except Exception:  # noqa: BLE001
        return {"area": None, "country_code": None, "emergency": {"ambulance": "112", "general": "112"}}
    a = d.get("address", {})
    cc = (a.get("country_code") or "").lower()
    area = ", ".join(x for x in (a.get("suburb") or a.get("neighbourhood") or a.get("village"),
                                 a.get("city") or a.get("town") or a.get("county"), a.get("country")) if x)
    amb, gen = EMERGENCY.get(cc, ("112", "112"))
    return {"area": area or d.get("display_name"), "country_code": cc or None,
            "emergency": {"ambulance": amb, "general": gen}}


@router.get("/geocode")
def geocode(q: str = Query(..., min_length=2, max_length=120), _: User = Depends(get_current_user)) -> list[dict]:
    def fetch():
        r = httpx.get(f"{NOMINATIM}/search", headers=UA, timeout=10,
                      params={"q": q, "format": "jsonv2", "limit": 5, "addressdetails": 0})
        r.raise_for_status()
        return [{"name": x["display_name"], "lat": float(x["lat"]), "lon": float(x["lon"])} for x in r.json()]

    try:
        return _cached(("geo", q.lower().strip()), fetch)
    except Exception as ex:  # noqa: BLE001
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"geocoding unavailable: {ex}") from ex


IP_SERVICES = [  # free, no key, HTTPS; the first that answers wins
    ("https://ipwho.is/", lambda d: (d.get("latitude"), d.get("longitude"), d.get("city"), d.get("country")) if d.get("success", True) else None),
    ("https://ipapi.co/json/", lambda d: (d.get("latitude"), d.get("longitude"), d.get("city"), d.get("country_name"))),
    ("https://get.geojs.io/v1/ip/geo.json", lambda d: (d.get("latitude"), d.get("longitude"), d.get("city"), d.get("country"))),
]


@router.get("/locate")
def locate(_: User = Depends(get_current_user)) -> dict:
    """Approximate location (city level) from this computer's internet address.

    Used when the device has no location service: the desktop app (Chromium needs a Google key for GPS/Wi-Fi
    location) or a browser where location is blocked. The request goes from the server, which in the desktop
    app is the user's own computer, so it is the user's own connection that is located.
    """
    def ask(url, parse):
        try:
            r = httpx.get(url, headers=UA, timeout=6)
            r.raise_for_status()
            got = parse(r.json())
        except Exception as ex:  # noqa: BLE001
            log.info("ip location via %s failed: %s", url, ex)
            return None
        if got and got[0] is not None and got[1] is not None:
            return {"lat": float(got[0]), "lon": float(got[1]), "city": got[2], "country": got[3],
                    "accuracy_km": 10, "source": url.split("/")[2]}
        return None

    def fetch():   # all services at once, the first answer wins
        return _race([lambda u=u, p=p: ask(u, p) for u, p in IP_SERVICES])

    try:
        return fetch()
    except Exception as ex:  # noqa: BLE001
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Could not find your approximate location. Search for your "
                            "city instead.") from ex


# ------------------------------------------------------------------ live location shared by my phone
# A computer has no GPS, so the desktop can borrow the live location of the same user's phone. Kept in memory only
# (never written to disk) and forgotten after 30 minutes.
import threading as _threading  # noqa: E402
import time as _time  # noqa: E402

from pydantic import BaseModel as _BaseModel, Field as _Field  # noqa: E402

_LOC_TTL = 30 * 60
_loc_lock = _threading.Lock()
_locations: dict[str, dict] = {}


class LocationIn(_BaseModel):
    lat: float = _Field(..., ge=-90, le=90)
    lon: float = _Field(..., ge=-180, le=180)
    accuracy: float | None = _Field(None, ge=0, le=100000)


@router.post("/my-location")
@limiter.limit("120/minute")
def share_location(body: LocationIn, request: Request, user: User = Depends(get_current_user)) -> dict:
    """The phone sends its GPS position; the user's other screens (the desktop) receive it live."""
    from services import live_service
    loc = {"lat": round(body.lat, 6), "lon": round(body.lon, 6), "accuracy": body.accuracy, "at": _time.time()}
    with _loc_lock:
        _locations[str(user.id)] = loc
    live_service.publish({"type": "location.update", **{k: loc[k] for k in ("lat", "lon", "accuracy")}}, user_ids=[user.id])
    return {"shared": True}


@router.get("/my-location")
def my_location(user: User = Depends(get_current_user)) -> dict:
    with _loc_lock:
        loc = _locations.get(str(user.id))
        if loc and _time.time() - loc["at"] > _LOC_TTL:
            _locations.pop(str(user.id), None)
            loc = None
    if not loc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No location from your phone yet")
    return {**{k: loc[k] for k in ("lat", "lon", "accuracy")}, "age_s": int(_time.time() - loc["at"])}


@router.post("/my-location/request")
def request_location(user: User = Depends(get_current_user)) -> dict:
    """Ask the user's phone (signed in to the same account) to share its live location."""
    from services import live_service
    n = live_service.publish({"type": "location.request", "title": "Share your location with your computer?"}, user_ids=[user.id])
    return {"asked": True, "screens": n}


@router.delete("/my-location")
def stop_sharing(user: User = Depends(get_current_user)) -> dict:
    from services import live_service
    with _loc_lock:
        _locations.pop(str(user.id), None)
    live_service.publish({"type": "location.stopped"}, user_ids=[user.id])
    return {"stopped": True}


# ------------------------------------------------------------------ UV index and sun advice
UV_BANDS = [(3, "low", "Low: no special protection needed for most people."),
            (6, "moderate", "Moderate: wear sunscreen (SPF 30+) and a hat if you are outside for long."),
            (8, "high", "High: SPF 30+ sunscreen, hat and sunglasses; seek shade around midday."),
            (11, "very high", "Very high: avoid the sun between 11:00 and 15:00; cover up and use SPF 50."),
            (99, "extreme", "Extreme: stay out of the sun at midday; unprotected skin burns in minutes.")]


@router.get("/uv")
def uv(lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180),
       _: User = Depends(get_current_user)) -> dict:
    """Today's UV index for the location (Open-Meteo, free, no key) with sun-protection advice. Cached for an hour."""
    key = ("uv", round(lat, 1), round(lon, 1), int(time.time() // 3600))

    def fetch():
        r = httpx.get("https://api.open-meteo.com/v1/forecast", timeout=10, headers=UA, params={
            "latitude": round(lat, 2), "longitude": round(lon, 2), "current": "uv_index", "daily": "uv_index_max",
            "timezone": "auto", "forecast_days": 1})
        r.raise_for_status()
        return r.json()
    try:
        d = _cached(key, fetch)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "UV index is not available right now") from e
    now_uv = (d.get("current") or {}).get("uv_index")
    peak = ((d.get("daily") or {}).get("uv_index_max") or [None])[0]
    ref = peak if peak is not None else now_uv
    if ref is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "UV index is not available right now")
    level, advice = next((lv, a) for top, lv, a in UV_BANDS if ref < top)
    return {"now": now_uv, "today_max": peak, "level": level, "advice": advice, "source": "Open-Meteo"}


# ------------------------------------------------------------------ live weather with skin-care advice
WMO = {0: ("Clear sky", "sun"), 1: ("Mainly clear", "sun"), 2: ("Partly cloudy", "cloud-sun"), 3: ("Overcast", "cloud"),
       45: ("Fog", "fog"), 48: ("Freezing fog", "fog"), 51: ("Light drizzle", "drizzle"), 53: ("Drizzle", "drizzle"),
       55: ("Heavy drizzle", "drizzle"), 56: ("Freezing drizzle", "drizzle"), 57: ("Freezing drizzle", "drizzle"),
       61: ("Light rain", "rain"), 63: ("Rain", "rain"), 65: ("Heavy rain", "rain"), 66: ("Freezing rain", "rain"),
       67: ("Freezing rain", "rain"), 71: ("Light snow", "snow"), 73: ("Snow", "snow"), 75: ("Heavy snow", "snow"),
       77: ("Snow grains", "snow"), 80: ("Rain showers", "rain"), 81: ("Rain showers", "rain"), 82: ("Violent rain showers", "rain"),
       85: ("Snow showers", "snow"), 86: ("Heavy snow showers", "snow"), 95: ("Thunderstorm", "storm"),
       96: ("Thunderstorm with hail", "storm"), 99: ("Thunderstorm with hail", "storm")}
AQI_BANDS = [(50, "good"), (100, "moderate"), (150, "unhealthy for sensitive groups"), (200, "unhealthy"),
             (300, "very unhealthy"), (9999, "hazardous")]


def skin_tips(temp, feels, humidity, uv, aqi, wind) -> list[str]:
    """Plain skin-care advice for the current weather (most important first)."""
    tips = []
    if uv is not None and uv >= 3:
        tips.append(next(a for top, _, a in UV_BANDS if uv < top))
    if feels is not None and feels >= 32:
        tips.append("Hot: sweat and friction can cause heat rash and fungal infections. Wear loose cotton, keep skin folds dry.")
    if temp is not None and temp <= 5:
        tips.append("Cold: skin dries and cracks. Use a thick moisturiser and lip balm; cover hands and face outside.")
    if humidity is not None and humidity < 30:
        tips.append("Dry air: moisturise straight after washing and drink water; eczema can flare in dry weather.")
    elif humidity is not None and humidity > 80 and (temp or 0) > 24:
        tips.append("Humid: oily skin and acne can worsen. Use light, oil-free products and wash sweat off after exercise.")
    if wind is not None and wind >= 30:
        tips.append("Windy: wind strips moisture from skin. Protect face and lips.")
    if aqi is not None and aqi > 100:
        tips.append("Polluted air: cleanse your face in the evening; pollution can worsen pigmentation and eczema.")
    if not tips:
        tips.append("Gentle weather for skin. Keep your usual routine and check your moles once a month.")
    return tips


MET_CODES = [("thunder", 95), ("sleet", 66), ("snowshowers", 85), ("heavysnow", 75), ("lightsnow", 71), ("snow", 73),
             ("rainshowers", 80), ("heavyrain", 65), ("lightrain", 61), ("rain", 63), ("fog", 45), ("partlycloudy", 2),
             ("cloudy", 3), ("fair", 1), ("clearsky", 0)]


def _met_code(symbol: str | None) -> int:
    s = (symbol or "").replace("_day", "").replace("_night", "").replace("_polartwilight", "")
    return next((c for k, c in MET_CODES if k in s), 3)


def _met_no(lat: float, lon: float, tz: str) -> dict:
    """Backup source: MET Norway Locationforecast (free, no key, worldwide), converted to the Open-Meteo shape."""
    from collections import OrderedDict
    from datetime import datetime
    from zoneinfo import ZoneInfo
    try:
        zone = ZoneInfo(tz)
    except Exception:  # noqa: BLE001
        zone, tz = ZoneInfo("UTC"), "UTC"
    r = httpx.get("https://api.met.no/weatherapi/locationforecast/2.0/complete", timeout=10, headers=UA,
                  params={"lat": round(lat, 3), "lon": round(lon, 3)})
    r.raise_for_status()
    ts = r.json()["properties"]["timeseries"]

    def local(t):
        return datetime.fromisoformat(t.replace("Z", "+00:00")).astimezone(zone).strftime("%Y-%m-%dT%H:%M")
    first = ts[0]["data"]
    det = first["instant"]["details"]
    sym = ((first.get("next_1_hours") or first.get("next_6_hours") or {}).get("summary") or {}).get("symbol_code")
    hourly = {"time": [], "temperature_2m": [], "weather_code": [], "precipitation_probability": [], "uv_index": []}
    days: OrderedDict = OrderedDict()
    for e in ts[:72]:
        d, t = e["data"]["instant"]["details"], local(e["time"])
        s1 = ((e["data"].get("next_1_hours") or e["data"].get("next_6_hours") or {}).get("summary") or {}).get("symbol_code")
        hourly["time"].append(t); hourly["temperature_2m"].append(d.get("air_temperature"))
        hourly["weather_code"].append(_met_code(s1)); hourly["precipitation_probability"].append(None)
        hourly["uv_index"].append(d.get("ultraviolet_index_clear_sky"))
        day = days.setdefault(t[:10], {"t": [], "uv": [], "codes": {}})
        day["t"].append(d.get("air_temperature")); day["uv"].append(d.get("ultraviolet_index_clear_sky") or 0)
        day["codes"][t[11:13]] = _met_code(s1)
    daily = {"time": [], "weather_code": [], "temperature_2m_max": [], "temperature_2m_min": [], "uv_index_max": [],
             "sunrise": [], "sunset": [], "precipitation_probability_max": []}
    for date, v in list(days.items())[:3]:
        temps = [x for x in v["t"] if x is not None]
        daily["time"].append(date); daily["temperature_2m_max"].append(max(temps)); daily["temperature_2m_min"].append(min(temps))
        daily["uv_index_max"].append(max(v["uv"])); daily["sunrise"].append(None); daily["sunset"].append(None)
        daily["precipitation_probability_max"].append(None)
        daily["weather_code"].append(v["codes"].get("12", next(iter(v["codes"].values()))))
    return {"timezone": tz, "source": "MET Norway",
            "current": {"time": local(ts[0]["time"]), "temperature_2m": det.get("air_temperature"),
                        "apparent_temperature": det.get("apparent_air_temperature", det.get("air_temperature")),
                        "relative_humidity_2m": det.get("relative_humidity"), "weather_code": _met_code(sym),
                        "wind_speed_10m": round((det.get("wind_speed") or 0) * 3.6, 1), "wind_direction_10m": det.get("wind_from_direction"),
                        "is_day": 0 if "night" in (sym or "") else 1,
                        "precipitation": ((first.get("next_1_hours") or {}).get("details") or {}).get("precipitation_amount"),
                        "uv_index": det.get("ultraviolet_index_clear_sky"), "cloud_cover": det.get("cloud_area_fraction"),
                        "pressure_msl": det.get("air_pressure_at_sea_level")},
            "hourly": hourly, "daily": daily}


@router.get("/weather")
def weather(lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180),
            tz: str = Query("UTC", max_length=64), _: User = Depends(get_current_user)) -> dict:
    """Live weather, next hours, 3-day outlook, UV and air quality for the location (Open-Meteo, free, no key),
    with skin-care advice. Cached for 10 minutes per ~1 km."""
    key = ("wx", round(lat, 2), round(lon, 2), int(time.time() // 600))

    def forecast():
        r = httpx.get("https://api.open-meteo.com/v1/forecast", timeout=10, headers=UA, params={
            "latitude": round(lat, 3), "longitude": round(lon, 3), "timezone": "auto", "forecast_days": 3,
            "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,"
                       "wind_direction_10m,is_day,precipitation,uv_index,cloud_cover,pressure_msl",
            "hourly": "temperature_2m,weather_code,precipitation_probability,uv_index",
            "daily": "weather_code,temperature_2m_max,temperature_2m_min,uv_index_max,sunrise,sunset,precipitation_probability_max"})
        r.raise_for_status()
        return r.json()

    def air():
        try:
            r = httpx.get("https://air-quality-api.open-meteo.com/v1/air-quality", timeout=8, headers=UA, params={
                "latitude": round(lat, 3), "longitude": round(lon, 3), "current": "us_aqi,pm2_5,pm10", "timezone": "auto"})
            r.raise_for_status()
            return r.json().get("current") or {}
        except Exception as ex:  # noqa: BLE001 - air quality is optional
            log.info("air quality unavailable: %s", ex)
            return {}

    def fetch():
        f_air = _pool.submit(air)
        try:
            f = forecast()
        except Exception as ex:  # noqa: BLE001 - e.g. Open-Meteo's daily limit: use the backup source
            log.info("open-meteo unavailable (%s), using MET Norway", ex)
            f = _met_no(lat, lon, tz)
        return {"f": f, "a": f_air.result()}
    try:
        d = _cached(key, fetch)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Weather is not available right now") from e
    f, a = d["f"], d["a"]
    c = f.get("current") or {}
    code = c.get("weather_code")
    text, icon = WMO.get(code, ("—", "cloud"))
    h = f.get("hourly") or {}
    times = h.get("time") or []
    now_s = c.get("time") or ""
    start = next((i for i, t in enumerate(times) if t >= now_s[:13]), 0)
    hours = [{"time": times[i], "temp": h["temperature_2m"][i], "icon": WMO.get(h["weather_code"][i], ("", "cloud"))[1],
              "rain": (h.get("precipitation_probability") or [None] * len(times))[i], "uv": (h.get("uv_index") or [None] * len(times))[i]}
             for i in range(start, min(len(times), start + 12))]
    dd = f.get("daily") or {}
    days = [{"date": dd["time"][i], "max": dd["temperature_2m_max"][i], "min": dd["temperature_2m_min"][i],
             "text": WMO.get(dd["weather_code"][i], ("—", "cloud"))[0], "icon": WMO.get(dd["weather_code"][i], ("", "cloud"))[1],
             "uv_max": dd["uv_index_max"][i], "rain": (dd.get("precipitation_probability_max") or [None] * 3)[i],
             "sunrise": dd["sunrise"][i], "sunset": dd["sunset"][i]} for i in range(len(dd.get("time") or []))]
    aqi = a.get("us_aqi")
    uv_peak = days[0]["uv_max"] if days else None
    uv_ref = uv_peak if uv_peak is not None else c.get("uv_index")
    uv_level = next((lv for top, lv, _ in UV_BANDS if uv_ref < top), None) if uv_ref is not None else None
    return {
        "now": {"time": now_s, "temp": c.get("temperature_2m"), "feels": c.get("apparent_temperature"),
                "humidity": c.get("relative_humidity_2m"), "wind": c.get("wind_speed_10m"), "wind_dir": c.get("wind_direction_10m"),
                "precip": c.get("precipitation"), "cloud": c.get("cloud_cover"), "pressure": c.get("pressure_msl"),
                "uv": c.get("uv_index"), "is_day": bool(c.get("is_day", 1)), "code": code, "text": text, "icon": icon},
        "uv": {"now": c.get("uv_index"), "today_max": uv_peak, "level": uv_level},
        "air": {"aqi": aqi, "level": next((lv for top, lv in AQI_BANDS if aqi < top), None) if aqi is not None else None,
                "pm2_5": a.get("pm2_5"), "pm10": a.get("pm10")},
        "hours": hours, "days": days, "timezone": f.get("timezone"),
        "tips": skin_tips(c.get("temperature_2m"), c.get("apparent_temperature"), c.get("relative_humidity_2m"),
                          uv_ref, aqi, c.get("wind_speed_10m")),
        "source": f.get("source", "Open-Meteo"), "updated": int(time.time()),
    }


# ------------------------------------------------------------------ clinic poster (A4 PDF with the QR code)
class PosterIn(_BaseModel):
    clinic: str = _Field("Our clinic", min_length=1, max_length=80)
    url: str = _Field(..., min_length=8, max_length=300)
    headline: str = _Field("Worried about a mole or a spot on your skin?", min_length=3, max_length=120)
    sub: str = _Field("Check it with your phone in seconds, track how it changes, and book a check-up with our doctors.",
                     max_length=220)
    color: str = _Field("green", max_length=12)
    target: Literal["choose", "apk", "web"] = "choose"   # what the QR opens: the choice page, the APK, the web app


@router.post("/poster.pdf")
def poster_pdf(body: PosterIn, _: User = Depends(get_current_user)):
    """The clinic poster as an A4 PDF, saved directly (no print dialog)."""
    from fastapi.responses import Response

    from sanitize import clean_text
    from services.poster_pdf import build_poster_pdf
    url = body.url.strip().rstrip("/")
    if not re.match(r"^https?://[^\s/$.?#][^\s]*$", url):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The QR link must start with http:// or https://")
    url = url.removesuffix("/get-app") + "/get-app" + {"apk": "?app=apk", "web": "?app=web"}.get(body.target, "")
    pdf = build_poster_pdf(clean_text(body.clinic, 80) or "Our clinic", url, clean_text(body.headline, 120),
                           clean_text(body.sub, 220) or "", body.color)
    return Response(pdf, media_type="application/pdf",
                    headers={"Content-Disposition": 'attachment; filename="SkinFair-clinic-poster.pdf"', "Cache-Control": "no-store"})
