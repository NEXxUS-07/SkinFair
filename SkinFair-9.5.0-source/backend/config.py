"""Application settings (read from environment / .env)."""
from __future__ import annotations

import secrets
from functools import lru_cache
from pathlib import Path

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent
ROOT_DIR = BACKEND_DIR.parent
APP_ORIGINS = ["http://localhost", "https://localhost", "capacitor://localhost"]
PLACEHOLDER_SECRETS = {"", "change-me-in-production-please-32+chars", "replace-with-a-long-random-string-at-least-32-chars"}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(ROOT_DIR / ".env", BACKEND_DIR / ".env"), extra="ignore")

    APP_NAME: str = "SkinFair"
    APP_VERSION: str = "10.3.0"
    API_PREFIX: str = "/api"
    ENV: str = "development"                       # development | production | test
    # Public URL of the web app, used in e-mail links (verify, reset) and the OAuth redirect
    PUBLIC_URL: str = "http://localhost:8000"
    # 9.10 online model store: a catalogue JSON on the web, listed for super admins next to the built-in one
    # ("" turns it off). Checked once a day for newer model versions.
    # e.g. https://github.com/NEXxUS-07/SkinFair/releases/download/model-store/catalog.json once that release exists
    MODEL_STORE_URL: str = ""
    # 9.11 appointment booking: patients pick a free slot. Clinic hours in the clinic's own time zone.
    CLINIC_TZ: str = "Asia/Kolkata"
    BOOKING_HOURS: str = "09:00-17:00"
    BOOKING_SLOT_MIN: int = 30
    BOOKING_DAYS: str = "0,1,2,3,4,5"          # Monday=0 ... Sunday=6
    # Writable folder for the SQLite DB, uploads, e-mail outbox and backups (the desktop app points it at
    # the user's app-data folder). SQLite works out of the box; docker-compose sets a PostgreSQL URL.
    DATA_DIR: Path = BACKEND_DIR
    DATABASE_URL: str = ""

    SECRET_KEY: str = ""
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 14
    SESSION_MAX_DAYS: int = 60           # 10.2: a browser sign-in ends after this long even when used every day
    APP_SESSION_MAX_DAYS: int = 365      # the phone app: sign in again once a year
    APP_REFRESH_TOKEN_EXPIRE_DAYS: int = 90   # the phone app stays signed in while it is used at least every 90 days
    APPROVE_NEW_PHONES_DEFAULT: bool = True   # new phones wait for an administrator (Admin → Phones & connections)
    VERIFY_TOKEN_EXPIRE_HOURS: int = 24
    RESET_TOKEN_EXPIRE_MINUTES: int = 15
    REQUIRE_EMAIL_VERIFICATION: bool = True
    # "auto": require verification only while an SMTP server is configured (desktop app default)
    EMAIL_VERIFICATION_MODE: str = ""
    LOCKOUT_THRESHOLD: int = 5
    LOCKOUT_MINUTES: int = 15
    COOKIE_SECURE: bool | None = None              # default: on when PUBLIC_URL is https
    COOKIE_DOMAIN: str | None = None
    # optional admin created on first start (servers); when empty, the first person to open the app creates the
    # first account ("Create the first account" screen) and becomes super admin. There is no demo account.
    ADMIN_EMAIL: str = ""
    ADMIN_PASSWORD: str = ""
    ADMIN_NAME: str = "Admin"
    # optional super-admin created on first start (full access to the /admin console)
    SUPER_ADMIN_EMAIL: str = ""
    SUPER_ADMIN_PASSWORD: str = ""
    SUPER_ADMIN_NAME: str = "Super Admin"

    # e-mail (SMTP). Without SMTP_HOST, e-mails are written to DATA_DIR/outbox and logged (dev mode).
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_SECURITY: str = "starttls"                # starttls | ssl | none
    MAIL_FROM: str = "SkinFair <no-reply@skinfair.local>"

    # optional "Sign in with Google"
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""

    # transport security
    FORCE_HTTPS: bool = False                      # redirect http -> https and send HSTS
    TRUSTED_HOSTS: list[str] = ["*"]
    CORS_ORIGINS: list[str] = ["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173"]
    APK_PATH: str = ""                             # Android app offered on /get-app (the desktop app sets it)
    REMOTE_ACCESS: bool = False                    # desktop "connect from anywhere" (Cloudflare tunnel) is on
    REMOTE_HOSTNAMES: list[str] = []               # permanent tunnel host names (named Cloudflare tunnel)
    LAN_ONLY: bool = False                         # desktop "phones on my Wi-Fi": refuse non-private addresses

    ML_DIR: Path = ROOT_DIR / "ml"
    MODELS_DIR: Path = ROOT_DIR / "models"
    RESULTS_DIR: Path = ROOT_DIR / "results"
    STATIC_DIR: Path | None = None
    FRONTEND_DIST: Path = ROOT_DIR / "frontend" / "dist"

    CLASSIFIER_CKPT: str = "best_model.pth"
    DIFFUSION_CKPT: str = "diffusion_checkpoint.pth"
    MODEL_VERSION: str = "convnext-dinov2-v910"
    TORCH_THREADS: int = 4
    SHAP_SAMPLES: int = 24
    MAX_UPLOAD_MB: int = 10
    # load the AI models in the background so the app answers within a second or two of starting
    MODEL_LOAD_BACKGROUND: bool = True
    MAX_GENERATE: int = 16

    RATE_LIMIT_PREDICT: str = "120/minute"   # per signed-in user (limiter.rate_key)
    RATE_LIMIT_GENERATE: str = "10/minute"
    RATE_LIMIT_AUTH: str = "10/minute"
    CELERY_BROKER_URL: str = "redis://redis:6379/0"

    # built-in automation scheduler
    AUTOMATION_ENABLED: bool = True
    AUTOMATION_TICK_SECONDS: int = 60
    FOLLOW_UP_DAYS: int = 30
    UPLOAD_RETENTION_DAYS: int = 90
    BACKUP_KEEP: int = 7

    @model_validator(mode="after")
    def _derive(self) -> Settings:
        self.DATA_DIR = Path(self.DATA_DIR)
        self.DATA_DIR.mkdir(parents=True, exist_ok=True)
        if not self.DATABASE_URL:
            self.DATABASE_URL = f"sqlite:///{self.DATA_DIR / 'skinfair.db'}"
        if self.STATIC_DIR is None:
            self.STATIC_DIR = BACKEND_DIR / "static" if self.DATA_DIR == BACKEND_DIR else self.DATA_DIR / "static"
        if self.COOKIE_SECURE is None:
            self.COOKIE_SECURE = self.PUBLIC_URL.startswith("https://")
        if self.SECRET_KEY in PLACEHOLDER_SECRETS or len(self.SECRET_KEY) < 32:
            if self.ENV == "production":
                raise ValueError("SECRET_KEY must be set to a random string of at least 32 characters in production")
            # development / desktop: generate once per install and keep it next to the database
            f = self.DATA_DIR / ".secret_key"
            if not f.exists():
                f.write_text(secrets.token_urlsafe(48))
                f.chmod(0o600)
            self.SECRET_KEY = f.read_text().strip()
        return self

    @property
    def allowed_origins(self) -> list[str]:
        """CORS_ORIGINS plus the Android app, whose pages come from http://localhost (Capacitor). The app signs in
        with tokens, not cookies, and cookies are SameSite=Strict, so this adds no cookie access."""
        return [*self.CORS_ORIGINS, *[o for o in APP_ORIGINS if o not in self.CORS_ORIGINS]]

    @property
    def is_production(self) -> bool:
        return self.ENV == "production"

    @property
    def outbox_dir(self) -> Path:
        return self.DATA_DIR / "outbox"

    @property
    def backup_dir(self) -> Path:
        return self.DATA_DIR / "backups"

    @property
    def smtp_configured(self) -> bool:
        """.env only; the effective state (incl. admin Mail settings) is email_service.is_configured()."""
        return bool(self.SMTP_HOST)

    @property
    def google_enabled(self) -> bool:
        return bool(self.GOOGLE_CLIENT_ID and self.GOOGLE_CLIENT_SECRET)


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
for sub in ("uploads", "explanations", "generated", "avatars"):
    (settings.STATIC_DIR / sub).mkdir(parents=True, exist_ok=True)
