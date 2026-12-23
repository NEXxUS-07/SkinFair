"""10.0 product ingredient checker: read a cream's ingredient label (photo or typed text), match each ingredient
against a curated list, and say whether it suits the person's skin and condition, with allergen warnings.

- Reading the label: RapidOCR (ONNX, runs on this computer, models are inside the package).
- Matching: exact name or alias first, then close spelling (OCR mistakes such as "Glycer1n").
- Anything not on the list is reported as "not in our list", never as safe.
"""
from __future__ import annotations

import difflib
import json
import logging
import re
import threading
from functools import lru_cache
from pathlib import Path

from PIL import Image

log = logging.getLogger("skinfair.ingredients")
_ocr = None
_lock = threading.Lock()

SKIN_TYPES = ("normal", "dry", "oily", "combination", "sensitive")
CONDITIONS = ("acne", "rosacea", "eczema", "pigmentation", "pregnancy")


@lru_cache(maxsize=1)
def _kb():
    data = json.loads((Path(__file__).parent / "ingredients.json").read_text())
    idx = {}
    for it in data["ingredients"]:
        for n in [it["name"], *it["aliases"]]:
            idx[_norm(n)] = it
    return data, idx


def _norm(s: str) -> str:
    s = s.lower().replace("(", " ").replace(")", " ")
    s = re.sub(r"[^a-z0-9\-\s,./]", " ", s)
    return re.sub(r"\s+", " ", s).strip(" .")


def ocr_available() -> bool:
    try:
        import rapidocr_onnxruntime  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def read_label(img: Image.Image) -> str:
    """Text of an ingredient label photo, lines joined in reading order."""
    import numpy as np
    from rapidocr_onnxruntime import RapidOCR

    global _ocr
    im = img.convert("RGB")
    k = 1600 / max(im.size)
    if k < 1:
        im = im.resize((int(im.width * k), int(im.height * k)))
    with _lock:
        _ocr = _ocr or RapidOCR()
        res, _ = _ocr(np.asarray(im))
    if not res:
        return ""
    # sort into lines: by the box's vertical centre, then left to right
    items = sorted(((sum(p[1] for p in b) / 4, b[0][0], t) for b, t, _c in res), key=lambda x: (round(x[0] / 18), x[1]))
    return " ".join(t for _y, _x, t in items)


def split_ingredients(text: str) -> list[str]:
    t = text.replace("\n", " ")
    m = re.search(r"(ingredients?|ingr[eé]dients?|composition|inci)\s*[:\-]", t, re.I)
    if m:
        t = t[m.end():]
    t = re.split(r"\b(directions|how to use|warning|caution|made in|mfg|batch|exp\.?|net wt)\b", t, flags=re.I)[0]
    parts = re.split(r"[,;•·|]|\s\*\s|\.\s(?=[A-Z])", t)
    out = []
    for p in parts:
        p = re.sub(r"\s+", " ", p).strip(" .*:-")
        p = re.sub(r"^(and|&)\s+", "", p, flags=re.I)
        if 2 <= len(p) <= 80 and re.search(r"[A-Za-z]{2}", p):
            out.append(p)
    return out[:120]


def match(name: str) -> tuple[dict | None, float]:
    _, idx = _kb()
    n = _norm(name)
    if n in idx:
        return idx[n], 1.0
    # "ci 77891 (titanium dioxide)" or "parfum/fragrance": try the pieces
    for piece in re.split(r"[/]| - ", n):
        if piece.strip() in idx:
            return idx[piece.strip()], 0.98
    best = difflib.get_close_matches(n, idx.keys(), n=1, cutoff=0.86)
    if best:
        return idx[best[0]], round(difflib.SequenceMatcher(None, n, best[0]).ratio(), 2)
    return None, 0.0


def check(text: str, skin_type: str = "normal", conditions: list[str] | None = None, allergies: list[str] | None = None) -> dict:
    conditions = [c for c in (conditions or []) if c in CONDITIONS]
    allergies = [a.strip() for a in (allergies or []) if a and a.strip()]
    allergy_items = {(_norm(a), (match(a)[0] or {}).get("name")) for a in allergies}
    names = split_ingredients(text)
    rows, warn, good = [], [], []
    seen = set()
    for pos, raw in enumerate(names):
        it, score = match(raw)
        key = it["name"] if it else _norm(raw)
        if key in seen:
            continue
        seen.add(key)
        flags = set(it["flags"]) if it else set()
        notes = []
        level = "ok" if it else "unknown"

        def bad(msg, lv="caution"):
            nonlocal level
            notes.append(msg)
            if level != "avoid":
                level = lv
        # your own allergies first
        for an, aname in allergy_items:
            if (it and aname == it["name"]) or (an and an in _norm(raw)) or (it and "F" in flags and an in ("fragrance", "parfum", "perfume")):
                bad("On your allergy list", "avoid")
        if "P" in flags and "pregnancy" in conditions:
            bad("Avoid in pregnancy", "avoid")
        if "Pc" in flags and "pregnancy" in conditions:
            bad("Ask your doctor in pregnancy")
        if "A" in flags:
            bad("EU-listed fragrance allergen")
        if "S" in flags:
            bad("Known contact allergen", "avoid" if skin_type == "sensitive" or "eczema" in conditions else "caution")
        if "F" in flags and (skin_type == "sensitive" or {"rosacea", "eczema"} & set(conditions)):
            bad("Fragrance: often irritates sensitive skin, rosacea and eczema")
        if "D" in flags and (skin_type in ("dry", "sensitive") or {"rosacea", "eczema"} & set(conditions)):
            bad("Drying alcohol" + (" high on the list" if pos < 5 else ""), "avoid" if pos < 5 and skin_type in ("dry", "sensitive") else "caution")
        if "Rz" in flags and "rosacea" in conditions:
            bad("Can sting or flare rosacea")
        if "Ez" in flags and "eczema" in conditions:
            bad("Can irritate eczema")
        if "I" in flags and skin_type == "sensitive" and not notes:
            bad("Can irritate sensitive skin")
        c = it.get("comedogenic") if it else None
        if c is not None and c >= 4 and ("acne" in conditions or skin_type in ("oily", "combination")):
            bad(f"Can clog pores (rating {c}/5)")
        if it and level == "ok":
            helps = []
            if "Ac" in flags and "acne" in conditions:
                helps.append("helps acne")
            if "Pg" in flags and "pigmentation" in conditions:
                helps.append("helps dark marks")
            if "Rd" in flags and ({"rosacea", "eczema"} & set(conditions) or skin_type == "sensitive"):
                helps.append("calms redness")
            if ("Hy" in flags or "B" in flags) and (skin_type == "dry" or "eczema" in conditions):
                helps.append("good for dry skin")
            if "Sun" in flags:
                helps.append("sun protection")
            if helps:
                level = "good"
                notes.extend(helps)
                good.append(it["name"])
        row = {"position": pos + 1, "text": raw, "name": it["name"] if it else None, "what": it["what"] if it else None,
               "match": score, "level": level, "notes": notes}
        rows.append(row)
        if level in ("avoid", "caution"):
            warn.append(row)
    known = [r for r in rows if r["name"]]
    avoid = [r for r in rows if r["level"] == "avoid"]
    caution = [r for r in rows if r["level"] == "caution"]
    if not rows:
        verdict, title = "unknown", "No ingredients found"
    elif avoid:
        verdict, title = "avoid", "Not a good match for you"
    elif len(caution) >= 3:
        verdict, title = "caution", "Use with care"
    elif caution:
        verdict, title = "caution", "Mostly fine, with a few cautions"
    else:
        verdict, title = "good", "Looks suitable for you"
    return {
        "verdict": verdict, "title": title, "skin_type": skin_type, "conditions": conditions,
        "count": len(rows), "recognised": len(known), "unknown": len(rows) - len(known),
        "allergens": [r["name"] or r["text"] for r in rows if any("allergen" in n.lower() or "allergy" in n.lower() for n in r["notes"])],
        "helpful": good, "ingredients": rows,
        "note": "Based on a curated list of common skin ingredients. Ingredients we do not know are shown as unknown, "
                "not as safe. Patch-test new products on the inner arm for 2 days; ask a doctor if you react.",
    }
