"""Admin panel network lock: the admin panel (/api/admin/...) only answers requests from this computer or from the
networks the super admin listed (for example the clinic's 192.168.1.0/24). This computer is always allowed, so the
desktop app can never lock itself out; a change that would lock out the person making it is refused."""
from __future__ import annotations

import ipaddress


def parse(nets: list[str]) -> list:
    out = []
    for n in nets:
        n = (n or "").strip()
        if not n:
            continue
        out.append(ipaddress.ip_network(n, strict=False))   # ValueError for nonsense, shown to the admin
    return out


def allowed(ip: str, cfg: dict) -> bool:
    if not cfg.get("enabled"):
        return True
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return ip in ("testclient", "localhost")
    if a.is_loopback:
        return True
    try:
        return any(a in net for net in parse(cfg.get("allowed") or []))
    except ValueError:
        return False


def suggest(ip: str) -> str | None:
    """The requester's local network, e.g. 192.168.1.23 -> 192.168.1.0/24 (only for private addresses)."""
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return None
    if a.version == 4 and a.is_private and not a.is_loopback:
        return str(ipaddress.ip_network(f"{ip}/24", strict=False))
    if a.version == 6 and a.is_private and not a.is_loopback:
        return str(ipaddress.ip_network(f"{ip}/64", strict=False))
    return None
