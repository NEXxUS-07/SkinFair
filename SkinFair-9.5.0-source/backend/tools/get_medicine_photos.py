"""Download openly licensed photos of medicine forms (tablets, capsules, cream tube, lotion bottle, injection,
sunscreen) from Wikimedia Commons into frontend/public/medicine/, with a credits file. Run once; polite (slow)."""
import json
import re
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "frontend" / "public" / "medicine"
UA = {"User-Agent": "SkinFairAI/9.7 (skin-health app; medicine-form pictures, one-time download) python-httpx"}
API = "https://commons.wikimedia.org/w/api.php"
OPEN = re.compile(r"^(cc0|public domain|pd|cc by(-sa)? [1-4]\.0)", re.I)
FORMS = {   # form: searches, words the file title must contain
    "tablet": (["white tablets blister pack", "pills tablets"], ["tablet", "pill", "blister"]),
    "capsule": (["capsules medicine", "drug capsules"], ["capsule"]),
    "tube": (["ointment tube", "cream tube medicine"], ["tube", "ointment", "cream"]),
    "bottle": (["lotion bottle", "medicine bottle liquid"], ["bottle", "lotion", "solution"]),
    "injection": (["syringe injection", "insulin pen syringe"], ["syringe", "injection"]),
    "sun": (["sunscreen bottle", "sunscreen lotion"], ["sunscreen", "sun cream", "sunblock"]),
}


def get(url, **kw):
    for wait in (0, 20, 60):
        time.sleep(wait or 2)
        r = httpx.get(url, headers=UA, timeout=20, **kw)
        if r.status_code != 429:
            r.raise_for_status()
            return r
        print("  rate limited, waiting", flush=True)
    r.raise_for_status()


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    credits = json.loads((OUT / "credits.json").read_text()) if (OUT / "credits.json").exists() else {}
    for form, (queries, words) in FORMS.items():
        if form in credits and (OUT / f"{form}.jpg").exists():
            continue
        done = False
        for q in queries:
            d = get(API, params={"action": "query", "format": "json", "generator": "search", "gsrnamespace": 6,
                                 "gsrlimit": 15, "gsrsearch": f"{q} filetype:bitmap", "prop": "imageinfo",
                                 "iiprop": "url|extmetadata|mime|size", "iiurlwidth": 330}).json()
            pages = sorted(((d.get("query") or {}).get("pages") or {}).values(), key=lambda p: p.get("index", 0))
            for p in pages:
                info = (p.get("imageinfo") or [{}])[0]
                m = info.get("extmetadata") or {}
                lic = re.sub(r"<[^>]+>", "", (m.get("LicenseShortName") or {}).get("value", "")).strip()
                title = p.get("title", "")
                if info.get("mime") != "image/jpeg" or not OPEN.match(lic) or not any(w in title.lower() for w in words):
                    continue
                if (info.get("width") or 0) < 500:
                    continue
                img = get(info["thumburl"])
                (OUT / f"{form}.jpg").write_bytes(img.content)
                credits[form] = {"title": title[5:], "license": lic, "page": info.get("descriptionurl"),
                                 "credit": re.sub(r"<[^>]+>", "", (m.get("Artist") or {}).get("value", "")).strip()[:120]}
                print(form, "<-", title, lic, flush=True)
                done = True
                break
            if done:
                break
        if not done:
            print(form, ": nothing suitable", flush=True)
        (OUT / "credits.json").write_text(json.dumps(credits, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
