"""The address of the person making a request.

Normally that is the TCP peer. With "connect from anywhere" switched on in the desktop app, internet requests
arrive through cloudflared running on the same computer, so the peer is 127.0.0.1; Cloudflare then passes the
visitor's real address in CF-Connecting-IP. That header is trusted only in that mode and only from loopback,
so it cannot be forged by someone on the network.
"""
from __future__ import annotations

from starlette.requests import Request

from config import settings

LOOPBACK = ("127.0.0.1", "::1")


def via_tunnel(request: Request) -> bool:
    peer = request.client.host if request.client else ""
    return bool(settings.REMOTE_ACCESS and peer in LOOPBACK and request.headers.get("cf-connecting-ip"))


def real_ip(request: Request) -> str:
    if via_tunnel(request):
        return request.headers["cf-connecting-ip"].strip()[:64]
    return request.client.host if request.client else ""
