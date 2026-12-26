"""Provider API client that goes through Nango when a connection exists, else a direct token."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Literal

import httpx

from ..config import get_settings
from . import nango

# httpx logs every address it opens, and the calendar's address is a secret.
logging.getLogger("httpx").setLevel(logging.WARNING)

Provider = Literal["gmail", "stripe", "github", "mercury", "calendar"]
PROVIDERS: tuple[Provider, ...] = ("gmail", "stripe", "github", "mercury", "calendar")

DIRECT_BASES = {
    "gmail": "https://gmail.googleapis.com",
    "stripe": "https://api.stripe.com",
    "github": "https://api.github.com",
    "mercury": "https://api.mercury.com",
    "calendar": "https://www.googleapis.com",
}


class NotConnected(RuntimeError):
    def __init__(self, provider: str):
        super().__init__(f"{provider} is not connected")
        self.provider = provider


class ProviderError(RuntimeError):
    pass


class MayHaveGone(ProviderError):
    """An email was handed over, and nobody can say whether it went out."""


class Unreachable(ProviderError):
    """No answer from the provider, so nothing is known about the key."""


class Rejected(ProviderError):
    """The provider answered, and doesn't accept the key."""


NAMES = {"gmail": "Gmail", "stripe": "Stripe", "github": "GitHub", "mercury": "Mercury", "calendar": "Google Calendar"}


def unreachable(name: str) -> Unreachable:
    return Unreachable(f"Couldn't reach {name}. Check your internet connection.")


def _integration_key(provider: Provider) -> str:
    s = get_settings()
    return {
        "gmail": s.nango_gmail_integration,
        "stripe": s.nango_stripe_integration,
        "github": s.nango_github_integration,
        "mercury": s.nango_mercury_integration,
        "calendar": s.nango_calendar_integration,
    }[provider]


def _direct_token(provider: Provider) -> str | None:
    s = get_settings()
    if s.auth_mode != "dev":  # one company's money and code must not show up for everyone who signs in
        return None
    return {
        "gmail": None,
        "stripe": s.stripe_api_key,
        "github": s.github_token,
        "mercury": s.mercury_api_token,
        "calendar": None,
    }[provider]


@dataclass
class ProviderClient:
    provider: Provider
    via: Literal["nango", "token", "signin", "mcp"]  # "signin" has a token too, "mcp" reads through the app's MCP server
    connection_id: str | None = None
    token: str | None = None
    user_id: str = ""

    async def request(self, method: str, path: str, **kwargs: Any) -> Any:
        if self.via == "mcp":
            from . import mcp_read

            if method != "GET":
                raise ProviderError(f"FundaOS can only read from {NAMES[self.provider]}.")
            return await mcp_read.get(self.user_id, self.provider, path, kwargs.get("params"))
        if self.via == "nango":
            resp = await nango.proxy(
                method,
                path,
                connection_id=self.connection_id or "",
                integration=_integration_key(self.provider),
                **kwargs,
            )
        else:
            resp = await self._send(method, path, **kwargs)
            if resp.status_code == 401 and self.via == "signin":
                from . import signin

                # Renewed by another request while this one was on its way, or taken back. Nothing was done, so ask again.
                token = await signin.replace(self.user_id, signin.SERVICE_OF[self.provider], self.token or "")
                if token:
                    self.token = token
                    resp = await self._send(method, path, **kwargs)
            if resp.status_code == 401:
                ended = f"{NAMES[self.provider]} ended your sign-in. Sign in again in Settings."
                raise Rejected(ended if self.via == "signin" else f"{NAMES[self.provider]} didn't accept the saved key. Add a new one in Settings.")
        if resp.status_code >= 400:
            raise ProviderError(f"{self.provider} {method} {path} failed ({resp.status_code}): {resp.text[:300]}")
        if not resp.content:
            return None
        return resp.json()

    async def _send(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        headers = {"Authorization": f"Bearer {self.token}"}
        if self.provider == "github":
            headers["Accept"] = "application/vnd.github+json"
        try:
            async with httpx.AsyncClient(base_url=DIRECT_BASES[self.provider], timeout=30) as client:
                return await client.request(method, path, headers=headers, **kwargs)
        except httpx.HTTPError:
            raise unreachable(NAMES[self.provider]) from None

    async def get(self, path: str, params: Any = None) -> Any:
        return await self.request("GET", path, params=params)

    async def post(self, path: str, *, json: Any = None, data: Any = None) -> Any:
        return await self.request("POST", path, json=json, data=data)


async def get_client(user_id: str, provider: Provider) -> ProviderClient:
    """Return a client for the provider, or raise NotConnected."""
    if get_settings().nango_enabled:
        try:
            conn = await nango.find_connection(user_id, _integration_key(provider))
        except (nango.NangoError, httpx.HTTPError):
            conn = None
        if conn:
            return ProviderClient(provider, "nango", connection_id=conn.get("connection_id"))
    signed_in = await _signed_in(user_id, provider)
    if signed_in:
        return signed_in
    token = _direct_token(provider)
    if token:
        return ProviderClient(provider, "token", token=token)
    raise NotConnected(provider)


async def _signed_in(user_id: str, provider: Provider) -> ProviderClient | None:
    """The founder signed in to the provider itself, from Settings or setup."""
    from . import app_oauth, signin
    from .apps import BY_ID

    app = BY_ID[provider]
    if app.mcp:
        state = (await app_oauth.oauth_app().auth(app.mcp, user_id=user_id).status()).state
        return ProviderClient(provider, "mcp", user_id=user_id) if state == "authorized" else None
    token = await signin.app_token(user_id, provider)
    return ProviderClient(provider, "signin", token=token, user_id=user_id) if token else None


def _pasted(provider: Provider) -> str | None:
    """How Gmail and Google Calendar work without Nango. They don't go through a ProviderClient."""
    s = get_settings()
    if s.auth_mode != "dev":  # one person's mail must not show up for everyone who signs in
        return None
    if provider == "gmail" and s.gmail_address and s.gmail_app_password:
        return "app password"
    if provider == "calendar" and s.calendar_ics_url:
        return "iCal address"
    return None


async def client_or_pasted(user_id: str, provider: Provider) -> ProviderClient | None:
    """The Nango client, or None when the founder pasted what's needed instead. Else raises NotConnected."""
    try:
        return await get_client(user_id, provider)
    except NotConnected:
        if _pasted(provider):
            return None
        raise


async def connection_status(user_id: str) -> dict[str, dict[str, Any]]:
    settings = get_settings()
    if settings.demo_mode:
        from . import demo

        await demo.load()
        return {p: {"connected": demo.is_linked(p), "via": "demo" if demo.is_linked(p) else None} for p in PROVIDERS}
    out: dict[str, dict[str, Any]] = {}
    for provider in PROVIDERS:
        try:
            client = await client_or_pasted(user_id, provider)
            out[provider] = {"connected": True, "via": client.via if client else _pasted(provider)}
        except NotConnected:
            out[provider] = {"connected": False, "via": None}
    return out
