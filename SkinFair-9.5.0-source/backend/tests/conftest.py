import os
import sys
import tempfile
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
_TMP = Path(tempfile.gettempdir()) / "skinfair_test"
_TMP.mkdir(exist_ok=True)
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_TMP}/skinfair_test.db")
os.environ["ENV"] = "test"                    # e-mails are delivered synchronously (to the outbox)
os.environ["DATA_DIR"] = str(_TMP)
os.environ["STATIC_DIR"] = str(BACKEND / "static")
os.environ["SMTP_HOST"] = ""
os.environ["MODEL_STORE_URL"] = ""          # no network in tests (the store test sets its own)
os.environ["APPROVE_NEW_PHONES_DEFAULT"] = "0"   # tests of the phone app sign in freely; test_device_approval switches it on
os.environ["AUTOMATION_ENABLED"] = "0"
# the app has no built-in account; tests create a known admin (super admin) on start
os.environ["ADMIN_EMAIL"] = "admin@skinfair.ai"
os.environ["ADMIN_PASSWORD"] = "Admin@123"
os.environ["ADMIN_NAME"] = "Dr. Admin"
os.environ.setdefault("TORCH_THREADS", "2")
os.environ.setdefault("SHAP_SAMPLES", "8")

SAMPLE_DIR = BACKEND / "tests" / "assets"


@pytest.fixture(scope="session")
def sample_image() -> Path:
    img = SAMPLE_DIR / "mel_sample.jpg"  # a dermoscopic image (other assets test the screening gate)
    if not img.exists():
        pytest.skip("no sample images in tests/assets")
    return img


@pytest.fixture(scope="session")
def client():
    db = Path(os.environ["DATABASE_URL"].replace("sqlite:///", ""))
    if db.exists():
        db.unlink()
    import shutil

    shutil.rmtree(_TMP / "outbox", ignore_errors=True)
    from fastapi.testclient import TestClient

    from limiter import limiter
    from main import app

    limiter.enabled = False  # rate limits have their own test
    with TestClient(app, base_url="http://localhost") as c:
        from services.ml_service import MLService
        assert c.get("/api/auth/me").status_code == 401   # the server answers before the models have loaded
        MLService.instance().wait_ready()
        yield c


@pytest.fixture(scope="session")
def auth(client):
    """Bearer token (API-client flow); cookie-flow tests use their own client."""
    r = client.post("/api/auth/token", json={"email": "admin@skinfair.ai", "password": "Admin@123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}
