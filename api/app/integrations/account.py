"""Signing in with Google, to open the founder's own account on this computer.

Google only says who it is. Nothing from their mail or calendar is asked for here; linking those is a separate step.
The account is a folder of its own next to the others (app/src-tauri/src/server.rs), so two people who share a computer
don't see each other's company in the app. It is not a lock: whoever can open the computer account can read the files.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets as random
import time
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

from . import signin
from .signin import SignInFailed

SECONDS = 600


@dataclass
class _Attempt:
    state: str
    nonce: str
    verifier: str
    redirect: str
    cookie: str
    until: float
    account: dict[str, str] | None = None
    failed: str | None = None


# One at a time: this server belongs to one founder, who pressed the button a moment ago.
_now: dict[str, _Attempt] = {}


def ready() -> bool:
    return all(signin._client(signin.SERVICES["google"]))


def begin(base: str) -> str:
    """A link for the browser. It works once."""
    if not ready():
        raise SignInFailed("Google sign-in isn't set up in this copy of FundaOS yet. You can use it without an account.")
    ticket = random.token_urlsafe(32)
    _now.clear()
    _now[ticket] = _Attempt(random.token_urlsafe(24), random.token_urlsafe(24), random.token_urlsafe(48), f"{base}/account/google/done", random.token_urlsafe(32), time.monotonic() + SECONDS)
    return f"{base}/account/google/start/{ticket}"


def google(ticket: str) -> tuple[str, str] | None:
    """Google's own page, and the cookie that only this browser gets."""
    a = _now.pop(ticket, None)
    if not a or a.until < time.monotonic():
        return None
    _now["going"] = a
    service = signin.SERVICES["google"]
    query = {
        "client_id": signin._client(service)[0], "redirect_uri": a.redirect, "response_type": "code", "scope": "openid email profile",
        "state": a.state, "nonce": a.nonce, "code_challenge": signin._challenge(a.verifier), "code_challenge_method": "S256", "prompt": "select_account",
    }
    return f"{service.authorize}?{urlencode(query)}", a.cookie


def _is(a: str | None, b: str) -> bool:
    return hmac.compare_digest((a or "").encode(), b.encode())


async def finish(cookie: str | None, query: Mapping[str, str]) -> dict[str, str] | None:
    """Who signed in. None when this browser didn't start it."""
    a = _now.get("going")
    if not a or a.account or a.failed or a.until < time.monotonic() or not _is(cookie, a.cookie) or not _is(query.get("state"), a.state):
        return None
    try:
        if query.get("error") or not query.get("code"):
            raise SignInFailed("The Google sign-in was cancelled.")
        a.account = await _who(a, query["code"])
    except SignInFailed as exc:
        a.failed = str(exc)
        raise
    return a.account


async def _who(a: _Attempt, code: str) -> dict[str, str]:
    service = signin.SERVICES["google"]
    client_id, secret = signin._client(service)
    form = {"grant_type": "authorization_code", "code": code, "code_verifier": a.verifier, "redirect_uri": a.redirect, "client_id": client_id, "client_secret": secret}
    data = await signin._exchange(service, form)
    claims: dict[str, Any] = await signin._claims(service, str(data.get("id_token") or ""), client_id, a.nonce)
    if not claims.get("email") or claims.get("email_verified") is False:
        raise SignInFailed("Google didn't share a confirmed email address, so there is no account to open.")
    return {
        "id": hashlib.sha256(f"google:{claims['sub']}".encode()).hexdigest()[:24],  # stays the same when the address changes
        "email": str(claims["email"])[:320],
        "name": " ".join(str(claims.get("name") or "").split())[:200],
    }


def state() -> dict[str, Any]:
    """For the app, which asks every few seconds while the browser is open."""
    a = _now.get("going")
    return {"account": a.account if a else None, "failed": a.failed if a else None}
