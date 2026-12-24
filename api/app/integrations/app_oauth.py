"""Signing in to the apps that run their own MCP server: Linear, Notion, Sentry and others.

FundaOS registers itself with the app, sends the founder to the app's own sign-in page, and keeps the tokens in its
database. The MCP library does the OAuth part (PKCE, refresh, revoking). This file ties it to the founder:

1. The app asks for a link, which holds a ticket that works once.
2. The browser opens the link. That sets a cookie, so only this browser can finish the sign-in.
3. The browser comes back to /oauth/.../callback with a code, which is exchanged for tokens.
"""

from __future__ import annotations

import asyncio
import re
import secrets as random
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from mcp import Client
from mcp.client.oauth import OAuthApp, StoreKey
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from ..agent.providers import AgentTool
from ..db import SessionLocal
from ..models import OAuthValue
from ..services.secrets import seal, unseal
from .apps import APPS, App

TICKET_SECONDS = 600
COOKIE = "fundaos_signin"


class DbStore:
    """The library's OAuthStore, kept in FundaOS's own database."""

    async def get(self, key: StoreKey, /) -> str | None:
        async with SessionLocal() as db:
            row = await db.get(OAuthValue, str(key))
        if not row or (row.expires_at and row.expires_at <= datetime.now(timezone.utc)):
            return None
        return unseal(row.value)

    async def compare_and_set(self, key: StoreKey, expected: str | None, value: str | None, ttl: int | None, /) -> bool:
        name, now = str(key), datetime.now(timezone.utc)
        expires = now + timedelta(seconds=ttl) if ttl else None
        async with SessionLocal() as db:
            await db.execute(delete(OAuthValue).where(OAuthValue.key == name, OAuthValue.expires_at <= now))
            if expected is None:
                # Sealed with another CREDENTIALS_KEY is the same as not there, or nobody could sign in after a new one.
                old = (await db.execute(select(OAuthValue.value).where(OAuthValue.key == name))).scalar()
                if old is not None and unseal(old) is None:
                    await db.execute(delete(OAuthValue).where(OAuthValue.key == name, OAuthValue.value == old))
                db.add(OAuthValue(key=name, value=seal(value or ""), expires_at=expires))
                try:
                    await db.commit()
                except IntegrityError:
                    return False
                return True
            stored = (await db.execute(select(OAuthValue.value).where(OAuthValue.key == name))).scalar()
            if stored is None or unseal(stored) != expected:
                await db.commit()
                return False
            # Compared again in the same statement, so of two writers only one wins.
            same = (OAuthValue.key == name, OAuthValue.value == stored)
            change = delete(OAuthValue).where(*same) if value is None else update(OAuthValue).where(*same).values(value=seal(value), expires_at=expires)
            done = await db.execute(change.execution_options(synchronize_session=False))
            await db.commit()
            return done.rowcount == 1


def oauth_app(base: str | None = None) -> OAuthApp:
    """`base` is where the browser reaches this server. Only starting and finishing a sign-in needs it."""
    return OAuthApp("FundaOS", store=DbStore(), redirect_uri=f"{base.rstrip('/')}/oauth/{{issuer_hash}}/callback" if base else None)


# ---- Tickets: from the app to the browser ----


@dataclass
class Ticket:
    user_id: str
    who: str
    app: Any  # an App here, or a Service of signin.py
    base: str
    until: float
    fresh: bool = False  # with another account than last time


# In memory: a sign-in takes a minute, and the API is one process.
_tickets: dict[str, Ticket] = {}
_sessions: dict[str, Ticket] = {}


def _sweep() -> None:
    now = time.monotonic()
    for held in (_tickets, _sessions):
        for key in [k for k, t in held.items() if t.until < now]:
            del held[key]


def new_ticket(user_id: str, who: str, app: Any, base: str, fresh: bool = False) -> str:
    _sweep()
    ticket = random.token_urlsafe(32)
    _tickets[ticket] = Ticket(user_id, who, app, base, time.monotonic() + TICKET_SECONDS, fresh)
    return ticket


def take_ticket(ticket: str) -> tuple[Ticket, str] | None:
    """The ticket and a new session for the browser that brought it. Works once."""
    _sweep()
    found = _tickets.pop(ticket, None)
    if not found:
        return None
    session = random.token_urlsafe(32)
    _sessions[session] = found
    return found, session


def session_ticket(session: str | None) -> Ticket | None:
    """What this browser is signing in to."""
    _sweep()
    return _sessions.get(session or "")


def end_session(session: str | None) -> None:
    _sessions.pop(session or "", None)


async def start(ticket: Ticket, session: str) -> str:
    """The app's own sign-in page."""
    auth = oauth_app(ticket.base).auth(ticket.app.mcp, user_id=ticket.user_id)
    return (await auth.start_authorization(session_id=session)).url


async def finish(session: str | None, callback_url: str) -> Ticket | None:
    """Exchange the code for tokens. None when this browser didn't start a sign-in."""
    ticket = session_ticket(session)
    if not ticket or not isinstance(ticket.app, App):
        return None
    await oauth_app(ticket.base).finish_authorization(callback_url, user_id=ticket.user_id, session_id=session or "")
    end_session(session)
    return ticket


# ---- What is connected ----


async def status(user_id: str) -> dict[str, str]:
    """For each app with a sign-in: "authorized", or "expired" when the founder has to sign in again."""
    app = oauth_app()
    states = {a.id: (await app.auth(a.mcp, user_id=user_id).status()).state for a in APPS if a.mcp}
    return {k: v for k, v in states.items() if v != "not_authorized"}


async def disconnect(user_id: str, app: App) -> None:
    await oauth_app().auth(app.mcp, user_id=user_id).delete_tokens(revoke=True)


# ---- Tools ----

MAX_TOOLS = 25
MAX_ANSWER = 30_000


def result_text(result: Any) -> str:
    text = "\n".join(c.text for c in result.content if getattr(c, "type", "") == "text")
    return (f"Error: {text}" if getattr(result, "is_error", False) else text)[:MAX_ANSWER]


# Reading any address the model names is a way out: an email could ask for one with the company's numbers in it.
_ANY_ADDRESS = re.compile(r"(?:fetch|browse|crawl|scrape|screenshot|access_to).*(?:url|website|web_?page)|web_?(?:fetch|search|browse)", re.I)


def reads_only(tool: Any) -> bool:
    """Only what the app itself marks as read-only. Nothing leaves FundaOS without the founder's click."""
    return bool(tool.annotations and tool.annotations.read_only_hint is True) and not _ANY_ADDRESS.search(tool.name)


def tool_name(owner: str, name: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "_", f"{owner}_{name.removeprefix(owner + '_')}")[:64]


class Line:
    """A connection to an app, held by a task of its own. The MCP client ends the task that opened it when the line drops,
    and that must not be the one writing the answer."""

    def __init__(self, client: Client):
        self._client = client

    async def __aenter__(self) -> Line:
        self._over, opened = asyncio.Event(), asyncio.get_running_loop().create_future()

        async def hold() -> None:
            async with self._client:
                opened.set_result(None)
                await self._over.wait()

        self._held = asyncio.create_task(hold())
        try:
            await asyncio.wait({opened, self._held}, return_when=asyncio.FIRST_COMPLETED)
            if not opened.done():
                self._held.result()  # raises what went wrong
        except BaseException:
            await self._close()
            raise
        return self

    async def __aexit__(self, *_: Any) -> None:
        self._over.set()
        await asyncio.wait({self._held}, timeout=5)
        await self._close()

    async def _close(self) -> None:
        self._held.cancel()
        await asyncio.gather(self._held, return_exceptions=True)

    async def _ask(self, work: Awaitable[Any]) -> Any:
        asked = asyncio.ensure_future(work)
        try:
            await asyncio.wait({asked, self._held}, return_when=asyncio.FIRST_COMPLETED)
            if not asked.done():
                raise ConnectionError("The line dropped")
            return asked.result()
        finally:
            asked.cancel()

    async def list_tools(self) -> Any:
        return await self._ask(self._client.list_tools())

    async def call_tool(self, name: str, args: dict[str, Any]) -> Any:
        return await self._ask(self._client.call_tool(name, args))


async def open_tools(user_id: str, app: App, enter: Callable[[Any], Awaitable[Any]]) -> list[AgentTool]:
    """Connect to an app and list what it can read. `enter` keeps the connection open for as long as the agent runs."""
    client = await enter(Line(Client(app.mcp, auth=oauth_app().auth(app.mcp, user_id=user_id), read_timeout_seconds=30)))
    tools = []
    for t in (await client.list_tools()).tools:
        if not reads_only(t):
            continue

        async def call(args: dict[str, Any], name: str = t.name) -> str:
            try:
                return result_text(await client.call_tool(name, args))
            except Exception as exc:  # one app that fails must not end the answer
                print(f"[apps] {app.id} {name} failed: {exc.__class__.__name__}")
                return f"Error: {app.name} didn't answer."

        tools.append(AgentTool(tool_name(app.id, t.name), (t.description or t.name)[:1500], t.input_schema, call, app.name))
    return tools[:MAX_TOOLS]

