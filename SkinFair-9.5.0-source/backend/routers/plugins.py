"""9.8 plugin system: add an image AI model without rebuilding the app.
9.9 marketplace: browse catalogues (the built-in one in models/catalog and any catalogue URLs the super admin adds),
install with a checksum check, keep every version of a model, use one version at a time (roll back by choosing an
older one), and compare versions on a labelled test set (the built-in one or an uploaded zip) to pick the better one.

A super admin uploads an ONNX model and a manifest; it is checked (loads in onnxruntime, takes one image, gives one
score per label) and stored under DATA_DIR/plugins/<id>/. Enabled plugins run on the photo of a result and show as
"Extra models" (advisory only). ONNX only: no code is ever uploaded or run, only the model graph.

manifest.json:
  {"name": "Acne grader", "version": "1.0", "description": "...", "labels": ["mild", "moderate", "severe"],
   "input_size": 224, "mean": [0.485, 0.456, 0.406], "std": [0.229, 0.224, 0.225],
   "output": "softmax" | "sigmoid" | "probabilities", "applies_to": ["dermoscopic", "clinical", "scalp", "wound"],
   "credit": "who made it, licence"}
"""
from __future__ import annotations

import json
import re
import shutil
import threading
import uuid
from pathlib import Path

import numpy as np
from PIL import Image
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from pydantic import BaseModel

from config import settings
from models.db_models import User
from services.audit_service import audit
from services.auth_service import get_current_user, require_super_admin

router = APIRouter(prefix="/plugins", tags=["plugins"])
MAX_MB = 400
KINDS = {"dermoscopic", "clinical", "scalp", "wound"}
_sessions: dict[str, object] = {}
_lock = threading.Lock()


def plugin_dir() -> Path:
    d = Path(settings.DATA_DIR) / "plugins"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _manifest(pid: str) -> dict | None:
    f = plugin_dir() / pid / "manifest.json"
    try:
        return json.loads(f.read_text())
    except (OSError, ValueError):
        return None


def _save_manifest(pid: str, m: dict) -> None:
    (plugin_dir() / pid / "manifest.json").write_text(json.dumps(m, indent=1))


def all_plugins() -> list[dict]:
    out = []
    for d in sorted(plugin_dir().iterdir()):
        m = _manifest(d.name) if d.is_dir() else None
        if m:
            out.append({"id": d.name, **m})
    return out


def validate_manifest(raw: str) -> dict:
    try:
        m = json.loads(raw)
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The manifest is not valid JSON") from e
    if not isinstance(m, dict):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The manifest must be a JSON object")
    name = str(m.get("name", "")).strip()
    labels = m.get("labels")
    if not name or len(name) > 80:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The manifest needs a name (up to 80 characters)")
    if not isinstance(labels, list) or not 1 <= len(labels) <= 200 or not all(isinstance(x, str) and x for x in labels):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The manifest needs labels: a list of 1-200 names")
    size = int(m.get("input_size", 224))
    if not 32 <= size <= 1024:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "input_size must be 32-1024")
    mean, std = m.get("mean", [0.485, 0.456, 0.406]), m.get("std", [0.229, 0.224, 0.225])
    if not (isinstance(mean, list) and isinstance(std, list) and len(mean) == 3 and len(std) == 3
            and all(isinstance(v, (int, float)) for v in mean + std) and all(v > 0 for v in std)):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "mean and std must be 3 numbers each")
    output = m.get("output", "softmax")
    if output not in ("softmax", "sigmoid", "probabilities"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "output must be softmax, sigmoid or probabilities")
    applies = m.get("applies_to") or ["dermoscopic", "clinical"]
    if not isinstance(applies, list) or not set(applies) <= KINDS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"applies_to must be a list from {sorted(KINDS)}")
    clean = lambda v, n: re.sub(r"[\x00-\x1f]", "", str(v or ""))[:n]  # noqa: E731
    return {"name": name, "version": clean(m.get("version"), 20), "description": clean(m.get("description"), 400),
            "credit": clean(m.get("credit"), 200), "labels": [x[:80] for x in labels], "input_size": size,
            "mean": [float(v) for v in mean], "std": [float(v) for v in std], "output": output,
            "applies_to": applies, "resize": "crop" if m.get("resize") == "crop" else "squash"}


def _session(pid: str):
    with _lock:
        if pid not in _sessions:
            import onnxruntime as ort
            o = ort.SessionOptions()
            o.intra_op_num_threads = max(1, settings.TORCH_THREADS // 2)
            _sessions[pid] = ort.InferenceSession(str(plugin_dir() / pid / "model.onnx"), o,
                                                  providers=["CPUExecutionProvider"])
        return _sessions[pid]


def _drop(pid: str) -> None:
    with _lock:
        _sessions.pop(pid, None)


def run(pid: str, m: dict, img) -> list[dict]:
    """One image -> [{label, probability}] best first (top 5)."""
    s = _session(pid)
    size = m["input_size"]
    img = img.convert("RGB")
    if m.get("resize") == "crop":            # 9.10: centre square, as models trained on centre-cropped photos expect
        w, h = img.size
        k = min(w, h)
        img = img.crop(((w - k) // 2, (h - k) // 2, (w - k) // 2 + k, (h - k) // 2 + k))
    x = np.asarray(img.resize((size, size), Image.BILINEAR), dtype=np.float32) / 255.0
    x = ((x - np.array(m["mean"], np.float32)) / np.array(m["std"], np.float32)).transpose(2, 0, 1)[None]
    inp = s.get_inputs()[0]
    if inp.shape and len(inp.shape) == 4 and inp.shape[-1] == 3 and inp.shape[1] != 3:   # NHWC model
        x = x.transpose(0, 2, 3, 1)
    out = np.asarray(s.run(None, {inp.name: x.astype(np.float32)})[0], dtype=np.float64).reshape(-1)
    if out.size != len(m["labels"]):
        raise ValueError(f"the model gave {out.size} scores for {len(m['labels'])} labels")
    if m["output"] == "softmax":
        e = np.exp(out - out.max())
        p = e / e.sum()
    elif m["output"] == "sigmoid":
        p = 1 / (1 + np.exp(-out))
    else:
        p = np.clip(out, 0, 1)
    order = np.argsort(-p)[:5]
    return [{"label": m["labels"][i], "probability": round(float(p[i]), 4)} for i in order]


def _test_image():
    from PIL import Image
    rng = np.random.default_rng(0)
    return Image.fromarray(rng.integers(90, 200, (256, 256, 3), dtype=np.uint8))


@router.get("")
def list_plugins(me: User = Depends(get_current_user)) -> list[dict]:
    """Super admins see every plugin; everyone else the enabled ones (names and what they apply to)."""
    ps = all_plugins()
    if me.role == "super_admin":
        return ps
    return [{k: p[k] for k in ("id", "name", "version", "description", "credit", "applies_to")} for p in ps
            if p.get("enabled")]


def _install(write, m: dict, me: User, source: str, request: Request | None = None) -> dict:
    """Store a model (write(path) puts the ONNX file there and returns its size), test it on one image, save it
    disabled. Every install is a new version; nothing is replaced."""
    import datetime
    pid = uuid.uuid4().hex[:12]
    d = plugin_dir() / pid
    d.mkdir(parents=True)
    try:
        size = write(d / "model.onnx")
        try:
            m["test"] = run(pid, m, _test_image())   # loads, takes one image, gives one score per label
        except HTTPException:
            raise
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"The model does not work: {str(e)[:300]}") from e
        m.update(enabled=False, size_mb=round(size / 1048576, 1), uploaded_by=me.email, source=source,
                 installed_at=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                 sha256=_sha(d / "model.onnx"))
        _save_manifest(pid, m)
    except BaseException:
        _drop(pid)
        shutil.rmtree(d, ignore_errors=True)
        raise
    from database import SessionLocal
    with SessionLocal() as db:
        audit(db, request, "plugin.add", me, target_type="plugin",
              details={"id": pid, "name": m["name"], "version": m.get("version"), "source": source})
    return {"id": pid, **m}


def _sha(p: Path) -> str:
    import hashlib
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


@router.post("", status_code=status.HTTP_201_CREATED)
def upload(request: Request, model: UploadFile = File(...), manifest: str = Form(..., max_length=20000),
           me: User = Depends(require_super_admin)) -> dict:
    m = validate_manifest(manifest)

    def write(path: Path) -> int:
        size = 0
        with open(path, "wb") as f:
            while chunk := model.file.read(1 << 20):
                size += len(chunk)
                if size > MAX_MB * 1024 * 1024:
                    raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Max model size is {MAX_MB} MB")
                f.write(chunk)
        return size
    return _install(write, m, me, "upload", request)


# ------------------------------------------------------------------ 9.9 catalogues
def builtin_catalog_dir() -> Path:
    return Path(settings.MODELS_DIR) / "catalog"


def _sources_file() -> Path:
    return plugin_dir() / "catalogs.json"


def _added_sources() -> list[str]:
    try:
        return [u for u in json.loads(_sources_file().read_text()) if isinstance(u, str)]
    except (OSError, ValueError):
        return []


def catalog_sources() -> list[str]:
    """Web catalogues: the SkinFair online store (settings.MODEL_STORE_URL) first, then those a super admin added."""
    store = settings.MODEL_STORE_URL.strip()
    return ([store] if store.startswith("https://") else []) + [u for u in _added_sources() if u != store]


_cache: dict[str, tuple[float, list, str | None]] = {}


def _entry(e: dict, source: str) -> dict | None:
    """A catalogue entry checked like an uploaded manifest; None when it is not valid."""
    try:
        m = validate_manifest(json.dumps(e))
    except HTTPException:
        return None
    sha = str(e.get("sha256", ""))
    if not re.fullmatch(r"[0-9a-f]{64}", sha):
        return None
    key = re.sub(r"[^A-Za-z0-9_.-]", "", str(e.get("key") or ""))[:60]
    if not key:
        return None
    out = {**m, "key": key, "sha256": sha, "source": source, "size_mb": e.get("size_mb"),
           "released": str(e.get("released") or "")[:20], "metrics": e.get("metrics") if isinstance(e.get("metrics"), dict) else None,
           "label_names": e.get("label_names") if isinstance(e.get("label_names"), dict) else None}
    if source == "builtin":
        f = str(e.get("file", ""))
        if not re.fullmatch(r"[A-Za-z0-9_.-]+\.onnx", f) or not (builtin_catalog_dir() / f).is_file():
            return None
        out["file"] = f
    else:
        url = str(e.get("url", ""))
        if not url.startswith("https://"):
            return None
        out["url"] = url
    return out


def _load_catalog(source: str) -> tuple[list[dict], str | None]:
    if source == "builtin":
        try:
            raw = json.loads((builtin_catalog_dir() / "catalog.json").read_text())
        except (OSError, ValueError):
            return [], "The built-in catalogue is not installed."
    else:
        import time
        hit = _cache.get(source)
        if hit and time.monotonic() - hit[0] < 600:           # web catalogues are read at most every 10 minutes
            return [dict(x) for x in hit[1]], hit[2]
        import httpx
        try:
            r = httpx.get(source, timeout=8, follow_redirects=True)
            r.raise_for_status()
            raw = r.json()
        except Exception as e:  # noqa: BLE001
            msg = f"Could not read the catalogue: {str(e)[:150]}"
            _cache[source] = (time.monotonic(), [], msg)
            return [], msg
        items = raw.get("entries") if isinstance(raw, dict) else raw
        out = [x for x in (_entry(e, source) for e in items[:500] if isinstance(e, dict)) if x] if isinstance(items, list) else []
        err = None if isinstance(items, list) else "The catalogue has no list of entries."
        _cache[source] = (time.monotonic(), out, err)
        return [dict(x) for x in out], err
    items = raw.get("entries") if isinstance(raw, dict) else raw
    if not isinstance(items, list):
        return [], "The catalogue has no list of entries."
    return [x for x in (_entry(e, source) for e in items[:500] if isinstance(e, dict)) if x], None


def _vkey(v: str) -> tuple:
    return tuple(int(x) if x.isdigit() else 0 for x in re.split(r"[.\-]", v or "0"))


@router.get("/catalog")
def catalog(me: User = Depends(require_super_admin)) -> dict:
    """Every catalogue's models, with which versions are installed and whether a newer version is offered."""
    installed = all_plugins()
    sources, entries = [], []
    for src in ["builtin", *catalog_sources()]:
        items, err = _load_catalog(src)
        sources.append({"url": src, "builtin": src == "builtin", "store": src == settings.MODEL_STORE_URL.strip(),
                        "ok": err is None, "error": err, "count": len(items)})
        for e in items:
            mine = [p for p in installed if p["name"] == e["name"]]
            e["installed"] = any(p.get("sha256") == e["sha256"] for p in mine)
            newest = max((_vkey(p.get("version", "")) for p in mine), default=None)
            e["update"] = bool(mine) and not e["installed"] and newest is not None and _vkey(e["version"]) > newest
            entries.append({k: v for k, v in e.items() if k not in ("mean", "std")})
    return {"sources": sources, "entries": entries}


class SourceIn(BaseModel):
    url: str


@router.post("/catalog/sources")
def add_source(body: SourceIn, request: Request, me: User = Depends(require_super_admin)) -> dict:
    url = body.url.strip()
    if not re.fullmatch(r"https://[^\s]{4,400}", url):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Give an https:// address of a catalogue JSON file")
    srcs = _added_sources()
    if url not in srcs:
        srcs.append(url)
        _sources_file().write_text(json.dumps(srcs[-20:]))
    from database import SessionLocal
    with SessionLocal() as db:
        audit(db, request, "plugin.catalog_add", me, target_type="plugin", details={"url": url})
    return {"sources": catalog_sources()}


@router.delete("/catalog/sources")
def remove_source(url: str, me: User = Depends(require_super_admin)) -> dict:
    _sources_file().write_text(json.dumps([u for u in _added_sources() if u != url]))
    return {"sources": catalog_sources()}


class InstallIn(BaseModel):
    source: str
    key: str


@router.post("/catalog/install", status_code=status.HTTP_201_CREATED)
def install(body: InstallIn, request: Request, me: User = Depends(require_super_admin)) -> dict:
    if body.source != "builtin" and body.source not in catalog_sources():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown catalogue")
    items, err = _load_catalog(body.source)
    e = next((x for x in items if x["key"] == body.key), None)
    if not e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, err or "Model not found in the catalogue")
    if any(p.get("sha256") == e["sha256"] for p in all_plugins()):
        raise HTTPException(status.HTTP_409_CONFLICT, "This version is already installed")

    def write(path: Path) -> int:
        if body.source == "builtin":
            shutil.copy(builtin_catalog_dir() / e["file"], path)
        else:
            import httpx
            size = 0
            with httpx.stream("GET", e["url"], timeout=60, follow_redirects=True) as r, open(path, "wb") as f:
                r.raise_for_status()
                for chunk in r.iter_bytes(1 << 20):
                    size += len(chunk)
                    if size > MAX_MB * 1024 * 1024:
                        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Max model size is {MAX_MB} MB")
                    f.write(chunk)
        if _sha(path) != e["sha256"]:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The download does not match the catalogue's checksum")
        return path.stat().st_size
    m = {k: e[k] for k in ("name", "version", "description", "credit", "labels", "input_size", "mean", "std", "output", "applies_to", "resize")}
    m.update(catalog_key=e["key"], metrics=e.get("metrics"), released=e.get("released"), label_names=e.get("label_names"))
    return _install(write, m, me, "catalogue" if body.source == "builtin" else body.source, request)


# ------------------------------------------------------------------ 9.9 versions, roll back, compare
@router.get("/versions")
def versions(me: User = Depends(require_super_admin)) -> list[dict]:
    """Installed models grouped by name, newest version first, with the one in use."""
    groups: dict[str, list] = {}
    for p in all_plugins():
        groups.setdefault(p["name"], []).append(p)
    out = []
    for name, ps in groups.items():
        ps.sort(key=lambda p: (_vkey(p.get("version", "")), p.get("installed_at") or ""), reverse=True)
        active = next((p["id"] for p in ps if p.get("enabled")), None)
        out.append({"name": name, "active": active, "versions": [
            {k: p.get(k) for k in ("id", "version", "installed_at", "source", "enabled", "metrics", "size_mb",
                                   "uploaded_by", "released", "description", "compare")} for p in ps]})
    return sorted(out, key=lambda g: g["name"].lower())


@router.post("/{pid}/use")
def use_version(pid: str, request: Request, me: User = Depends(require_super_admin)) -> dict:
    """Use this version of a model and switch the other versions with the same name off (roll back = use an older one)."""
    m = _manifest(pid) if re.fullmatch(r"[0-9a-f]{12}", pid) else None
    if not m:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Plugin not found")
    before = None
    for p in all_plugins():
        if p["name"] == m["name"] and p["id"] != pid and p.get("enabled"):
            before = p.get("version")
            q = _manifest(p["id"])
            q["enabled"] = False
            _save_manifest(p["id"], q)
    m["enabled"] = True
    _save_manifest(pid, m)
    from database import SessionLocal
    with SessionLocal() as db:
        audit(db, request, "plugin.use_version", me, target_type="plugin",
              details={"id": pid, "name": m["name"], "version": m.get("version"), "previous": before})
    return {"id": pid, **m, "previous_version": before}


def _testset(zip_file: UploadFile | None) -> dict[str, list]:
    """{label: [PIL images]}: the built-in set (models/catalog/testset/<label>/) or a zip with one folder per label."""
    import io
    import zipfile
    from PIL import Image
    out: dict[str, list] = {}
    if zip_file is None:
        root = builtin_catalog_dir() / "testset"
        if not root.is_dir():
            raise HTTPException(status.HTTP_404_NOT_FOUND, "The built-in test photos are not installed")
        for d in sorted(root.iterdir()):
            if d.is_dir():
                out[d.name] = [Image.open(f).convert("RGB") for f in sorted(d.glob("*.jpg"))[:100]]
        return out
    data = zip_file.file.read(200 * 1024 * 1024 + 1)
    if len(data) > 200 * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Max test set size is 200 MB")
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Not a zip file") from e
    n = 0
    for info in z.infolist():
        parts = [x for x in info.filename.replace("\\", "/").split("/") if x and x not in (".", "..")]
        if info.is_dir() or len(parts) < 2 or not re.search(r"\.(jpe?g|png)$", parts[-1], re.I) or parts[-1].startswith("."):
            continue
        if info.file_size > 30 * 1024 * 1024 or n >= 1000:
            continue
        try:
            img = Image.open(io.BytesIO(z.read(info))).convert("RGB")
        except Exception:  # noqa: BLE001
            continue
        out.setdefault(parts[-2], []).append(img)
        n += 1
    if not out:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "No photos found: use one folder per label (label/photo.jpg)")
    return out


@router.post("/compare")
def compare(request: Request, ids: str = Form(..., pattern=r"^[0-9a-f]{12}(,[0-9a-f]{12}){0,7}$"),
            testset: UploadFile | None = File(None), me: User = Depends(require_super_admin)) -> dict:
    """Score each chosen model on the same labelled photos and say which is better (balanced accuracy first)."""
    import time
    from sklearn.metrics import balanced_accuracy_score
    sets = _testset(testset)
    results = []
    for pid in dict.fromkeys(ids.split(",")):
        m = _manifest(pid)
        if not m:
            raise HTTPException(status.HTTP_404_NOT_FOUND, f"Plugin {pid} not found")
        labels = {x.lower(): x for x in m["labels"]}
        y, pred, t0, skipped = [], [], time.time(), 0
        for lab, imgs in sets.items():
            if lab.lower() not in labels:
                skipped += len(imgs)
                continue
            for im in imgs:
                y.append(labels[lab.lower()])
                pred.append(run(pid, m, im)[0]["label"])
        if not y:
            results.append({"id": pid, "name": m["name"], "version": m.get("version"), "error":
                            "None of the test folders match this model's labels"})
            continue
        ya, pa = np.array(y), np.array(pred)
        per = {lab: round(float((pa[ya == lab] == lab).mean()), 3) for lab in sorted(set(y))}
        r = {"id": pid, "name": m["name"], "version": m.get("version"), "photos": len(y), "skipped": skipped,
             "accuracy": round(float((ya == pa).mean()), 4), "balanced_accuracy": round(float(balanced_accuracy_score(ya, pa)), 4),
             "recall": per, "ms_per_photo": round((time.time() - t0) * 1000 / len(y), 1)}
        results.append(r)
        m["compare"] = {k: r[k] for k in ("photos", "accuracy", "balanced_accuracy")} | {"testset": "built-in" if testset is None else "uploaded"}
        _save_manifest(pid, m)
    ok = [r for r in results if "error" not in r]
    best = max(ok, key=lambda r: (r["balanced_accuracy"], r["accuracy"]), default=None)
    from database import SessionLocal
    with SessionLocal() as db:
        audit(db, request, "plugin.compare", me, target_type="plugin", details={"ids": ids, "best": best and best["id"]})
    return {"results": results, "best": best and best["id"],
            "testset": "built-in (20 held-out HAM10000 photos per type)" if testset is None else "uploaded",
            "note": "Balanced accuracy (the mean of each label's recall) decides; it is fair when some labels are rare."}


class PluginPatch(BaseModel):
    enabled: bool


@router.patch("/{pid}")
def set_enabled(pid: str, body: PluginPatch, request: Request, me: User = Depends(require_super_admin)) -> dict:
    m = _manifest(pid) if re.fullmatch(r"[0-9a-f]{12}", pid) else None
    if not m:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Plugin not found")
    m["enabled"] = body.enabled
    _save_manifest(pid, m)
    if body.enabled:   # one version of a model at a time
        for p in all_plugins():
            if p["name"] == m["name"] and p["id"] != pid and p.get("enabled"):
                q = _manifest(p["id"])
                q["enabled"] = False
                _save_manifest(p["id"], q)
    from database import SessionLocal
    with SessionLocal() as db:
        audit(db, request, "plugin.enable" if body.enabled else "plugin.disable", me, target_type="plugin",
              details={"id": pid, "name": m["name"]})
    return {"id": pid, **m}


@router.delete("/{pid}", status_code=status.HTTP_204_NO_CONTENT)
def remove(pid: str, request: Request, me: User = Depends(require_super_admin)) -> None:
    if not re.fullmatch(r"[0-9a-f]{12}", pid) or not (plugin_dir() / pid).is_dir():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Plugin not found")
    _drop(pid)
    shutil.rmtree(plugin_dir() / pid, ignore_errors=True)
    from database import SessionLocal
    with SessionLocal() as db:
        audit(db, request, "plugin.delete", me, target_type="plugin", details={"id": pid})


@router.post("/run")
def run_on_image(image: str = Form(..., pattern=r"^/static/uploads/[0-9a-f]{32}\.jpg$"),
                 kind: str = Form("dermoscopic"), only: str | None = Form(None, pattern=r"^[0-9a-f]{12}$"),
                 me: User = Depends(get_current_user)) -> list[dict]:
    """Run the enabled plugins that apply to this kind of photo on an uploaded photo (by its URL). Super admins may
    run a disabled one by id to test it."""
    from PIL import Image
    path = settings.STATIC_DIR / "uploads" / image.rsplit("/", 1)[1]
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Image not found")
    img = Image.open(path).convert("RGB")
    out = []
    for p in all_plugins():
        if only and p["id"] != only:
            continue
        if not (p.get("enabled") or (only and me.role == "super_admin")):
            continue
        if not only and kind not in p.get("applies_to", []):
            continue
        try:
            out.append({"id": p["id"], "name": p["name"], "version": p.get("version"), "credit": p.get("credit"),
                        "results": run(p["id"], p, img)})
        except Exception as e:  # noqa: BLE001 - one broken plugin must not break the others
            out.append({"id": p["id"], "name": p["name"], "error": str(e)[:200]})
    return out


def store_updates(db) -> tuple[str, dict]:
    """Daily job: tell the super admins (bell, phone, e-mail) about newer model versions in the catalogues."""
    from services.care_service import tell
    from services.role_requests import super_admins
    installed = all_plugins()
    seen_file = plugin_dir() / "updates_seen.json"
    try:
        seen = set(json.loads(seen_file.read_text()))
    except (OSError, ValueError):
        seen = set()
    new = []
    for src in catalog_sources():
        items, _ = _load_catalog(src)
        for e in items:
            mine = [p for p in installed if p["name"] == e["name"]]
            newest = max((_vkey(p.get("version", "")) for p in mine), default=None)
            if mine and newest is not None and _vkey(e["version"]) > newest and e["sha256"] not in seen:
                new.append(e)
    if new:
        names = ", ".join(f'{e["name"]} {e["version"]}' for e in new[:5])
        tell(db, [u.id for u in super_admins(db)], {"type": "model.update"}, "New AI model version available",
             f"The model store has: {names}. Compare it with your current version, then install it in Admin panel -> Model plugins.",
             "/admin/plugins", "Open model plugins", email_always=True)
        seen_file.write_text(json.dumps(sorted(seen | {e["sha256"] for e in new})[-500:]))
    return (f"{len(new)} new model version(s) announced" if new else "no new model versions"), {"new": len(new)}
