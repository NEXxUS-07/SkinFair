"""HTTP hardening: request ids + access log, security headers (CSP, HSTS…), HTTPS redirect, CSRF and Origin checks,
and one consistent JSON error format.

Error body for every failure:
    {"error": {"code": "invalid_credentials", "message": "…", "details": […]?, "request_id": "…"}, "detail": "…"}
(``detail`` mirrors ``message`` for older clients.)
"""
from __future__ import annotations

import contextvars
import json
import logging
import secrets
import time
import uuid
from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, RedirectResponse
from slowapi.errors import RateLimitExceeded
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.base import BaseHTTPMiddleware

from config import settings
from netutil import real_ip

request_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="-")
# app clients (Android) ask for tokens in the response body instead of cookies: header "X-Auth-Mode: token"
token_mode_var: contextvars.ContextVar[bool] = contextvars.ContextVar("token_mode", default=False)
access_log = logging.getLogger("skinfair.http")
log = logging.getLogger("skinfair")

UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}
# endpoints that do not rely on an existing session cookie, so they need no CSRF token
CSRF_EXEMPT = {f"{settings.API_PREFIX}/auth/{p}" for p in (
    "login", "register", "setup", "token", "forgot-password", "reset-password", "verify-email", "resend-verification", "logout",
    "passkeys/login/options", "passkeys/login/verify", "google/app-claim")}
STATUS_CODES = {400: "bad_request", 401: "not_authenticated", 403: "forbidden", 404: "not_found", 405: "method_not_allowed",
                409: "conflict", 413: "payload_too_large", 415: "unsupported_media_type", 422: "validation_error",
                423: "locked", 429: "rate_limited", 500: "internal_error", 503: "unavailable"}

# 'wasm-unsafe-eval' lets the offline quick check run its WebAssembly model; it does not allow JavaScript eval
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob: https://upload.wikimedia.org https://*.tile.openstreetmap.org https://tile.openstreetmap.org https://tiles.openfreemap.org; "
       "font-src 'self' data:; connect-src 'self' blob: https://tiles.openfreemap.org; media-src 'self' blob:; worker-src 'self' blob:; "
       "manifest-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self' "
       "https://accounts.google.com; object-src 'none'")
DOCS_CSP = ("default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
            "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data: https://fastapi.tiangolo.com; "
            "frame-ancestors 'none'")


# ------------------------------------------------------------------ logging
class _RequestIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_var.get()
        return True


class JsonFormatter(logging.Formatter):
    def format(self, r: logging.LogRecord) -> str:
        out = {"ts": self.formatTime(r, "%Y-%m-%dT%H:%M:%S%z"), "level": r.levelname.lower(), "logger": r.name,
               "msg": r.getMessage(), "request_id": getattr(r, "request_id", "-")}
        for k in ("method", "path", "status", "ms", "ip"):
            if hasattr(r, k):
                out[k] = getattr(r, k)
        if r.exc_info:
            out["exc"] = self.formatException(r.exc_info)
        return json.dumps(out)


class RingBufferHandler(logging.Handler):
    """Keeps the last N log records in memory for the admin console's log viewer."""

    def __init__(self, capacity: int = 1000):
        super().__init__()
        from collections import deque
        self.records = deque(maxlen=capacity)

    def emit(self, r: logging.LogRecord) -> None:
        try:
            self.records.append({"ts": self.formatter.formatTime(r, "%Y-%m-%d %H:%M:%S") if self.formatter else r.created,
                                 "level": r.levelname, "logger": r.name, "request_id": getattr(r, "request_id", "-"),
                                 "message": r.getMessage()[:2000]})
        except Exception:  # noqa: BLE001
            pass


RING = RingBufferHandler()
# requests refused by a rate limit (admin console → Rate limits); in memory, last 2,000
from collections import deque  # noqa: E402
RATE_EVENTS: deque = deque(maxlen=2000)


def _safe_path(path):
    path = path.partition("?")[0]
    prefix = settings.API_PREFIX + "/public/share/"
    return prefix + "[redacted]" if path.startswith(prefix) else path


class _PrivateAccessFilter(logging.Filter):
    def filter(self, record):
        args = record.args
        if isinstance(args, tuple) and len(args) == 5 and isinstance(args[2], str):
            record.args = (*args[:2], _safe_path(args[2]), *args[3:])
        return True


def setup_logging() -> None:
    logging.getLogger("uvicorn.access").addFilter(_PrivateAccessFilter())
    import os

    fmt = os.getenv("LOG_FORMAT", "json" if settings.is_production else "text")
    handler = logging.StreamHandler()
    handler.addFilter(_RequestIdFilter())
    handler.setFormatter(JsonFormatter() if fmt == "json" else
                         logging.Formatter("%(asctime)s %(levelname)s %(name)s [%(request_id)s] %(message)s"))
    root = logging.getLogger()
    RING.setFormatter(logging.Formatter())
    RING.addFilter(_RequestIdFilter())
    root.handlers[:] = [handler, RING]
    root.setLevel(os.getenv("LOG_LEVEL", "INFO").upper())


# ------------------------------------------------------------------ errors
def error_body(status: int, code: str, message: str, details=None) -> dict:
    err = {"code": code, "message": message, "request_id": request_id_var.get()}
    if details is not None:
        err["details"] = details
    return {"error": err, "detail": message}


def install_error_handlers(app: FastAPI) -> None:
    from services.ml_service import MLServiceError, ModelNotReadyError

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException):
        code = getattr(exc, "code", None) or STATUS_CODES.get(exc.status_code, "error")
        msg = exc.detail if isinstance(exc.detail, str) else STATUS_CODES.get(exc.status_code, "error")
        return JSONResponse(error_body(exc.status_code, code, msg, None if isinstance(exc.detail, str) else exc.detail),
                            status_code=exc.status_code, headers=getattr(exc, "headers", None))

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        errs = [{"field": ".".join(str(p) for p in e["loc"][1:]) or str(e["loc"][0]), "message": e["msg"]}
                for e in exc.errors()]
        msg = "; ".join(f"{e['field']}: {e['message']}" for e in errs) or "Invalid request"
        return JSONResponse(error_body(422, "validation_error", msg, errs), status_code=422)

    @app.exception_handler(RateLimitExceeded)
    async def rate_limited(request: Request, exc: RateLimitExceeded):
        RATE_EVENTS.append({"at": time.time(), "path": _safe_path(request.url.path), "method": request.method,
                            "ip": real_ip(request) or "?", "limit": str(exc.detail)})
        return JSONResponse(error_body(429, "rate_limited", f"Too many requests ({exc.detail}). Please wait and try again."),
                            status_code=429, headers={"Retry-After": "60"})

    @app.exception_handler(ModelNotReadyError)
    async def not_ready(_: Request, exc: ModelNotReadyError):
        return JSONResponse(error_body(503, "model_not_ready", str(exc)), status_code=503)

    @app.exception_handler(MLServiceError)
    async def ml_error(_: Request, exc: MLServiceError):
        return JSONResponse(error_body(500, "ml_error", str(exc)), status_code=500)

    @app.exception_handler(Exception)
    async def unhandled(_: Request, exc: Exception):
        log.exception("unhandled error")
        return JSONResponse(error_body(500, "internal_error", "Internal server error"), status_code=500)


# ------------------------------------------------------------------ middleware
def _private(ip: str) -> bool:
    import ipaddress
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return ip in ("testclient", "localhost")
    return a.is_private or a.is_loopback or a.is_link_local


def _allowed_origin(origin: str, request: Request) -> bool:
    host = request.headers.get("host", "")
    parsed = urlparse(origin)
    if parsed.netloc == host or origin in settings.allowed_origins or origin == settings.PUBLIC_URL.rstrip("/"):
        return True
    # browsers that open the desktop app's internet address (cloudflared may pass its own Host header)
    from netutil import via_tunnel
    return via_tunnel(request) and parsed.scheme == "https" and (
        parsed.hostname or "").endswith((".trycloudflare.com", ".lhr.life", ".localhost.run", ".ngrok-free.dev", ".ngrok-free.app", ".ngrok.app",
                                     ".ngrok.dev", *(settings.REMOTE_HOSTNAMES or ())))


class SecurityMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        rid = request.headers.get("x-request-id") or uuid.uuid4().hex[:16]
        if not rid.replace("-", "").isalnum() or len(rid) > 64:
            rid = uuid.uuid4().hex[:16]
        token = request_id_var.set(rid)
        mode_token = token_mode_var.set(request.headers.get("x-auth-mode", "").lower() == "token")
        t0 = time.perf_counter()
        try:
            path = request.url.path
            # 0. desktop "phones on my Wi-Fi" mode: only private-network and loopback addresses may connect
            if settings.LAN_ONLY and not _private(request.client.host if request.client else ""):
                return JSONResponse(error_body(403, "lan_only", "This SkinFair server only accepts devices on the same "
                                               "network."), status_code=403)
            # 0b. admin panel network lock: /api/admin/... only from this computer or the clinic's networks
            if path.startswith(f"{settings.API_PREFIX}/admin"):
                import netutil
                from services import admin_network
                from services.settings_service import get as get_setting
                if not admin_network.allowed(netutil.real_ip(request), get_setting("admin_network")):
                    return JSONResponse(error_body(403, "admin_network", "The admin panel can only be opened from this "
                                                   "computer or the clinic's network."), status_code=403)
            # 1. HTTPS only (behind Render/Railway/Nginx run uvicorn with --proxy-headers so the scheme is right)
            if settings.FORCE_HTTPS and request.url.scheme == "http" and not path.startswith(f"{settings.API_PREFIX}/health"):
                return RedirectResponse(str(request.url.replace(scheme="https")), status_code=308)
            # 2. Origin check + CSRF double-submit for cookie-authenticated state-changing requests
            if request.method in UNSAFE and path.startswith(settings.API_PREFIX):
                origin = request.headers.get("origin")
                if origin and not _allowed_origin(origin, request):
                    return JSONResponse(error_body(403, "bad_origin", "Cross-origin request blocked"), status_code=403)
                uses_cookie = "authorization" not in request.headers and (
                    "sf_access" in request.cookies or "sf_refresh" in request.cookies)
                if uses_cookie and path not in CSRF_EXEMPT:
                    sent, cookie = request.headers.get("x-csrf-token", ""), request.cookies.get("sf_csrf", "")
                    if not cookie or not secrets.compare_digest(sent, cookie):
                        return JSONResponse(error_body(403, "csrf_failed", "Security token missing or invalid. Reload the "
                                                       "page and try again."), status_code=403)
            response = await call_next(request)
        finally:
            request_id_var.reset(token)
            token_mode_var.reset(mode_token)
        ms = (time.perf_counter() - t0) * 1000
        h = response.headers
        h["X-Request-ID"] = rid
        h["X-Process-Time-ms"] = f"{ms:.0f}"
        h.setdefault("X-Content-Type-Options", "nosniff")
        h.setdefault("X-Frame-Options", "SAMEORIGIN")
        h.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        h.setdefault("Permissions-Policy", "camera=(self), geolocation=(self), microphone=(), payment=(), usb=()")
        h.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        # pictures (analyses, heatmaps, avatars, condition gallery) may be shown by the Android app, whose pages
        # live on another address; their file names are random. Everything else stays same-origin.
        h.setdefault("Cross-Origin-Resource-Policy",
                     "cross-origin" if path.startswith(("/static/", "/gallery/")) else "same-origin")
        h.setdefault("Content-Security-Policy", DOCS_CSP if path in ("/docs", "/redoc") else CSP)
        if settings.FORCE_HTTPS or request.url.scheme == "https":
            h["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload"
        if path.startswith(settings.API_PREFIX):
            path = _safe_path(path)
            h.setdefault("Cache-Control", "no-store")
            try:
                from services import monitor_service
                monitor_service.record_request(response.status_code, ms, path)
            except Exception:  # noqa: BLE001 - monitoring must never break a request
                pass
            token = request_id_var.set(rid)
            access_log.info("%s %s -> %s (%.0f ms)", request.method, path, response.status_code, ms,
                            extra={"method": request.method, "path": path, "status": response.status_code,
                                   "ms": round(ms), "ip": real_ip(request) or None})
            request_id_var.reset(token)
        return response
