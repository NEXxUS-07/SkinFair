"""Several clinics on one server. Every account belongs to a clinic; admins and doctors only see patients, cases,
doctors and accounts of their own clinic. The super admin sees and manages all clinics.

A single-clinic installation never notices: everyone is in "Main clinic". New accounts join the clinic of the admin
who creates them, or the default (first) clinic when people sign themselves up.
"""
from __future__ import annotations

from sqlalchemy import event, select
from sqlalchemy.orm import Session

from models.db_models import Clinic, User


def default_clinic(db: Session) -> Clinic:
    c = db.query(Clinic).order_by(Clinic.created_at).first()
    if c is None:
        c = Clinic(name="Main clinic")
        db.add(c)
        db.commit()
    return c


def ensure(db: Session) -> None:
    """At start-up: there is always a clinic, and with a single clinic every account belongs to it."""
    c = default_clinic(db)
    if db.query(Clinic).count() == 1:
        db.query(User).filter(User.clinic_id.is_(None)).update({User.clinic_id: c.id}, synchronize_session=False)
        db.commit()


@event.listens_for(User, "before_insert")
def _join_default_clinic(mapper, connection, target: User) -> None:   # noqa: ARG001
    if target.clinic_id is None:
        cid = connection.execute(select(Clinic.id).order_by(Clinic.created_at).limit(1)).scalar()
        if cid is not None:
            target.clinic_id = cid


def is_global(user: User) -> bool:
    return user.role == "super_admin"


def clinic_user_ids(user: User):
    """SQL subquery: ids of the accounts in the user's clinic."""
    return select(User.id).where(User.clinic_id == user.clinic_id)


def same_clinic(q, user: User, column=User.clinic_id):
    """Limit a User query (or any query with a clinic column) to the user's clinic, unless super admin."""
    return q if is_global(user) else q.filter(column == user.clinic_id)
