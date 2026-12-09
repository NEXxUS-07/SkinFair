"""Entry point for the backend bundled inside the desktop app (PyInstaller) or run by Electron in dev mode.

Electron passes PORT and DATA_DIR (the user's app-data folder). Everything else (models, built UI,
migrations) is read from the bundle. The server only listens on 127.0.0.1.

    python desktop_server.py            # dev: PORT=8765 DATA_DIR=./desktop-data
"""
from __future__ import annotations

import multiprocessing
import os
import sys
from pathlib import Path


def _paths() -> None:
    if getattr(sys, "frozen", False):          # PyInstaller one-folder bundle
        base = Path(sys._MEIPASS)              # noqa: SLF001
        ml = base / "ml"
    else:
        base = Path(__file__).resolve().parent.parent
        ml = base / "ml"
    os.environ.setdefault("ML_DIR", str(ml))
    os.environ.setdefault("MODELS_DIR", str(base / "models"))
    os.environ.setdefault("RESULTS_DIR", str(base / "results"))
    os.environ.setdefault("FRONTEND_DIST", str(base / "frontend" / "dist"))
    data = Path(os.environ.get("DATA_DIR") or Path.home() / ".skinfair-ai")
    data.mkdir(parents=True, exist_ok=True)
    os.environ["DATA_DIR"] = str(data)
    # optional user settings (SMTP, Google sign-in, Claude key...) in <app-data>/.env
    env_file = data / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    # a local install has no mail server at first: verification switches on by itself once SMTP is configured
    # (in .env or in the admin Mail settings page)
    os.environ.setdefault("EMAIL_VERIFICATION_MODE", "off")  # links to 127.0.0.1 cannot open from a phone or mail app
    os.environ.setdefault("STATIC_DIR", str(data / "static"))
    port = os.environ.setdefault("PORT", "8765")
    os.environ.setdefault("PUBLIC_URL", f"http://127.0.0.1:{port}")
    if os.environ.get("SKINFAIR_LAN") == "1":
        os.environ["TRUSTED_HOSTS"] = '["*"]'   # phones use the PC's network address
        os.environ["LAN_ONLY"] = "1"
    if os.environ.get("SKINFAIR_REMOTE") == "1":
        # "Let my phone connect from anywhere": internet requests arrive through cloudflared on this computer
        os.environ["TRUSTED_HOSTS"] = '["*"]'
        os.environ["REMOTE_ACCESS"] = "1"
    os.environ.setdefault("TRUSTED_HOSTS", '["127.0.0.1", "localhost"]')
    os.environ.setdefault("CORS_ORIGINS", f'["http://127.0.0.1:{port}"]')
    os.environ.setdefault("ENV", "desktop")
    os.environ.setdefault("COOKIE_SECURE", "false")   # loopback http only; nothing leaves the machine
    os.environ.setdefault("HF_HUB_OFFLINE", "1")      # all weights are bundled
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    for p in (str(ml), str(Path(__file__).resolve().parent)):
        if p not in sys.path:
            sys.path.insert(0, p)


def main() -> None:
    _paths()
    import uvicorn

    from main import app

    # "Let phones on my Wi-Fi connect" (Settings → Desktop): listen on the network, private addresses only
    lan = os.environ.get("SKINFAIR_LAN") == "1"
    uvicorn.run(app, host="0.0.0.0" if lan else "127.0.0.1", port=int(os.environ["PORT"]), log_level="info", access_log=False,
                # the internet relays (cloudflared, the ssh backup) connect from this computer and add X-Forwarded-For:
                # keep the real peer address, so their requests are recognised as internet traffic (cf-connecting-ip)
                # and "phones on my Wi-Fi" does not turn away a phone that comes in over the internet link
                proxy_headers=False)


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
