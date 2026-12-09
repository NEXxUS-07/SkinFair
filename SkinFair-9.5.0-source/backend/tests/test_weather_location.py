"""Live weather (with skin advice), parallel IP location and reuse of nearby searches."""
import time

from routers import care


class R:
    def __init__(self, data):
        self._d = data

    def raise_for_status(self):
        pass

    def json(self):
        return self._d


FORECAST = {
    "timezone": "Asia/Kolkata",
    "current": {"time": "2026-11-26T14:00", "temperature_2m": 34.0, "apparent_temperature": 38.5, "relative_humidity_2m": 25,
                "weather_code": 1, "wind_speed_10m": 12, "wind_direction_10m": 200, "is_day": 1, "precipitation": 0,
                "uv_index": 7.2, "cloud_cover": 10, "pressure_msl": 1009},
    "hourly": {"time": [f"2026-11-26T{h:02d}:00" for h in range(24)], "temperature_2m": [30.0] * 24,
               "weather_code": [0] * 24, "precipitation_probability": [5] * 24, "uv_index": [3.0] * 24},
    "daily": {"time": ["2026-11-26", "2026-11-27", "2026-11-28"], "weather_code": [1, 61, 3],
              "temperature_2m_max": [35, 31, 30], "temperature_2m_min": [22, 21, 20], "uv_index_max": [9.1, 6, 5],
              "sunrise": ["2026-11-26T06:50"] * 3, "sunset": ["2026-11-26T18:00"] * 3, "precipitation_probability_max": [5, 80, 20]},
}


def test_weather_with_skin_tips(client, auth, monkeypatch):
    care._cache.clear()
    monkeypatch.setattr(care.httpx, "get", lambda url, **kw: R({"current": {"us_aqi": 160, "pm2_5": 70}} if "air-quality" in url else FORECAST))
    r = client.get("/api/care/weather?lat=19.07&lon=72.87", headers=auth)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["now"]["temp"] == 34.0 and d["now"]["text"] == "Mainly clear"
    assert d["uv"]["level"] == "very high" and d["air"]["level"] == "unhealthy"
    assert len(d["hours"]) == 10 and d["hours"][0]["time"] == "2026-11-26T14:00"
    assert len(d["days"]) == 3 and d["days"][1]["icon"] == "rain"
    tips = " ".join(d["tips"])
    assert "sun" in tips.lower() and "Hot" in tips and "Dry air" in tips and "Polluted" in tips


def test_weather_without_air_quality(client, auth, monkeypatch):
    care._cache.clear()

    def get(url, **kw):
        if "air-quality" in url:
            raise care.httpx.ConnectError("down")
        return R(FORECAST)
    monkeypatch.setattr(care.httpx, "get", get)
    d = client.get("/api/care/weather?lat=10&lon=10", headers=auth).json()
    assert d["air"]["aqi"] is None and d["now"]["temp"] == 34.0


def test_locate_uses_fastest_service(client, auth, monkeypatch):
    def get(url, **kw):
        if "ipwho" in url:
            time.sleep(1.5)   # slow first service: the others must not wait for it
        return R({"success": True, "latitude": 12.97, "longitude": 77.59, "city": "Bengaluru", "country": "India",
                  "country_name": "India"})
    monkeypatch.setattr(care.httpx, "get", get)
    t = time.time()
    r = client.get("/api/care/locate", headers=auth)
    assert r.status_code == 200 and r.json()["lat"] == 12.97
    assert time.time() - t < 1.2


def test_nearby_reuses_bigger_search(client, auth, monkeypatch):
    care._cache.clear()
    calls = []

    def post(url, **kw):
        calls.append(url)
        return R({"elements": [
            {"type": "node", "id": 1, "lat": 19.071, "lon": 72.871, "tags": {"name": "Skin Clinic", "amenity": "clinic"}},
            {"type": "node", "id": 2, "lat": 19.12, "lon": 72.87, "tags": {"name": "Far Hospital", "amenity": "hospital"}}]})
    monkeypatch.setattr(care.httpx, "post", post)
    r1 = client.get("/api/care/nearby?lat=19.07&lon=72.87&radius_km=10", headers=auth)
    assert r1.status_code == 200 and len(r1.json()["places"]) == 2
    n = len(calls)
    r2 = client.get("/api/care/nearby?lat=19.072&lon=72.871&radius_km=2", headers=auth)
    assert r2.status_code == 200 and len(calls) == n          # answered from the bigger search, no new request
    assert [p["name"] for p in r2.json()["places"]] == ["Skin Clinic"]


def test_weather_falls_back_to_met_norway(client, auth, monkeypatch):
    care._cache.clear()
    met = {"properties": {"timeseries": [
        {"time": f"2026-11-26T{h:02d}:00:00Z", "data": {
            "instant": {"details": {"air_temperature": 20.0 + h, "relative_humidity": 50, "wind_speed": 5,
                                    "wind_from_direction": 90, "ultraviolet_index_clear_sky": 4.0, "air_pressure_at_sea_level": 1010}},
            "next_1_hours": {"summary": {"symbol_code": "lightrain"}, "details": {"precipitation_amount": 0.4}}}} for h in range(10)]}}

    def get(url, **kw):
        if "open-meteo.com/v1/forecast" in url:
            raise care.httpx.HTTPStatusError("429", request=None, response=None)
        if "met.no" in url:
            return R(met)
        raise care.httpx.ConnectError("down")
    monkeypatch.setattr(care.httpx, "get", get)
    d = client.get("/api/care/weather?lat=19.07&lon=72.87&tz=Asia/Kolkata", headers=auth).json()
    assert d["source"] == "MET Norway"
    assert d["now"]["temp"] == 20.0 and d["now"]["text"] == "Light rain" and d["now"]["wind"] == 18.0
    assert d["now"]["time"] == "2026-11-26T05:30"          # shown in the local time zone
    assert d["days"][0]["max"] == 29.0 and d["uv"]["today_max"] == 4.0
