"""10.0 payments and plans (see services/payment_service.py for the safety rules)."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from limiter import limiter
from models.db_models import PaymentOrder, User
from services import payment_service as pay
from services.audit_service import audit
from services.auth_service import feature_required, get_current_user, require_super_admin

router = APIRouter(prefix="/payments", tags=["payments"])


@router.get("/config")
def public_config(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    return {**pay.public_config(), "active_plan": pay.active_plan(db, user)}


class OrderIn(BaseModel):
    purpose: str = Field(pattern="^(consult|plan)$")
    ref: str | None = Field(None, max_length=64)


@router.post("/orders", status_code=201)
@limiter.limit("20/minute")
def create(body: OrderIn, request: Request, db: Session = Depends(get_db), user: User = Depends(feature_required("payments"))) -> dict:
    origin = request.headers.get("origin") or str(request.base_url).rstrip("/")
    # The phone app's pages are served as https://localhost (capacitor://localhost on iOS); the gateway sends the
    # browser back there after paying, which would be a dead page, so return to this server instead.
    if not origin.startswith(("http://", "https://")) or origin.rstrip("/") in ("https://localhost", "http://localhost"):
        # the server's public address (as in e-mail links) when one is set, else the address the app reached
        public = (settings.PUBLIC_URL or "").rstrip("/")
        origin = public if public and "://localhost" not in public and "://127.0.0.1" not in public else str(request.base_url).rstrip("/")
    try:
        o = pay.create_order(db, user, body.purpose, body.ref, f"{origin}/payments/return/{{id}}")
    except pay.PaymentError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e)) from e
    audit(db, request, "payment.create", user, target_type="payment", target_id=o.id,
          details={"purpose": o.purpose, "amount": o.amount_minor, "currency": o.currency, "gateway": o.gateway})
    return pay.out(o)


def _own(db: Session, oid: uuid.UUID, user: User) -> PaymentOrder:
    o = db.get(PaymentOrder, oid)
    if o is None or (o.user_id != user.id and user.role != "super_admin"):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Payment not found")
    return o


@router.get("/orders/{oid}")
def get_order(oid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    """The app calls this after the person comes back from the payment page: the server asks the gateway."""
    o = _own(db, oid, user)
    before = o.status
    try:
        pay.refresh(db, o)
    except pay.PaymentError as e:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(e)) from e
    if before != o.status:
        audit(db, request, f"payment.{o.status}", user, target_type="payment", target_id=o.id)
    return pay.out(o)


@router.post("/orders/{oid}/test-pay")
@limiter.limit("20/minute")
def test_pay(oid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    o = _own(db, oid, user)
    try:
        pay.test_pay(db, o)
    except pay.PaymentError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e)) from e
    audit(db, request, "payment.test_paid", user, target_type="payment", target_id=o.id)
    return pay.out(o)


@router.get("/orders")
def mine(everyone: bool = False, ref: str | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[dict]:
    q = db.query(PaymentOrder)
    if not (everyone and user.role == "super_admin"):
        q = q.filter(PaymentOrder.user_id == user.id)
    if ref:
        q = q.filter(PaymentOrder.ref == ref)
    return [pay.out(o) for o in q.order_by(PaymentOrder.created_at.desc()).limit(200).all()]


class AdminIn(BaseModel):
    enabled: bool | None = None
    gateway: str | None = Field(None, pattern="^(test|razorpay|stripe)$")
    currency: str | None = Field(None, pattern="^[A-Za-z]{3}$")
    consult_fee_minor: int | None = Field(None, ge=0, le=100_000_000)
    plans: list[dict] | None = Field(None, max_length=12)
    razorpay_key_id: str | None = Field(None, max_length=80)
    razorpay_key_secret: str | None = Field(None, max_length=200)
    stripe_secret_key: str | None = Field(None, max_length=300)
    clear_keys: bool = False


@router.get("/admin")
def admin_get(user: User = Depends(require_super_admin)) -> dict:
    return pay.admin_config()


@router.post("/admin/check")
@limiter.limit("10/minute")
def admin_check(request: Request, user: User = Depends(require_super_admin)) -> dict:
    return pay.check_keys()


@router.put("/admin")
def admin_put(body: AdminIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require_super_admin)) -> dict:
    if body.plans is not None:
        clean = []
        for p in body.plans:
            try:
                clean.append({"key": str(p["key"])[:32], "name": str(p["name"])[:80], "price_minor": max(0, int(p["price_minor"])),
                              "days": max(1, min(3660, int(p["days"]))), "features": [str(f)[:80] for f in (p.get("features") or [])][:8]})
            except (KeyError, ValueError, TypeError) as e:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Each plan needs key, name, price_minor and days") from e
        body.plans = clean
    if body.stripe_secret_key and not body.stripe_secret_key.startswith(("sk_", "rk_")):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A Stripe secret key starts with sk_ (or rk_ for a restricted key)")
    if body.razorpay_key_id and not body.razorpay_key_id.startswith("rzp_"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A Razorpay key id starts with rzp_")
    out = pay.save_admin(db, body.model_dump(exclude_none=True), user.email)
    audit(db, request, "payments.settings", user, details={"enabled": out["enabled_setting"], "gateway": out["gateway"]})
    return out
