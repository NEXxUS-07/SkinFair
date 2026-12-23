"""10.0 payments: paid consultations and plans, through Razorpay (India: UPI, cards, net banking, wallets) or Stripe
(cards worldwide), or a built-in test gateway for trying the flow.

Safety rules:
- Amounts and descriptions come from the server's own settings, never from the app.
- The person pays on the gateway's own hosted page (opened in the browser); the app never sees card details.
- "Paid" is set only after this server asks the gateway itself (no webhook needed, so it works on a computer with no
  public address). Confirming twice changes nothing (idempotent).
- Keys are stored encrypted (services/crypto.py). Payments stay off until an administrator turns them on.
"""
from __future__ import annotations

import logging
import uuid
from datetime import timedelta

import httpx
from sqlalchemy.orm import Session

from models.db_models import PaymentOrder, Subscription, User
from services import crypto, settings_service
from services.auth_service import now

log = logging.getLogger("skinfair.payments")
RZP = "https://api.razorpay.com/v1"
STRIPE = "https://api.stripe.com/v1"
TIMEOUT = 20

DEFAULT = {"enabled": False, "gateway": "test", "currency": "INR", "consult_fee_minor": 49900,
           "plans": [
               {"key": "plus_month", "name": "SkinFair Plus (1 month)", "price_minor": 19900, "days": 30,
                "features": ["Priority doctor review", "Unlimited face and product checks", "Monthly skin report"]},
               {"key": "plus_year", "name": "SkinFair Plus (1 year)", "price_minor": 199900, "days": 365,
                "features": ["Everything in Plus", "2 months free"]},
               {"key": "clinic_month", "name": "Clinic plan (1 month)", "price_minor": 299900, "days": 30,
                "features": ["Clinic staff accounts", "Patient records and PDF reports", "Payments for consultations"]},
           ],
           "razorpay_key_id": "", "razorpay_secret_enc": None, "stripe_secret_enc": None}


class PaymentError(Exception):
    """Shown to the person (no secrets inside)."""


def config() -> dict:
    c = {**DEFAULT, **settings_service.get("payments")}
    c["plans"] = c.get("plans") or DEFAULT["plans"]
    return c


def public_config() -> dict:
    c = config()
    return {"enabled": bool(c["enabled"]) and ready(c), "gateway": c["gateway"], "currency": c["currency"],
            "consult_fee_minor": int(c["consult_fee_minor"]), "plans": c["plans"], "test_mode": c["gateway"] == "test"}


def admin_config() -> dict:
    c = config()
    return {**public_config(), "enabled_setting": bool(c["enabled"]), "razorpay_key_id": c["razorpay_key_id"],
            "razorpay_secret_set": bool(c.get("razorpay_secret_enc")), "stripe_secret_set": bool(c.get("stripe_secret_enc")),
            "ready": ready(c), "panderm_off": commercial()}


def ready(c: dict | None = None) -> bool:
    c = c or config()
    if c["gateway"] == "test":
        return True
    if c["gateway"] == "razorpay":
        return bool(c.get("razorpay_key_id") and c.get("razorpay_secret_enc"))
    if c["gateway"] == "stripe":
        return bool(c.get("stripe_secret_enc"))
    return False


def commercial() -> bool:
    """Real money is being taken (a live gateway is on)."""
    c = config()
    return bool(c["enabled"]) and c["gateway"] in ("razorpay", "stripe") and ready(c)


def save_admin(db: Session, body: dict, actor: str) -> dict:
    c = {k: v for k, v in config().items()}
    for k in ("enabled", "gateway", "currency", "consult_fee_minor", "plans", "razorpay_key_id"):
        if k in body and body[k] is not None:
            c[k] = body[k]
    if body.get("razorpay_key_secret"):
        c["razorpay_secret_enc"] = crypto.encrypt(body["razorpay_key_secret"].strip(), "payments")
    if body.get("stripe_secret_key"):
        c["stripe_secret_enc"] = crypto.encrypt(body["stripe_secret_key"].strip(), "payments")
    if body.get("clear_keys"):
        c["razorpay_secret_enc"] = c["stripe_secret_enc"] = None
    settings_service.set_value(db, "payments", c, actor)
    return admin_config()


# ---------------------------------------------------------------- gateways
def _rzp_auth(c):
    return (c["razorpay_key_id"], crypto.decrypt(c["razorpay_secret_enc"], "payments") or "")


def _stripe_auth(c):
    return {"Authorization": f"Bearer {crypto.decrypt(c['stripe_secret_enc'], 'payments') or ''}"}


def _call(method: str, url: str, **kw) -> dict:
    try:
        r = httpx.request(method, url, timeout=TIMEOUT, **kw)
    except httpx.HTTPError as e:
        raise PaymentError("Could not reach the payment service. Check the internet connection and try again.") from e
    if r.status_code >= 400:
        log.warning("gateway %s %s -> %s %s", method, url.split("?")[0], r.status_code, r.text[:300])
        raise PaymentError("The payment service refused the request. An administrator should check the payment keys.")
    return r.json()


def check_keys() -> dict:
    """10.3: ask the gateway whether the saved keys work (no order is made, nothing is charged)."""
    c = config()
    if c["gateway"] == "test":
        return {"ok": True, "message": "Test mode needs no keys."}
    if not ready(c):
        return {"ok": False, "message": "Add the keys first, then save."}
    try:
        if c["gateway"] == "razorpay":
            _call("GET", f"{RZP}/payment_links?count=1", auth=_rzp_auth(c))
            live = str(c["razorpay_key_id"]).startswith("rzp_live_")
        else:
            _call("GET", f"{STRIPE}/balance", headers=_stripe_auth(c))
            live = "_live_" in (crypto.decrypt(c["stripe_secret_enc"], "payments") or "")
    except PaymentError as e:
        return {"ok": False, "message": str(e)}
    return {"ok": True, "live": live, "message": "Keys work. " + ("Real payments will be taken." if live else "These are TEST keys: no real money moves.")}


def _create_at_gateway(c: dict, o: PaymentOrder, user: User, return_url: str) -> None:
    if o.gateway == "razorpay":
        d = _call("POST", f"{RZP}/payment_links", auth=_rzp_auth(c), json={
            "amount": o.amount_minor, "currency": o.currency, "accept_partial": False, "description": o.description[:2048],
            "reference_id": str(o.id), "customer": {"name": user.full_name[:50], "email": user.email},
            "notify": {"sms": False, "email": False}, "reminder_enable": False,
            "callback_url": return_url, "callback_method": "get"})
        o.gateway_order_id, o.checkout_url = d["id"], d.get("short_url")
    elif o.gateway == "stripe":
        d = _call("POST", f"{STRIPE}/checkout/sessions", headers=_stripe_auth(c), data={
            "mode": "payment", "client_reference_id": str(o.id), "customer_email": user.email,
            "line_items[0][quantity]": 1, "line_items[0][price_data][currency]": o.currency.lower(),
            "line_items[0][price_data][unit_amount]": o.amount_minor,
            "line_items[0][price_data][product_data][name]": o.description[:200],
            "success_url": return_url, "cancel_url": return_url})
        o.gateway_order_id, o.checkout_url = d["id"], d.get("url")
    else:   # test gateway: a page in the app that simulates paying
        o.gateway_order_id, o.checkout_url = f"test_{o.id.hex}", f"/pay/test/{o.id}"


def _status_at_gateway(c: dict, o: PaymentOrder) -> tuple[str, str | None]:
    """('paid' | 'created' | 'failed' | 'expired', payment id)."""
    if o.gateway == "razorpay":
        d = _call("GET", f"{RZP}/payment_links/{o.gateway_order_id}", auth=_rzp_auth(c))
        st = d.get("status")
        pays = [p for p in (d.get("payments") or []) if p.get("status") == "captured"]
        if st == "paid" and int(d.get("amount_paid") or 0) >= o.amount_minor:
            return "paid", (pays[0].get("payment_id") if pays else None)
        return {"expired": "expired", "cancelled": "failed"}.get(st, "created"), None
    if o.gateway == "stripe":
        d = _call("GET", f"{STRIPE}/checkout/sessions/{o.gateway_order_id}", headers=_stripe_auth(c))
        if d.get("payment_status") == "paid" and int(d.get("amount_total") or 0) >= o.amount_minor:
            return "paid", d.get("payment_intent") if isinstance(d.get("payment_intent"), str) else None
        return ("expired" if d.get("status") == "expired" else "created"), None
    return o.status, o.gateway_payment_id


# ---------------------------------------------------------------- orders
def create_order(db: Session, user: User, purpose: str, ref: str | None, return_url: str) -> PaymentOrder:
    c = config()
    if not (c["enabled"] and ready(c)):
        raise PaymentError("Payments are not switched on.")
    if purpose == "plan":
        plan = next((p for p in c["plans"] if p["key"] == ref), None)
        if plan is None:
            raise PaymentError("Unknown plan.")
        amount, desc = int(plan["price_minor"]), plan["name"]
    elif purpose == "consult":
        amount, desc = int(c["consult_fee_minor"]), "Doctor consultation"
        if ref:
            from models.db_models import Appointment
            try:
                a = db.get(Appointment, uuid.UUID(ref))
            except ValueError:
                a = None
            if a is None or a.patient_id != user.id:
                raise PaymentError("Appointment not found.")
            desc = f"Doctor consultation ({a.scheduled_at:%d %b %Y})"
            done = db.query(PaymentOrder).filter(PaymentOrder.ref == ref, PaymentOrder.status == "paid").first()
            if done:
                raise PaymentError("This consultation is already paid.")
    else:
        raise PaymentError("Unknown payment.")
    if amount <= 0:
        raise PaymentError("Nothing to pay.")
    o = PaymentOrder(user_id=user.id, purpose=purpose, ref=ref, description=desc, amount_minor=amount,
                     currency=c["currency"].upper(), gateway=c["gateway"], status="created")
    db.add(o)
    db.flush()
    _create_at_gateway(c, o, user, return_url.replace("{id}", str(o.id)))
    db.commit()
    return o


def refresh(db: Session, o: PaymentOrder) -> PaymentOrder:
    """Ask the gateway and apply the result once."""
    if o.status != "created":
        return o
    st, pid = _status_at_gateway(config(), o)
    if st == "paid":
        _mark_paid(db, o, pid)
    elif st in ("failed", "expired"):
        o.status = st
        db.commit()
    return o


def test_pay(db: Session, o: PaymentOrder) -> PaymentOrder:
    if o.gateway != "test":
        raise PaymentError("Not a test payment.")
    if o.status == "created":
        _mark_paid(db, o, f"testpay_{uuid.uuid4().hex[:12]}")
    return o


def _mark_paid(db: Session, o: PaymentOrder, pid: str | None) -> None:
    # idempotent: a row lock is not needed in SQLite; the status check + single commit keeps it single-shot
    fresh = db.query(PaymentOrder).filter(PaymentOrder.id == o.id, PaymentOrder.status == "created").update(
        {"status": "paid", "paid_at": now(), "gateway_payment_id": pid}, synchronize_session=False)
    if not fresh:
        db.refresh(o)
        return
    if o.purpose == "plan":
        plan = next((p for p in config()["plans"] if p["key"] == o.ref), None)
        days = int(plan["days"]) if plan else 30
        cur = db.query(Subscription).filter(Subscription.user_id == o.user_id, Subscription.ends_at > now()) \
            .order_by(Subscription.ends_at.desc()).first()
        start = cur.ends_at if cur else now()
        db.add(Subscription(user_id=o.user_id, plan=o.ref or "plan", order_id=o.id, started_at=now(), ends_at=start + timedelta(days=days)))
    db.commit()
    db.refresh(o)
    log.info("payment %s paid (%s %s %s)", o.id, o.gateway, o.amount_minor, o.currency)


def out(o: PaymentOrder) -> dict:
    return {"id": str(o.id), "purpose": o.purpose, "ref": o.ref, "description": o.description, "amount_minor": o.amount_minor,
            "currency": o.currency, "gateway": o.gateway, "status": o.status, "checkout_url": o.checkout_url,
            "created_at": o.created_at, "paid_at": o.paid_at, "user_id": str(o.user_id), "payment_id": o.gateway_payment_id}


def active_plan(db: Session, user: User) -> dict | None:
    s = db.query(Subscription).filter(Subscription.user_id == user.id, Subscription.ends_at > now()) \
        .order_by(Subscription.ends_at.desc()).first()
    if not s:
        return None
    plan = next((p for p in config()["plans"] if p["key"] == s.plan), {"name": s.plan})
    return {"plan": s.plan, "name": plan.get("name"), "ends_at": s.ends_at}
