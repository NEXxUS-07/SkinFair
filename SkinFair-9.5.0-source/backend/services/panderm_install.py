"""Download PanDerm's published weights from the authors' link (Admin console > AI models).

The weights are licensed CC BY-NC-ND 4.0 (non-commercial use, attribution, no modified versions), so the app does
not ship them: an administrator downloads the original file, unchanged, into the data folder. Runs in the
background with progress; when finished the model joins the analysis at once (no restart).
"""
from __future__ import annotations

import logging
import threading
import time

import httpx

from config import settings

log = logging.getLogger("skinfair.panderm")
URL = "https://drive.usercontent.google.com/download"
MIN_SIZE = 300_000_000
_state = {"running": False, "done": 0, "total": None, "error": None, "finished_at": None}
_lock = threading.Lock()


def state() -> dict:
    return dict(_state)


def _run() -> None:
    from panderm import VARIANTS
    from services.ml_service import MLService
    variant = (MLService.instance().panderm_cfg or {}).get("variant", "base")
    name, drive_id, _ = VARIANTS.get(variant, VARIANTS["base"])
    dest = settings.DATA_DIR / "models" / "panderm" / name
    part = dest.with_suffix(".part")
    try:
        dest.parent.mkdir(parents=True, exist_ok=True)
        with httpx.stream("GET", URL, params={"id": drive_id, "export": "download", "confirm": "t"},
                          follow_redirects=True, timeout=httpx.Timeout(30, read=120)) as r:
            r.raise_for_status()
            if "text/html" in r.headers.get("content-type", ""):
                raise RuntimeError("the download link returned a web page instead of the model file; try again later")
            _state["total"] = int(r.headers.get("content-length") or 0) or None
            with open(part, "wb") as f:
                for chunk in r.iter_bytes(1 << 20):
                    f.write(chunk)
                    _state["done"] += len(chunk)
        if part.stat().st_size < MIN_SIZE:
            raise RuntimeError("the downloaded file is incomplete")
        import torch   # must be the published state dict (safe load: tensors only)
        sd = torch.load(part, map_location="cpu", weights_only=True)
        keys = sd.get("model", sd)
        if "blocks.0.attn.qkv.weight" not in keys and "encoder.blocks.0.attn.qkv.weight" not in keys:
            raise RuntimeError("the downloaded file is not a PanDerm model")
        part.replace(dest)
        ok = MLService.instance().reload_panderm()
        log.info("PanDerm installed (%d MB), active in analysis: %s", dest.stat().st_size >> 20, ok)
    except Exception as e:  # noqa: BLE001
        log.exception("PanDerm download failed")
        _state["error"] = str(e)
        part.unlink(missing_ok=True)
    finally:
        _state["running"] = False
        _state["finished_at"] = time.time()


def start() -> dict:
    with _lock:
        if _state["running"]:
            return state()
        _state.update(running=True, done=0, total=None, error=None, finished_at=None)
        threading.Thread(target=_run, name="panderm-download", daemon=True).start()
    return state()
