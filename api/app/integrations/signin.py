"""Signing in where there is no MCP server to do it for us: ChatGPT, OpenRouter, Google, GitHub, Slack and HubSpot.

All of them send the founder to their own page and come back with a code, which is exchanged with PKCE where they take
it. They differ in who FundaOS is to them:

- ChatGPT and OpenRouter let any app start, so nothing has to be set up.
- Google, GitHub, Slack and HubSpot want the app registered first. Whoever runs FundaOS sets the client ID and secret
  (config.py). Until then the app asks for a key instead.

The way from the app to the browser and back (a ticket that works once, then a cookie) is app_oauth.py's.
Nothing here logs an address, a code or a token.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import re
import secrets as random
import time
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlencode, urlsplit

import httpx
import jwt

from ..config import get_settings
from ..db import SessionLocal
from ..services import secrets
from . import app_oauth
from .app_oauth import Ticket

LOOPBACK = ("127.0.0.1", "localhost", "::1")
REFRESH_EARLY = 300  # seconds before a token ends
CHATGPT_PLAN = "chatgpt.tokens.use.direct"


@dataclass(frozen=True)
class Service:
    id: str
    name: str
    authorize: str
    token: str
    scopes: str = ""
    # What each app of this service needs. Google lets people untick parts, so what they allowed is checked.
    apps: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    params: tuple[tuple[str, str], ...] = ()
    revoke: str = ""
    registered: bool = False  # needs <ID>_CLIENT_ID and <ID>_CLIENT_SECRET
    where: str = "any"  # "loopback": only on the founder's own computer. "https": only on a server
    mark: str = ""  # its logo, when that isn't named after the id
    issuer: str = ""
    pkce: bool = True


GOOGLE = "https://www.googleapis.com/auth"
SERVICES: dict[str, Service] = {
    "openai": Service(
        "openai", "ChatGPT", "https://auth.openai.com/api/accounts/authorize", "https://auth.openai.com/api/accounts/oauth/token",
        scopes=f"openid profile email offline_access resource.invoke {CHATGPT_PLAN}",
        params=(("resource", "https://api.openai.com/v1"),), where="loopback", issuer="https://auth.openai.com",
    ),
    "openrouter": Service("openrouter", "OpenRouter", "https://openrouter.ai/auth", "https://openrouter.ai/api/v1/auth/keys"),
    "google": Service(
        "google", "Google", "https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token",
        scopes=f"openid email {GOOGLE}/gmail.readonly {GOOGLE}/gmail.send {GOOGLE}/calendar.readonly",
        apps={"gmail": (f"{GOOGLE}/gmail.readonly", f"{GOOGLE}/gmail.send"), "calendar": (f"{GOOGLE}/calendar.readonly",)},
        params=(("access_type", "offline"), ("prompt", "consent")),  # Google only gives a refresh token with these
        revoke="https://oauth2.googleapis.com/revoke", registered=True, mark="google-g", issuer="https://accounts.google.com",
    ),
    # A GitHub App has its permissions in its own settings, so no scope is asked for.
    "github": Service("github", "GitHub", "https://github.com/login/oauth/authorize", "https://github.com/login/oauth/access_token", apps={"github": ()}, registered=True),
    # Slack takes PKCE only from apps without a secret, and those can't have a bot. HubSpot doesn't document it.
    "slack": Service(
        "slack", "Slack", "https://slack.com/oauth/v2/authorize", "https://slack.com/api/oauth.v2.access",
        scopes="channels:read,channels:history", apps={"slack": ()}, registered=True, where="https", pkce=False,
    ),
    "hubspot": Service(
        "hubspot", "HubSpot", "https://app.hubspot.com/oauth/authorize", "https://api.hubapi.com/oauth/2026-03/token",
        scopes="oauth crm.objects.contacts.read crm.objects.deals.read", apps={"hubspot": ()}, registered=True, where="https", pkce=False,
    ),
}
SERVICE_OF = {app: s.id for s in SERVICES.values() for app in s.apps}


class SignInFailed(RuntimeError):
    """Says what to tell the founder."""


def _client(service: Service) -> tuple[str, str]:
    s = get_settings()
    return (getattr(s, f"{service.id}_client_id", None) or "", getattr(s, f"{service.id}_client_secret", None) or "") if service.registered else ("", "")


def browser_base(base: str) -> str:
    """Where the browser comes back to. ChatGPT takes 127.0.0.1 and not localhost, and the cookie has to stay on one name."""
    at = urlsplit(base)
    if at.hostname not in LOOPBACK:
        return base.rstrip("/")
    return f"{at.scheme}://127.0.0.1{f':{at.port}' if at.port else ''}"


def available(service_id: str, base: str) -> bool:
    service, at = SERVICES[service_id], urlsplit(base)
    local = at.hostname in LOOPBACK
    if service.registered and not all(_client(service)):
        return False
    if service.where == "loopback":
        return local and get_settings().auth_mode == "dev"
    return at.scheme == "https" or (local and service.where != "https")


# ---- What is kept: one record per service, as JSON ----


async def _load(user_id: str, service_id: str) -> dict[str, Any]:
    async with SessionLocal() as db:
        found = (await secrets.load(db, user_id, f"oauth:{service_id}")).get("")
    try:
        record = json.loads(found or "{}")
    except ValueError:
        return {}
    return record if isinstance(record, dict) else {}


async def _save(user_id: str, service_id: str, record: dict[str, Any]) -> None:
    async with SessionLocal() as db:
        await secrets.save(db, user_id, f"oauth:{service_id}", json.dumps(record))


@dataclass
class Status:
    on: bool = False
    expired: bool = False
    account: str = ""  # an email, when the service says
    granted: tuple[str, ...] = ()
    models: tuple[str, ...] = ()
    declined: bool = False  # signed in to ChatGPT, without letting FundaOS use the plan


def _status(record: dict[str, Any]) -> Status:
    return Status(
        bool(record.get("access")), bool(record.get("expired")), record.get("account") or "",
        tuple(record.get("scope") or ()), tuple(record.get("models") or ()), bool(record.get("declined")),
    )


async def status(user_id: str, service_id: str) -> Status:
    return _status(await _load(user_id, service_id))


def covers(service_id: str, app: str, now: Status) -> bool:
    """Whether what the founder allowed is enough for this app."""
    return now.on and set(SERVICES[service_id].apps.get(app, ())) <= set(now.granted)


async def app_token(user_id: str, app: str) -> str | None:
    """A working token for an app that is linked by signing in."""
    service = SERVICE_OF.get(app)
    if not service or not covers(service, app, await status(user_id, service)):
        return None
    return await token(user_id, service)


# ---- To their page and back ----


@dataclass
class _Pending:
    state: str
    nonce: str
    verifier: str
    redirect: str
    client_id: str
    until: float


_pending: dict[str, _Pending] = {}  # by session, like app_oauth's


def _challenge(verifier: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")


async def start(ticket: Ticket, session: str) -> str:
    """The service's own sign-in page."""
    service: Service = ticket.app
    now = time.monotonic()
    for old in [k for k, p in _pending.items() if p.until < now]:
        del _pending[old]
    p = _Pending(random.token_urlsafe(24), random.token_urlsafe(24), random.token_urlsafe(48), f"{ticket.base}/oauth/done/{service.id}", _client(service)[0], ticket.until)
    query = {"state": p.state} | ({"code_challenge": _challenge(p.verifier), "code_challenge_method": "S256"} if service.pkce else {})
    if service.id == "openrouter":
        query |= {"callback_url": p.redirect, "key_label": "FundaOS"}
    else:
        query |= {"response_type": "code", "redirect_uri": p.redirect, **dict(service.params)}
        if service.scopes:
            query["scope"] = service.scopes
        if service.id == "openai":
            query |= await _chatgpt_query(ticket, p)
        else:
            query["client_id"] = p.client_id
    _pending[session] = p
    return f"{service.authorize}?{urlencode(query)}"


async def _chatgpt_query(ticket: Ticket, p: _Pending) -> dict[str, str]:
    """Each computer is a client of its own. ChatGPT gives it an ID the first time, which is used from then on."""
    saved = await _load(ticket.user_id, "openai")
    if not saved.get("host"):
        saved["host"] = f"urn:uuid:{uuid.uuid4()}"
        await _save(ticket.user_id, "openai", saved)
    p.client_id = "" if ticket.fresh else saved.get("client_id") or ""
    query = {"nonce": p.nonce, "ext_agent_host_id": saved["host"], "client_id": p.client_id or "dynamic_agent_client"}
    if not p.client_id:
        return query | {"agent_name_hint": "FundaOS"}
    if saved.get("id_token"):
        query["id_token_hint"] = saved["id_token"]
    if saved.get("account"):
        query["login_hint"] = saved["account"]
    if saved.get("declined"):  # they pressed the button again after saying no, so ask again
        query["prompt"] = "consent"
    return query


async def finish(session: str | None, service_id: str, query: Mapping[str, str]) -> Ticket | None:
    """Exchange the code. None when this browser didn't start a sign-in to this service."""
    ticket, p = app_oauth.session_ticket(session), _pending.get(session or "")
    if not ticket or not p or getattr(ticket.app, "id", "") != service_id or not isinstance(ticket.app, Service):
        return None
    state = query.get("state")
    # OpenRouter's code only works with the verifier of the browser that asked, so it may leave the state out.
    if not (state is None and service_id == "openrouter") and not hmac.compare_digest((state or "").encode(), p.state.encode()):
        return None
    del _pending[session or ""]
    app_oauth.end_session(session)
    if query.get("error") or not query.get("code"):
        declined = query.get("error") == "access_denied"
        raise SignInFailed(f"{ticket.app.name} wasn't linked, because the access was declined." if declined else f"{ticket.app.name} didn't confirm the sign-in.")
    if service_id == "openrouter":
        await _finish_openrouter(ticket, p, query["code"])
    elif service_id == "openai":
        await _finish_chatgpt(ticket, p, query)
    else:
        await _finish_registered(ticket, p, query["code"])
    return ticket


async def _post(service: Service, form: dict[str, str], *, as_json: bool = False, url: str = "") -> tuple[int, dict[str, Any]]:
    body = {"json": form} if as_json else {"data": form}
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.post(url or service.token, headers={"Accept": "application/json"}, **body)
    try:
        data = resp.json()
    except ValueError:
        data = {}
    return resp.status_code, data if isinstance(data, dict) else {}


def _error(status_code: int, data: dict[str, Any]) -> str:
    """The error's code, or "" when it worked. GitHub and Slack answer a refusal with a 200."""
    found = data.get("error")
    if isinstance(found, dict):
        found = found.get("code") or found.get("type")
    if found or status_code >= 400 or data.get("ok") is False:
        return str(found or data.get("status") or status_code)
    return ""


async def _exchange(service: Service, form: dict[str, str], *, as_json: bool = False) -> dict[str, Any]:
    try:
        code, data = await _post(service, form, as_json=as_json)
    except httpx.HTTPError:
        raise SignInFailed(f"{service.name} isn't answering. Try again in a moment.") from None
    if why := _error(code, data):
        print(f"[signin] {service.id} refused the code: {why[:60]}")
        raise SignInFailed(f"{service.name} didn't accept the sign-in. Go back to FundaOS and try again.")
    return data


def _tokens(data: dict[str, Any], before: dict[str, Any] | None = None) -> dict[str, Any]:
    before = before or {}
    lasts = data.get("expires_in")
    scope = data.get("scope")
    return {
        "access": data["access_token"],
        "refresh": data.get("refresh_token") or before.get("refresh"),  # Google only sends it the first time
        "until": time.time() + float(lasts) if lasts else None,
        "scope": scope.replace(",", " ").split() if isinstance(scope, str) and scope else before.get("scope") or [],
    }


async def _finish_openrouter(ticket: Ticket, p: _Pending, code: str) -> None:
    data = await _exchange(ticket.app, {"code": code, "code_verifier": p.verifier, "code_challenge_method": "S256"}, as_json=True)
    if not isinstance(data.get("key"), str):
        raise SignInFailed("OpenRouter didn't send a key. Go back to FundaOS and try again.")
    async with SessionLocal() as db:  # from here on it is a key like any other
        await secrets.save(db, ticket.user_id, "ai:openrouter", data["key"])


async def _finish_registered(ticket: Ticket, p: _Pending, code: str) -> None:
    client_id, secret = _client(ticket.app)
    form = {"grant_type": "authorization_code", "code": code, "redirect_uri": p.redirect, "client_id": client_id, "client_secret": secret}
    if ticket.app.pkce:
        form["code_verifier"] = p.verifier
    data = await _exchange(ticket.app, form)
    if not data.get("access_token"):
        raise SignInFailed(f"{ticket.app.name} didn't send a token. Go back to FundaOS and try again.")
    record = _tokens(data)
    if data.get("id_token"):  # straight from Google over TLS, so there is no signature to doubt
        try:
            record["account"] = jwt.decode(data["id_token"], options={"verify_signature": False}).get("email") or ""
        except jwt.PyJWTError:
            pass
    now = _status(record)
    if ticket.app.apps and not any(covers(ticket.app.id, app, now) for app in ticket.app.apps):
        raise SignInFailed(f"{ticket.app.name} was linked without anything FundaOS can read. Try again, and leave the boxes ticked.")
    async with _lock(ticket.user_id, ticket.app.id):
        await _save(ticket.user_id, ticket.app.id, record)


async def _claims(service: Service, id_token: str, client_id: str, nonce: str) -> dict[str, Any]:
    """The checked contents of an ID token."""
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            config = (await client.get(f"{service.issuer}/.well-known/openid-configuration")).json()
            keys = jwt.PyJWKSet.from_dict((await client.get(config["jwks_uri"])).json())
        key = keys[jwt.get_unverified_header(id_token).get("kid", "")]
        claims = jwt.decode(id_token, key.key, algorithms=["RS256", "ES256"], audience=client_id, issuer=service.issuer, leeway=30, options={"require": ["exp", "sub"]})
    except (httpx.HTTPError, jwt.PyJWTError, KeyError, ValueError, TypeError) as exc:
        print(f"[signin] {service.id} ID token: {exc.__class__.__name__}")
        raise SignInFailed(f"FundaOS couldn't check who signed in to {service.name}. Try again in a moment.") from None
    if not hmac.compare_digest(str(claims.get("nonce") or "").encode(), nonce.encode()):
        raise SignInFailed(f"FundaOS couldn't check who signed in to {service.name}. Try again in a moment.")
    return claims


async def _finish_chatgpt(ticket: Ticket, p: _Pending, query: Mapping[str, str]) -> None:
    service = ticket.app
    issued = query.get("client_id") or p.client_id
    if not issued or issued == "dynamic_agent_client" or (p.client_id and issued != p.client_id):
        raise SignInFailed("ChatGPT didn't finish adding FundaOS. Go back to FundaOS and try again.")
    form = {"grant_type": "authorization_code", "client_id": issued, "code": query["code"], "code_verifier": p.verifier, "redirect_uri": p.redirect, **dict(service.params)}
    data = await _exchange(service, form)
    if not data.get("access_token") or not data.get("id_token"):
        raise SignInFailed("ChatGPT didn't finish the sign-in. Go back to FundaOS and try again.")
    who = await _claims(service, data["id_token"], issued, p.nonce)
    before = await _load(ticket.user_id, "openai")
    if p.client_id and before.get("subject") not in (None, who["sub"]):
        raise SignInFailed("That is another ChatGPT account than before. To switch, choose Use another account in FundaOS.")
    record = {**_tokens(data), "host": before.get("host"), "client_id": issued, "subject": who["sub"], "account": who.get("email") or "", "id_token": data["id_token"]}
    if CHATGPT_PLAN not in record["scope"]:
        kept = {k: record[k] for k in ("host", "client_id", "subject", "account", "id_token")}
        await _save(ticket.user_id, "openai", {**kept, "declined": True})
        raise SignInFailed("You signed in, but FundaOS may not use your ChatGPT plan. Try again and allow it, or add an OpenAI key.")
    record["models"] = await _chatgpt_models(record["access"])
    async with _lock(ticket.user_id, "openai"):
        await _save(ticket.user_id, "openai", record)


async def _chatgpt_models(access: str) -> list[str]:
    from ..agent import providers
    from ..agent.setup import PlanToken

    try:
        return [m["id"] for m in await providers.list_models("openai", PlanToken(access))]
    except providers.AIError:
        return []  # asked for again when the list is shown


# ---- Keeping a sign-in alive, and ending it ----

_locks: dict[tuple[str, str], asyncio.Lock] = {}
_wait: dict[tuple[str, str], float] = {}  # don't ask a service that isn't answering on every request


def _lock(user_id: str, service_id: str) -> asyncio.Lock:
    """Held while a sign-in is replaced, renewed or ended, so a renewal can't bring back one that was just ended."""
    return _locks.setdefault((user_id, service_id), asyncio.Lock())


def _fresh(record: dict[str, Any]) -> bool:
    return not record.get("until") or record["until"] - time.time() > REFRESH_EARLY


async def token(user_id: str, service_id: str) -> str | None:
    """A token that works now, renewed when it is about to end. None when the founder has to sign in again."""
    record = await _load(user_id, service_id)
    if not record.get("access") or _fresh(record):
        return record.get("access")
    who = (user_id, service_id)
    # One at a time: each renewal replaces the refresh token, and the old one stops working.
    async with _lock(user_id, service_id):
        record = await _load(user_id, service_id)
        if not record.get("access") or _fresh(record) or _wait.get(who, 0) > time.monotonic():
            return record.get("access")
        return await _renew(user_id, SERVICES[service_id], record)


async def replace(user_id: str, service_id: str, refused: str) -> str | None:
    """Another token for one the service just refused, or None. Renewing ends the token from before, which may be in use."""
    async with _lock(user_id, service_id):
        record = await _load(user_id, service_id)
        held = record.get("access")
        if held != refused:  # renewed or ended in the meantime
            return held
        if _wait.get((user_id, service_id), 0) > time.monotonic():
            return None
        found = await _renew(user_id, SERVICES[service_id], record)
        return found if found != refused else None


# Their trouble, sent the way they send a refusal.
_THEIR_SIDE = re.compile(r"invalid_client|incorrect_client_credentials|bad_client_secret|server_error|unavailable|internal|fatal_error|rate_?limit|timeout", re.I)


async def _renew(user_id: str, service: Service, record: dict[str, Any]) -> str | None:
    client_id, secret = _client(service)
    form = {"grant_type": "refresh_token", "refresh_token": record.get("refresh") or "", "client_id": client_id or record.get("client_id") or ""}
    if secret:
        form["client_secret"] = secret
    if service.id == "openai":
        form |= dict(service.params)
    try:
        code, data = await _post(service, form) if record.get("refresh") else (400, {"error": "no_refresh_token"})
    except httpx.HTTPError:
        code, data = 503, {}
    why = _error(code, data)
    if not why and data.get("access_token"):
        await _save(user_id, service.id, {**record, **_tokens(data, record), **({"id_token": data["id_token"]} if data.get("id_token") else {})})
        return data["access_token"]
    print(f"[signin] {service.id} didn't renew: {why[:60] or 'no token'}")
    # Their side or the setup, so the sign-in may still be good.
    if code not in (200, 400, 401) or not why or _THEIR_SIDE.search(why):
        _wait[(user_id, service.id)] = time.monotonic() + 60
        return record["access"]
    await _forget(user_id, service.id, record, expired=True)
    return None


async def _forget(user_id: str, service_id: str, record: dict[str, Any], *, expired: bool) -> None:
    """Drops the tokens. ChatGPT's client ID stays, because the next sign-in on this computer has to use it."""
    kept = {k: record[k] for k in ("host", "client_id", "subject", "account") if record.get(k)} if service_id == "openai" else {}
    if expired:
        kept["expired"] = True
    if kept:
        await _save(user_id, service_id, kept)
        return
    async with SessionLocal() as db:
        await secrets.remove(db, user_id, f"oauth:{service_id}")


async def sign_out(user_id: str, service_id: str) -> bool:
    """Ends the sign-in here and at the service. False when the service couldn't be told."""
    async with _lock(user_id, service_id):
        return await _sign_out(user_id, service_id)


async def _sign_out(user_id: str, service_id: str) -> bool:
    service, record = SERVICES[service_id], await _load(user_id, service_id)
    held, told = record.get("refresh") or record.get("access"), True
    if held:
        form, url = {"token": held}, service.revoke
        try:
            if service.id == "openai":
                form |= {"token_type_hint": "refresh_token", "client_id": record.get("client_id") or ""}
                async with httpx.AsyncClient(timeout=15) as client:
                    url = (await client.get(f"{service.issuer}/.well-known/openid-configuration")).json()["revocation_endpoint"]
            told = bool(url) and (await _post(service, form, url=url))[0] < 400
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            told = False
    await _forget(user_id, service_id, record, expired=False)
    return told
