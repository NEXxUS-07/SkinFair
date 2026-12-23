"""SkinFair — FastAPI entry point.

    uvicorn main:app --host 0.0.0.0 --port 8000 --proxy-headers

Serves the REST API under /api, generated images under /static and, when
``frontend/dist`` exists, the built React app (an installable PWA) at /.
"""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from starlette.middleware.trustedhost import TrustedHostMiddleware

from config import settings
from services.auth_service import get_current_user, require_admin
from security import SecurityMiddleware, install_error_handlers, setup_logging

setup_logging()

from database import SessionLocal, init_db  # noqa: E402
from limiter import limiter  # noqa: E402
from routers import (admin_v10, extras, beauty, payments, scan3d, search, admin, checks, plugins, maintenance, moles, diary, ota, rechecks, analytics, appointments, assistant, auth, automations, care, conditions, dashboard, generate, history,  # noqa: E402
                     casechat, live, messages, metrics, mydata, notifications, passkeys, predict, remotecam, review, share, skin_analyses, spots, superadmin)
from services import automation_service, email_service, settings_service  # noqa: E402
from services.auth_service import ensure_admin  # noqa: E402
from services.ml_service import MLService  # noqa: E402
from services.results_service import seed  # noqa: E402

log = logging.getLogger("skinfair")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    with SessionLocal() as db:
        ensure_admin(db)
        from services import clinic_service
        clinic_service.ensure(db)
        seed(db)
        automation_service.ensure_jobs(db)
        # the desktop app was updated with a newer phone app: tell every user's phone once
        try:
            from services import app_update
            app_update.auto_announce(db, _apk())
        except Exception as e:  # noqa: BLE001 - never stop the server for this
            logging.getLogger("skinfair").warning("phone app update alert failed: %s", e)
    if settings.MODEL_LOAD_BACKGROUND:   # answer at once; the first analysis waits for the models
        MLService.instance().load_in_background()
    else:
        MLService.instance().load()
    ota.warm()   # 9.11: pack the phone app's update bundle in the background
    import threading
    threading.Thread(target=lambda: _apk() and _apk_sha256(_apk()), daemon=True, name="apk-sha").start()   # 10.2: ready before the first phone asks
    task = asyncio.create_task(automation_service.scheduler_loop()) if settings.AUTOMATION_ENABLED else None
    yield
    if task:
        task.cancel()


app = FastAPI(title=settings.APP_NAME, version=settings.APP_VERSION, lifespan=lifespan,
              description="Fairness-constrained diffusion augmentation + explainable skin-lesion classification")
app.state.limiter = limiter
install_error_handlers(app)

# outermost last: TrustedHost -> Security (HTTPS, CSRF, headers, logging) -> CORS -> GZip
from slowapi.middleware import SlowAPIMiddleware  # noqa: E402
app.add_middleware(SlowAPIMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(CORSMiddleware, allow_origins=settings.allowed_origins, allow_credentials=True,
                   allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
                   allow_headers=["Content-Type", "Authorization", "X-CSRF-Token", "X-Request-ID", "X-Auth-Mode", "X-Device-Id",
                                  "ngrok-skip-browser-warning"],
                   expose_headers=["X-Request-ID", "Retry-After"], max_age=600)
app.add_middleware(SecurityMiddleware)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.TRUSTED_HOSTS)

for r in (auth.router, predict.router, history.router, metrics.router, generate.router, dashboard.router,
          admin.router, superadmin.router, superadmin.auth_router, care.router, review.router, share.router, passkeys.router, assistant.router, conditions.router, automations.router, live.router, review.public_router, remotecam.router, appointments.router, casechat.router, messages.router, mydata.router, analytics.router, spots.router, skin_analyses.router, notifications.router, maintenance.router, checks.router,
          plugins.router, moles.router, diary.router, ota.router, rechecks.router, beauty.router, payments.router, scan3d.router, search.router, admin_v10.router, extras.router):
    app.include_router(r, prefix=settings.API_PREFIX)


@app.get(f"{settings.API_PREFIX}/health", tags=["health"])
def health() -> dict:
    """Liveness + model status (used by the UI status pill and container health checks)."""
    ml = MLService.instance()
    return {"status": "ok" if ml.is_ready() else "loading" if ml.loading() else "degraded", **ml.status(),
            "server_id": server_id()}


def server_id() -> str:
    """A stable, non-secret name for this installation: the phone app checks it is talking to the same server
    when it finds it again at a new address."""
    import hashlib
    return hashlib.sha256(f"skinfair-server:{settings.SECRET_KEY}".encode()).hexdigest()[:16]


def lan_addresses() -> list[str]:
    """This computer's addresses on the local network (only when "Let phones on my Wi-Fi connect" is on)."""
    import os
    import socket
    if os.environ.get("SKINFAIR_LAN") != "1":
        return []
    port = os.environ.get("PORT", "8787")
    found = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sk:
            sk.connect(("10.255.255.255", 1))   # no packet is sent: picks the outgoing interface
            found.append(sk.getsockname()[0])
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.append(info[4][0])
    except OSError:
        pass
    return [f"http://{ip}:{port}" for ip in dict.fromkeys(found) if not ip.startswith("127.")]


@app.get(f"{settings.API_PREFIX}/connect-info", tags=["health"])
def connect_info(_=Depends(get_current_user)) -> dict:
    """For the phone app: every address this server can be reached at, so it can reconnect by itself."""
    urls = lan_addresses()
    if settings.PUBLIC_URL.startswith("https://"):
        urls.insert(0, settings.PUBLIC_URL.rstrip("/"))
    cloud = settings_service.get("cloud_server") or {}
    return {"server_id": server_id(), "urls": urls, "moved_to": cloud.get("url") if cloud.get("moved") else None}


@app.get("/health", tags=["health"], include_in_schema=False)
def health_root() -> dict:
    return {"status": "ok"}


@app.get(f"{settings.API_PREFIX}/health/ready", tags=["health"])
def ready() -> JSONResponse:
    """Readiness: database reachable and classifier loaded."""
    checks = {}
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception as e:  # noqa: BLE001
        checks["database"] = f"error: {type(e).__name__}"
    checks["classifier"] = "ok" if MLService.instance().is_ready() else "loading" if MLService.instance().loading() else "error"
    checks["email"] = "smtp" if email_service.is_configured() else "outbox"
    checks["automation"] = "on" if settings.AUTOMATION_ENABLED else "off"
    ok = checks["database"] == "ok" and checks["classifier"] == "ok"
    return JSONResponse({"status": "ready" if ok else "not_ready", "checks": checks}, status_code=200 if ok else 503)


# result plots (EDA, diffusion samples, report) — mounted before /static so the more specific path wins
app.mount("/static/results", StaticFiles(directory=settings.RESULTS_DIR, check_dir=False), name="results")
app.mount("/static", StaticFiles(directory=settings.STATIC_DIR), name="static")
# built-in condition pictures (HAM10000 + Fitzpatrick17k, see ml/build_condition_gallery.py)
from pathlib import Path as _P  # noqa: E402
app.mount("/gallery", StaticFiles(directory=_P(__file__).resolve().parent / "gallery", check_dir=False), name="gallery")
# similar-case reference pictures (SCIN + HAM10000 + the library's photos, see ml/build_similar_cases.py)
app.mount("/similar", StaticFiles(directory=_P(__file__).resolve().parent / "similar", check_dir=False), name="similar")

# ------------------------------------------------------------------ phone install page (the desktop QR code opens it)
_APK_BUILT = _P(__file__).resolve().parent.parent / "desktop" / "android" / "SkinFair-AI.apk"   # running from source


def _apk() -> _P | None:
    """The Android app this server offers: the desktop app's bundled copy, else the one built next to the source."""
    for f in (settings.APK_PATH, _APK_BUILT):
        if f and _P(f).is_file():
            return _P(f)
    return None


def _local_host(host: str) -> bool:
    import ipaddress
    h = host.split(":")[0].strip("[]")
    if h in ("localhost",) or h.endswith(".local"):
        return True
    try:
        return ipaddress.ip_address(h).is_private or ipaddress.ip_address(h).is_loopback
    except ValueError:
        return False


@app.get("/get-app", include_in_schema=False)
def get_app(request: Request, app_: str = Query("", alias="app")):
    """Scanned with the phone's camera: the same look as the app's QR screen (black pill switch, orange card).
    ``?app=apk`` opens on the Android app, ``?app=web`` on the web app; people can switch with the pill."""
    import html as _h
    import json as _json
    from fastapi.responses import HTMLResponse
    server = f"{request.url.scheme}://{request.url.netloc}"
    apk = _apk()
    size = f"{apk.stat().st_size / 1e6:.0f} MB" if apk else ""
    ver = ""
    if apk and apk.with_suffix(".json").is_file():
        try:
            ver = str(_json.loads(apk.with_suffix(".json").read_text()).get("version") or "")
        except ValueError:
            ver = ""
    meta = " · ".join(x for x in (f"v{ver}" if ver else "", size, "Android 8+") if x)
    mode = "web" if app_ == "web" or (not apk and app_ != "apk") else "apk"
    host = request.url.hostname or ""
    tips_apk, tips_web = [], ["Tap <b>Open the web app</b>, then sign in or create a patient account.",
                              "Add it to the home screen from the browser menu to open it like an app."]
    if apk:
        if _apk_meta_reinstall():
            tips_apk.append(f"<b>Had SkinFair before version {_h.escape(_apk_meta_reinstall())}?</b> Uninstall the old app first (long-press its icon, "
                            "then Uninstall): this version is signed differently and Android will not install it over the old one. "
                            "Your account and analyses stay on the server.")
        tips_apk.append("After the download, open the file and allow <b>Install unknown apps</b> when Android asks (only once).")
        tips_apk.append(f"Open SkinFair, tap <b>Scan the QR code</b> and scan the same code again, or type <code>{_h.escape(server)}</code>.")
    if "ngrok" in host:
        tip = "If a page says <b>“You are about to visit…”</b> first, tap <b>Visit Site</b>. The app itself skips that page."
        tips_apk.append(tip)
        tips_web.append(tip)
    if _local_host(request.url.netloc):
        tips_apk.append("Phone and computer must be on the same Wi-Fi.")
        tips_web.append("Phone and computer must be on the same Wi-Fi.")
    li = lambda t: "".join(f"<li>{x}</li>" for x in t)  # noqa: E731
    apk_action = (f'''<a class="cta" href="/download/skinfair-ai.apk" download="SkinFair-AI.apk" data-choice="apk">{_ICON_ANDROID}<span>Download the APK</span></a>
<p class="meta">{_h.escape(meta)}</p>''' if apk else '''<div class="cta off" data-choice="apk">Android app not included</div>
<p class="meta">Not included in this installation — ask the administrator, or use the web app.</p>''')
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#EDEDED"><title>Get SkinFair</title><link rel="icon" href="/icons/favicon-32.png"><style>
:root{{--bg:#EDEDED;--ink:#111;--muted:rgba(0,0,0,.45);--card:#fff;--soft:#EDEDED;--ember:#FF4F1A}}
@media (prefers-color-scheme:dark){{:root{{--bg:#0B0B0C;--ink:#fff;--muted:rgba(255,255,255,.5);--card:#18181b;--soft:#27272a}}}}
*{{box-sizing:border-box}}body{{margin:0;min-height:100vh;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg);
padding:max(16px,env(safe-area-inset-top)) 16px 28px}}main{{max-width:420px;margin:0 auto}}
.top{{display:flex;align-items:center;gap:12px;margin:4px 0 18px}}.top img{{border-radius:50%;background:#fff;box-shadow:0 4px 14px -6px rgba(0,0,0,.3)}}
h1{{font-size:24px;line-height:1.1;margin:0;font-weight:800;letter-spacing:-.02em}}h1 span{{display:block;color:var(--muted)}}
.pill{{display:grid;grid-template-columns:1fr 1fr;gap:4px;background:#000;border-radius:999px;padding:4px;box-shadow:0 10px 24px -12px rgba(0,0,0,.6)}}
.pill a{{text-decoration:none;display:flex;align-items:center;justify-content:center;gap:8px;height:44px;border-radius:999px;color:rgba(255,255,255,.6);font-weight:700;font-size:14px}}
.pill a[aria-selected=true]{{background:var(--ember);color:#fff;box-shadow:0 6px 16px -6px rgba(255,79,26,.8)}}
.frame{{margin:54px 0 0;border-radius:30px;padding:3px;background:linear-gradient(135deg,#FCD34D,var(--ember) 50%,#E11D48);box-shadow:0 24px 50px -18px rgba(255,79,26,.6);position:relative}}
.inner{{background:var(--card);border-radius:27px;padding:58px 22px 22px;text-align:center}}
.avatar{{position:absolute;left:50%;top:0;transform:translate(-50%,-50%);width:84px;height:84px;border-radius:50%;background:#fff;display:grid;place-items:center;
box-shadow:0 10px 30px -10px rgba(255,79,26,.7);outline:5px solid rgba(255,79,26,.22)}}.avatar img{{width:64px;height:64px;border-radius:18px}}
h2{{margin:0;font-size:21px;font-weight:800}}.lead{{color:var(--muted);font-size:14px;margin:6px 0 20px}}
.cta{{display:flex;align-items:center;justify-content:center;gap:10px;height:54px;border-radius:999px;font-weight:800;font-size:16px;text-decoration:none;color:#fff;
background:linear-gradient(90deg,var(--ember),#F43F5E);box-shadow:0 12px 26px -12px rgba(255,79,26,.9);transition:transform .12s}}.cta:active{{transform:scale(.98)}}
.cta.dark{{background:#000;box-shadow:none}}.cta.off{{background:var(--soft);color:var(--muted);box-shadow:none}}
.meta{{font:600 12px ui-monospace,Menlo,monospace;letter-spacing:.08em;color:var(--muted);margin:10px 0 0}}
.box{{margin-top:16px;background:var(--card);border-radius:26px;padding:16px 18px;box-shadow:0 1px 2px rgba(0,0,0,.05)}}
.box h3{{margin:0 0 4px;font-size:15px;display:flex;align-items:center;gap:10px}}.box h3 i{{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:rgba(255,79,26,.12);color:var(--ember);font-style:normal}}
ol{{margin:8px 0 0;padding-left:20px;color:var(--muted);font-size:14px}}li{{margin:6px 0}}
code{{background:var(--soft);padding:1px 6px;border-radius:6px;font-size:13px;word-break:break-all}}[hidden]{{display:none!important}}
.foot{{margin-top:16px;font-size:12px;color:var(--muted);text-align:center}}</style></head><body><main>
<div class="top"><img src="/icons/icon-192.png" width="44" height="44" alt=""><h1>Get SkinFair<span>on your phone</span></h1></div>
<p class="foot" style="margin:-6px 0 16px;text-align:left">SkinFair on your phone: both ways connect to the same clinic, account and live messages.</p>
<div class="pill" role="tablist" aria-label="How to use SkinFair">
<a role="tab" href="/get-app?app=apk" aria-selected="{str(mode == 'apk').lower()}">{_ICON_ANDROID}Android app</a>
<a role="tab" href="/get-app?app=web" aria-selected="{str(mode == 'web').lower()}">{_ICON_WEB}Web app</a></div>
<div class="frame"><div class="avatar"><img src="/icons/icon-192.png" alt="SkinFair"></div><div class="inner">
<section data-pane="apk"{'' if mode == 'apk' else ' hidden'}><h2>Android app</h2><p class="lead">Install SkinFair: instant alerts, camera checks and messages with your clinic.</p>{apk_action}</section>
<section data-pane="web"{'' if mode == 'web' else ' hidden'}><h2>Web app</h2><p class="lead">Use SkinFair in this browser on any phone or computer. Nothing to install.</p>
<a class="cta dark" href="/" data-choice="web">{_ICON_WEB}<span>Open the web app</span></a><p class="meta">{_h.escape(host)}</p></section>
</div></div>
<div class="box"><h3><i>&#9776;</i>Next steps</h3>
<ol data-pane="apk"{'' if mode == 'apk' else ' hidden'}>{li(tips_apk) or "<li>Use the web app.</li>"}</ol>
<ol data-pane="web"{'' if mode == 'web' else ' hidden'}>{li(tips_web)}</ol></div>
<p class="foot">Research and education only — not a diagnosis.</p></main>
</body></html>"""
    return HTMLResponse(page, headers={"Cache-Control": "no-store"})


_ICON_ANDROID = ('<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" '
                 'stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M12 7v7m-3-3 3 3 3-3M10 18h4"/></svg>')
_ICON_WEB = ('<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" '
             'stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/></svg>')


@app.get(f"{settings.API_PREFIX}/app/version", tags=["app"])
def app_version():
    """Newest Android app this server offers (the phone app shows "Update available" when it is newer)."""
    import json as _json
    apk = _apk()
    if not apk:
        return {"available": False}
    meta = {}
    side = apk.with_suffix(".json")
    if side.is_file():
        try:
            meta = _json.loads(side.read_text())
        except ValueError:
            meta = {}
    return {"available": True, "version": meta.get("version"), "version_code": meta.get("versionCode"),
            "size": apk.stat().st_size, "url": "/download/skinfair-ai.apk", "sha256": meta.get("sha256") or _apk_sha256(apk),
            "notes": [str(n)[:200] for n in (meta.get("notes") or [])][:8],
            # older apps were signed with another key: Android only installs this one after the old app is removed
            "reinstall_below": meta.get("reinstallBelow")}


_SHA_CACHE: dict = {}


def _apk_sha256(apk) -> str:
    """SHA-256 of the offered APK, worked out once per file (the phone app checks its download against it)."""
    import hashlib
    st = apk.stat()
    key = (str(apk), st.st_size, st.st_mtime_ns)
    if key not in _SHA_CACHE:
        h = hashlib.sha256()
        with open(apk, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        _SHA_CACHE.clear()
        _SHA_CACHE[key] = h.hexdigest()
    return _SHA_CACHE[key]


@app.get(f"{settings.API_PREFIX}/admin/app-update", tags=["app"])
def app_update_status(_=Depends(require_admin)):
    """Admin panel: the phone app version this server offers and when users were last told about it."""
    from services import app_update
    return app_update.status(_apk())


@app.post(f"{settings.API_PREFIX}/admin/app-update/announce", tags=["app"])
def app_update_announce(me=Depends(require_admin)):
    """One click: tell every user (bell, live alert, phone notification) that the new phone app is ready."""
    from services import app_update
    if not _apk():
        raise HTTPException(404, "No phone app is included in this installation")
    with SessionLocal() as db:
        return app_update.announce(db, _apk(), me.email)


def _apk_meta_reinstall() -> str | None:
    import json as _json
    apk = _apk()
    side = apk.with_suffix(".json") if apk else None
    try:
        return _json.loads(side.read_text()).get("reinstallBelow") if side and side.is_file() else None
    except ValueError:
        return None


@app.get("/download/skinfair-ai.apk", include_in_schema=False)
def download_apk():
    apk = _apk()
    if not apk:
        raise HTTPException(404, "The Android app is not included in this installation")
    return FileResponse(apk, media_type="application/vnd.android.package-archive", filename="SkinFair-AI.apk")


@app.get("/", include_in_schema=False)
def root(code: str | None = None, state: str | None = None, error: str | None = None):
    """Google redirects here after "Connect with Google" (Admin panel → Mail server); otherwise the app itself."""
    from fastapi.responses import HTMLResponse
    from services import google_mail
    st = google_mail.read_state(state) if state else None
    from services import google_drive
    dst = google_drive.read_state(state) if state and st is None else None
    if dst is not None:
        import html as _html
        if error or not code:
            ok, msg = False, "Google sign-in was cancelled."
        else:
            try:
                with SessionLocal() as db:
                    email = google_drive.finish(db, code, dst)
                ok, msg = True, f"Google Drive connected ({email}). Backups now also go to the 'SkinFair backups' folder."
            except google_drive.DriveError as e:
                ok, msg = False, str(e)
        color = "#157F46" if ok else "#B91C1C"
        return HTMLResponse(
            f"<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>SkinFair</title>"
            f"<body style='font-family:system-ui,sans-serif;background:#F4F6F6;display:grid;place-items:center;min-height:100vh;margin:0'>"
            f"<div style='background:#fff;padding:32px;border-radius:24px;max-width:440px;text-align:center;box-shadow:0 4px 24px #0001'>"
            f"<h1 style='color:{color};font-size:22px'>{'Connected' if ok else 'Not connected'}</h1>"
            f"<p style='color:#333;font-size:16px'>{_html.escape(msg)}</p>"
            f"<a href='/admin/backups' style='color:#157F46;font-weight:700'>Back to Backups</a></div></body>",
            status_code=200 if ok else 400)
    if st is not None:
        import html as _html
        from services.audit_service import audit as _audit
        if error or not code:
            ok, msg = False, "Google sign-in was cancelled."
        else:
            try:
                with SessionLocal() as db:
                    email = google_mail.finish(db, code, st, None)
                    _audit(db, None, "admin.mail_google_connect", None, actor_email=email, details={"email": email})
                ok, msg = True, f"Gmail connected: e-mails are now sent from {email}."
            except google_mail.GoogleMailError as e:
                ok, msg = False, str(e)
        color = "#157F46" if ok else "#B91C1C"
        page = (f"<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>"
                f"<title>SkinFair</title><body style='font-family:system-ui,sans-serif;background:#F4F6F6;display:grid;"
                f"place-items:center;min-height:100vh;margin:0'><div style='background:#fff;padding:32px;border-radius:24px;"
                f"max-width:440px;text-align:center;box-shadow:0 4px 24px #0001'><h1 style='color:{color};font-size:22px'>"
                f"{'Connected' if ok else 'Not connected'}</h1><p style='color:#333;font-size:16px'>{_html.escape(msg)}</p>"
                f"<p style='color:#666;font-size:14px'>You can close this tab and go back to SkinFair "
                f"(Admin panel → Mail server).</p><a href='/admin/mail' style='color:#157F46;font-weight:700'>Open the Mail page</a>"
                f"</div></body>")
        return HTMLResponse(page, status_code=200 if ok else 400)
    if settings.FRONTEND_DIST.exists():
        return FileResponse(settings.FRONTEND_DIST / "index.html", headers={"Cache-Control": "no-cache"})
    return JSONResponse({"name": settings.APP_NAME, "docs": "/docs"})


# ---- serve the built React app (single-container / desktop mode)
if settings.FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=settings.FRONTEND_DIST / "assets"), name="assets")
    NO_CACHE = {"Cache-Control": "no-cache"}

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        if full_path.startswith(settings.API_PREFIX.strip("/") + "/"):
            return JSONResponse({"error": {"code": "not_found", "message": "Not found"}, "detail": "Not found"},
                                status_code=404)
        f = (settings.FRONTEND_DIST / full_path).resolve()
        if full_path and f.is_file() and settings.FRONTEND_DIST.resolve() in f.parents:
            # the service worker and manifest must be revalidated so app updates roll out
            return FileResponse(f, headers=NO_CACHE if f.name in ("sw.js", "manifest.webmanifest") else None)
        return FileResponse(settings.FRONTEND_DIST / "index.html", headers=NO_CACHE)
