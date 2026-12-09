"""Mole map: a re-photo reminder per spot is due when the last photo is older than its interval; told once."""
from datetime import datetime, timedelta, timezone

from tests.test_auth import csrf
from tests.test_review_share_passkeys import _prediction
from tests.test_superadmin import super_browser


def test_spot_reminders(client, sample_image):
    sa = super_browser()
    _prediction(sa, sample_image)
    r = sa.put("/api/spot-reminders", json={"patient_ref": "PT-9", "site": "unspecified", "every_days": 30}, headers=csrf(sa))
    assert r.status_code == 200, r.text
    assert r.json()["due"] is False
    assert sa.put("/api/spot-reminders", json={"patient_ref": "NOBODY", "site": "back", "every_days": 30},
                  headers=csrf(sa)).status_code == 404

    from database import SessionLocal
    from models.db_models import Prediction
    from services import spot_reminders
    with SessionLocal() as db:
        for x in db.query(Prediction).filter(Prediction.patient_ref == "PT-9").all():
            x.created_at = datetime.now(timezone.utc) - timedelta(days=40)
        db.commit()
    assert sa.get("/api/spot-reminders", params={"patient_ref": "PT-9"}).json()[0]["due"] is True
    with SessionLocal() as db:
        first = spot_reminders.run(db)[1]["sent"]
        again = spot_reminders.run(db)[1]["sent"]
    assert first >= 1 and again == 0

    assert sa.put("/api/spot-reminders", json={"patient_ref": "PT-9", "site": "unspecified", "every_days": 0},
                  headers=csrf(sa)).json()["every_days"] == 0
    assert sa.get("/api/spot-reminders", params={"patient_ref": "PT-9"}).json() == []
