"""AI models page: every model SkinFair uses, switches to turn the optional ones on or off, and extra
image-and-text models (SigLIP / CLIP family, e.g. Google MedSigLIP or a dermatology CLIP) added from a Hugging Face link.

Extra models are downloaded with plain HTTPS requests (works even though the app keeps the Hugging Face library offline),
with the admin's read token for gated models (used for that download only, never saved). Each one compares the photo with
a description of each of the 7 lesion types (zero-shot) and is shown as a second opinion; an administrator can give it a
share of the final result (0-50 %).
"""
from __future__ import annotations

import json
import logging
import re
import shutil
import threading
import time

import httpx
import numpy as np

from config import settings
from services import settings_service

log = logging.getLogger("skinfair.models")
HF = "https://huggingface.co"
PROMPTS = {
    "akiec": "a dermatoscopic image of actinic keratosis or Bowen's disease",
    "bcc": "a dermatoscopic image of basal cell carcinoma",
    "bkl": "a dermatoscopic image of a benign keratosis such as seborrheic keratosis",
    "df": "a dermatoscopic image of a dermatofibroma",
    "mel": "a dermatoscopic image of melanoma",
    "nv": "a dermatoscopic image of a benign melanocytic nevus (mole)",
    "vasc": "a dermatoscopic image of a vascular lesion such as a cherry angioma",
}
SUPPORTED = {"siglip", "siglip2", "clip"}           # image-and-text models the zero-shot code understands
FILES = re.compile(r"^(config\.json|preprocessor_config\.json|processor_config\.json|tokenizer(_config)?\.json|special_tokens_map\.json|"
                   r"spiece\.model|vocab\.(json|txt)|merges\.txt|added_tokens\.json|model\.safetensors|model-\d+-of-\d+\.safetensors|"
                   r"model\.safetensors\.index\.json)$")
MEDSIGLIP = {"key": "medsiglip", "repo": "google/medsiglip-448", "name": "MedSigLIP-448 (Google)", "enabled": True, "weight": 0.0,
             "credit": "MedSigLIP-448 by Google (Health AI Developer Foundations), HAI-DEF terms of use"}
_jobs: dict[str, dict] = {}
_loaded: dict[str, tuple] = {}
_lock = threading.Lock()


# ------------------------------------------------------------------ settings
def config() -> dict:
    c = settings_service.get("ai_models")
    extra = c.get("extra") or []
    if not any(m.get("key") == "medsiglip" for m in extra):
        old = settings_service.get("medsiglip")          # 6.4: MedSigLIP's weight was stored on its own
        extra = [{**MEDSIGLIP, "weight": float(old.get("weight", 0.0) or 0.0)}, *extra]
    return {"switches": {"dino": True, "clip": True, "panderm": True, "spot_finder": True, **(c.get("switches") or {})},
            "extra": extra}


def save(db, cfg: dict, actor: str) -> None:
    settings_service.set_value(db, "ai_models", cfg, actor)


def switch_on(name: str) -> bool:
    try:
        return bool(config()["switches"].get(name, True))
    except Exception:  # noqa: BLE001
        return True


def key_for(repo: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", repo.lower()).strip("-")[:60]


def parse_link(link: str) -> str:
    """'https://huggingface.co/google/medsiglip-448/tree/main' or 'google/medsiglip-448' → 'google/medsiglip-448'."""
    s = link.strip()
    m = re.match(r"^(?:https?://(?:www\.)?huggingface\.co/)?([A-Za-z0-9][\w.-]{0,95})/([\w.-]{1,96})(?:[/?#].*)?$", s)
    if not m or m.group(1) in ("api", "datasets", "spaces", "docs"):
        raise ValueError("Paste a Hugging Face model link, e.g. https://huggingface.co/google/medsiglip-448")
    return f"{m.group(1)}/{m.group(2)}"


# ------------------------------------------------------------------ files
def folder(key: str):
    return settings.DATA_DIR / "models" / "extra" / key


def path(key: str):
    cands = [folder(key)]
    if key == "medsiglip":                                   # 6.4 location / copied by hand
        cands += [settings.DATA_DIR / "models" / "medsiglip-448", settings.MODELS_DIR / "medsiglip-448"]
    for p in cands:
        if (p / "config.json").is_file() and any(p.glob("*.safetensors")):
            return p
    return None


def installed(key: str) -> bool:
    return path(key) is not None


def size_mb(key: str) -> int:
    p = path(key)
    return round(sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) / 1e6) if p else 0


def status(key: str) -> dict:
    j = _jobs.get(key, {})
    return {"installed": installed(key), "size_mb": size_mb(key), "downloading": bool(j.get("running")),
            "downloaded_mb": round(j.get("done", 0) / 1e6), "total_mb": round(j.get("total", 0) / 1e6), "error": j.get("error"),
            "loaded": key in _loaded}


def _get(client, url, token):
    return client.get(url, headers={"Authorization": f"Bearer {token}"} if token else {}, follow_redirects=True)


def start_download(key: str, repo: str, token: str | None) -> dict:
    """Download a model's files in the background. The token (if any) is used for this download only."""
    with _lock:
        if _jobs.get(key, {}).get("running"):
            return status(key)
        _jobs[key] = {"running": True, "done": 0, "total": 0, "error": None, "started": time.time()}

    def run():
        job = _jobs[key]
        dest = folder(key)
        tmp = dest.with_name(dest.name + ".part")
        try:
            with httpx.Client(timeout=httpx.Timeout(30, read=120)) as c:
                r = _get(c, f"{HF}/api/models/{repo}?blobs=true", token)
                if r.status_code in (401, 403) or (r.status_code == 404 and not token):
                    raise PermissionError("gated")
                if r.status_code == 404:
                    raise FileNotFoundError(repo)
                r.raise_for_status()
                info = r.json()
                files = [(s["rfilename"], s.get("size") or 0) for s in info.get("siblings", []) if FILES.match(s["rfilename"])]
                if not any(f.endswith(".safetensors") for f, _ in files):
                    raise ValueError("This model has no weights in the safe .safetensors format. For safety SkinFair does not load "
                                     "other formats (they can run code). Look for a version of the model with model.safetensors.")
                job["total"] = sum(sz for _, sz in files)
                shutil.rmtree(tmp, ignore_errors=True)
                tmp.mkdir(parents=True, exist_ok=True)
                files.sort(key=lambda x: x[0] != "config.json")      # config first: check the model type early
                for name, _sz in files:
                    url = f"{HF}/{repo}/resolve/main/{name}"
                    with c.stream("GET", url, headers={"Authorization": f"Bearer {token}"} if token else {}, follow_redirects=True) as s:
                        if s.status_code in (401, 403):
                            raise PermissionError("gated")
                        s.raise_for_status()
                        with open(tmp / name, "wb") as fh:
                            for chunk in s.iter_bytes(1 << 20):
                                fh.write(chunk)
                                job["done"] += len(chunk)
                    if name == "config.json":
                        mt = json.loads((tmp / name).read_text()).get("model_type", "")
                        if mt not in SUPPORTED:
                            raise ValueError(f"This is a '{mt or 'unknown'}' model. SkinFair can add image-and-text "
                                             "models of the SigLIP or CLIP family (like MedSigLIP).")
            shutil.rmtree(dest, ignore_errors=True)
            tmp.rename(dest)
            _loaded.pop(key, None)
            log.info("model %s downloaded (%s)", key, repo)
        except PermissionError:
            job["error"] = (f"Hugging Face refused the download. Open huggingface.co/{repo}, sign in and accept the model's "
                            "terms, then create a read token (Settings → Access Tokens) and paste it here.")
        except FileNotFoundError:
            job["error"] = f"There is no model at huggingface.co/{repo}. Check the link."
        except ValueError as e:
            job["error"] = str(e)
        except httpx.HTTPError as e:
            job["error"] = f"Download interrupted ({type(e).__name__}). Check the internet connection and try again."
        except Exception as e:  # noqa: BLE001
            job["error"] = str(e)[:300]
        finally:
            if job.get("error"):
                shutil.rmtree(tmp, ignore_errors=True)
                log.warning("model %s download failed: %s", key, job["error"])
            job["running"] = False
    threading.Thread(target=run, daemon=True, name=f"download-{key}").start()
    return status(key)


def remove(key: str) -> None:
    with _lock:
        _loaded.pop(key, None)
        shutil.rmtree(folder(key), ignore_errors=True)
        if key == "medsiglip":
            shutil.rmtree(settings.DATA_DIR / "models" / "medsiglip-448", ignore_errors=True)


# ------------------------------------------------------------------ zero-shot inference
def _tensor(out):
    """get_*_features returns a tensor (transformers 4) or an output object holding it (transformers 5)."""
    if hasattr(out, "norm"):
        return out
    for k in ("pooler_output", "image_embeds", "text_embeds", "last_hidden_state"):
        v = getattr(out, k, None)
        if v is not None:
            return v if v.dim() == 2 else v[:, 0]
    return out[0]


def _load(key: str):
    with _lock:
        if key in _loaded:
            return _loaded[key]
        import torch
        from transformers import AutoModel, AutoProcessor
        torch.set_num_threads(max(1, settings.TORCH_THREADS))
        p = path(key)
        model = AutoModel.from_pretrained(str(p), torch_dtype=torch.float32).eval()
        proc = AutoProcessor.from_pretrained(str(p))
        cache = p / "skinfair_text_features.json"
        if cache.exists():
            tf = np.asarray(json.loads(cache.read_text())["features"], dtype=np.float32)
        else:
            with torch.no_grad():
                t = proc(text=list(PROMPTS.values()), padding="max_length", truncation=True, return_tensors="pt")
                tf = _tensor(model.get_text_features(**t))
                tf = (tf / tf.norm(dim=-1, keepdim=True)).numpy()
            try:
                cache.write_text(json.dumps({"features": tf.tolist()}))
            except OSError:
                pass
        scale = float(model.logit_scale.exp()) if hasattr(model, "logit_scale") else 100.0
        bias = float(model.logit_bias) if getattr(model, "logit_bias", None) is not None else 0.0
        _loaded[key] = (model, proc, tf, scale, bias)
        return _loaded[key]


_heads: dict[str, tuple | None] = {}


def trained_head(key: str):
    """A logistic-regression head trained on HAM10000 for this model (ml/train_extra_heads.py), bundled with the app
    as models/extra_heads/<key>.npz: (W, b, tested share) or None (zero-shot only)."""
    if key not in _heads:
        f = settings.MODELS_DIR / "extra_heads" / f"{key}.npz"
        h = None
        if f.is_file():
            try:
                z = np.load(f)
                share = 0.0
                rep = f.with_name("heads.json")
                if rep.is_file():
                    share = float(json.loads(rep.read_text()).get("models", {}).get(key, {}).get("share", 0.0))
                h = (z["W"].astype(np.float32), z["b"].astype(np.float32), share)
            except Exception:  # noqa: BLE001
                log.exception("could not read %s", f)
        _heads[key] = h
    return _heads[key]


def head_info(key: str) -> dict | None:
    """Test results of the trained head (for the AI models page)."""
    rep = settings.MODELS_DIR / "extra_heads" / "heads.json"
    if not trained_head(key) or not rep.is_file():
        return None
    r = json.loads(rep.read_text())
    m = r.get("models", {}).get(key) or {}
    return {"share": m.get("share", 0.0), "alone": (m.get("alone") or {}).get("test"), "base": (r.get("base") or {}).get("test"),
            "combined": (r.get("combined") or {}).get("test"), "n_train": m.get("n_train")}


def classify(key: str, img) -> dict:
    import torch
    model, proc, tf, scale, bias = _load(key)
    with torch.no_grad():
        pv = proc(images=[img.convert("RGB")], return_tensors="pt")["pixel_values"]
        # some models' image settings do not match the network: always give it the image size it was built for
        size = getattr(getattr(model.config, "vision_config", None), "image_size", None)
        if size and pv.shape[-1] != size:
            pv = torch.nn.functional.interpolate(pv, size=(size, size), mode="bilinear", align_corners=False)
        f = _tensor(model.get_image_features(pixel_values=pv))
        f = (f / f.norm(dim=-1, keepdim=True)).numpy()[0]
    head = trained_head(key)
    if head is not None and head[0].shape[1] == f.shape[0]:   # trained on skin lesions
        logits = head[0] @ f + head[1]
        mode = "trained"
    else:                                                       # zero-shot: compare with a sentence per lesion type
        logits = scale * (tf @ f) + bias
        mode = "zero-shot"
    e = np.exp(logits - logits.max())
    p = e / e.sum()
    probs = {k: round(float(v), 4) for k, v in zip(PROMPTS, p)}
    return {"probs": probs, "top": max(probs, key=probs.get), "mode": mode}


UNTRAINED_CAP = 0.15   # extra models without a trained skin-lesion head never get more than this together
TRAINED_CAP = 0.5      # all extra models together never get more than half of the result


def shares() -> dict:
    """The share of the final result each active extra model really gets (mixed together: p = p(1 - sum) + sum w q).
    A model with a trained head gets the share the administrator chose, but not more than the share that tested best
    with the combined model (models/extra_heads/heads.json). Zero-shot models are scaled down so that together they
    never exceed 15 %. All extra models together never exceed 50 %."""
    want = {m["key"]: float(m.get("weight", 0) or 0) for m in active_extra()}
    want = {k: w for k, w in want.items() if w > 0}
    out = {}
    untrained = {}
    for k, w in want.items():
        h = trained_head(k)
        if h is not None:
            out[k] = min(w, h[2]) if h[2] > 0 else min(w, UNTRAINED_CAP)
        else:
            untrained[k] = w
    total = sum(untrained.values())
    f = min(1.0, UNTRAINED_CAP / total) if total else 1.0
    out.update({k: w * f for k, w in untrained.items()})
    t = sum(out.values())
    if t > TRAINED_CAP:
        out = {k: v * TRAINED_CAP / t for k, v in out.items()}
    return {k: round(v, 4) for k, v in out.items()}


def active_extra() -> list[dict]:
    """Extra models that are switched on and installed."""
    return [m for m in config()["extra"] if m.get("enabled", True) and installed(m["key"])]
