from slowapi import Limiter

from netutil import real_ip


def rate_key(request) -> str:
    """Who a rate limit counts: the signed-in user (by account), else the visitor's address.

    Counting by address alone made everyone behind one address share a single limit: all phones that come in over
    the desktop app's internet link (and the desktop window itself) arrive from this computer's own address, so a
    busy clinic used up the analysis limit together and every analysis then failed until the app was restarted.
    """
    from fastapi.security.utils import get_authorization_scheme_param
    scheme, token = get_authorization_scheme_param(request.headers.get("authorization"))
    token = token if scheme.lower() == "bearer" and token else request.cookies.get("sf_access")
    if token:
        try:
            from services.auth_service import _decode
            return f"user:{_decode(token)['sub']}"
        except Exception:  # noqa: BLE001 - an expired or invalid token counts by address
            pass
    return real_ip(request)


# 10.2: every API route also has a generous overall cap per account / address (stops scripted floods);
# sensitive routes keep their own, much lower limits
limiter = Limiter(key_func=rate_key, default_limits=["900/minute"])
