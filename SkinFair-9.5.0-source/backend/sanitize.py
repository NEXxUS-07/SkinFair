"""Input sanitising for free-text fields.

React escapes everything it renders, and all database access goes through SQLAlchemy bound parameters
(no string-built SQL), so these helpers are defence in depth: they strip HTML tags, script-ish URLs and
control characters from text that is stored and later shown to other users or put into e-mails/PDFs.
"""
from __future__ import annotations

import re
import unicodedata

_TAG = re.compile(r"<[^>]{0,500}>")
_JS_URL = re.compile(r"(?i)\b(javascript|vbscript|data)\s*:")
_WS = re.compile(r"[ \t\f\v]+")


def clean_text(value: str | None, max_len: int | None = None, multiline: bool = False) -> str | None:
    if value is None:
        return None
    v = unicodedata.normalize("NFKC", value)
    v = "".join(ch for ch in v if ch in "\n\t" or unicodedata.category(ch)[0] != "C")  # drop control chars
    v = _TAG.sub("", v)
    v = _JS_URL.sub("", v).replace("<", "").replace(">", "")
    v = "\n".join(_WS.sub(" ", line).strip() for line in v.split("\n")) if multiline else _WS.sub(" ", v.replace("\n", " "))
    v = v.strip()
    return v[:max_len] if max_len else v


_REF = re.compile(r"[^A-Za-z0-9 _.\-/#]")


def clean_ref(value: str | None, max_len: int = 64) -> str | None:
    """Identifiers such as patient IDs: letters, digits and a few separators only."""
    if value is None:
        return None
    v = _REF.sub("", value).strip()
    return v[:max_len] or None
