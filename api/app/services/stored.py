"""What FundaOS keeps about a founder, and deleting it. Every query here names the one account it is for."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession

from .. import backup
from ..agent.setup import PROVIDERS
from ..config import get_settings
from ..db import scrub
from ..integrations import app_oauth, buffer, mcp_read, signin
from ..integrations.apps import BY_ID
from ..models import AiUsage, Brief, Check, Credential, Email, FixClaim, Incident, InvestorUpdate, Monitor, OAuthValue, Promise, User
from . import brief, customers, inbox, raising

REVOKE_SECONDS = 20


def _file() -> str | None:
    """The database file, for a founder whose own server this is. Nobody else is told where a server keeps things."""
    url = make_url(get_settings().database_url)
    if get_settings().auth_mode != "dev" or not url.drivername.startswith("sqlite") or not url.database or url.database == ":memory:":
        return None
    return str(Path(url.database).resolve())


async def _signed_in(user_id: str) -> tuple[list[str], list[str]]:
    """Ids of the services and of the apps with their own MCP server that hold a sign-in."""
    services = [s for s in signin.SERVICES if (now := await signin.status(user_id, s)).on or now.expired]
    return services, list(await app_oauth.status(user_id))


async def _access(db: AsyncSession, user_id: str) -> list[str]:
    """The names of what is linked with a key or a sign-in that this server stored. Never the keys."""
    names = (await db.execute(select(Credential.name).where(Credential.user_id == user_id))).scalars()
    found = set()
    for kind, _, name in (n.partition(":") for n in names):
        if kind == "app" and name in BY_ID:
            found.add(BY_ID[name].name)
        elif kind == "ai" and name in PROVIDERS:
            found.add(PROVIDERS[name].name)
    services, apps = await _signed_in(user_id)
    return sorted(found | {signin.SERVICES[s].name for s in services} | {BY_ID[a].name for a in apps})


async def overview(db: AsyncSession, user: User) -> dict[str, Any]:
    async def count(table: Any) -> int:
        return (await db.execute(select(func.count()).select_from(table).where(table.user_id == user.id))).scalar_one()

    return {
        "emails": await count(Email),
        "briefs": await count(Brief),
        "updates": await count(InvestorUpdate),
        "sites": await count(Monitor),
        "access": await _access(db, user.id),
        "file": _file(),
    }


async def forget_mail(db: AsyncSession, user: User) -> int:
    """Delete the stored mail and what was copied out of it. What the founder typed about investors stays."""
    # A sync that already started would put the mail back.
    async with inbox._sync_locks[user.id], raising._locks[user.id], brief._locks[user.id]:
        await db.refresh(user)
        gone = (await db.execute(delete(Email).where(Email.user_id == user.id))).rowcount
        await db.execute(delete(FixClaim).where(FixClaim.user_id == user.id))
        await db.execute(delete(Promise).where(Promise.user_id == user.id))  # each is about an email, and holds text for it
        user.mail_gap = None
        if user.fundraise:
            user.fundraise = {k: v for k, v in user.fundraise.items() if k not in ("found", "scanned_at")} or None
        # Briefs quote senders and subjects. Today's is written again without them, the older ones keep their other lines.
        today = brief.day_start(user.tz_offset or 0, datetime.now(timezone.utc))
        await db.execute(delete(Brief).where(Brief.user_id == user.id, Brief.created_at >= today))
        for old in (await db.execute(select(Brief).where(Brief.user_id == user.id))).scalars():
            old.items = [i for i in old.items if i.get("kind") != "email"]
        await db.commit()
        await asyncio.to_thread(_clean_file)
        await asyncio.to_thread(backup.make, now=True)
    return gone


def _clean_file() -> None:
    """The copies of the database hold what was deleted, and so does the free space in it."""
    backup.forget()
    scrub()


async def _try(work: Awaitable[Any]) -> None:
    try:
        async with asyncio.timeout(REVOKE_SECONDS):
            await work
    except Exception as exc:  # telling the other side is a courtesy. The key is deleted here either way
        print(f"[stored] a sign-in wasn't ended at its service: {exc.__class__.__name__}")


async def restart_demo(db: AsyncSession, user: User, setup: bool) -> None:
    """The sample company from the start, as often as wanted. AI keys and sign-ins stay, or every rehearsal needs them again."""
    from ..integrations.demo import seed_user

    async with inbox._sync_locks[user.id], raising._locks[user.id], brief._locks[user.id]:
        sites = select(Monitor.id).where(Monitor.user_id == user.id)
        await db.execute(delete(Check).where(Check.monitor_id.in_(sites)).execution_options(synchronize_session=False))
        for table in (Incident, Monitor, Email, Promise, FixClaim, Brief, InvestorUpdate, AiUsage):
            await db.execute(delete(table).where(table.user_id == user.id).execution_options(synchronize_session=False))
        keep = {"id", "email", "name", "tz_offset", "ai_models", "ai_monthly_budget", "created_at"}
        for column in User.__table__.columns:
            if column.name not in keep:
                setattr(user, column.name, [] if column.name in ("investor_emails", "github_repos") else False if column.name == "onboarded" else None)
        await seed_user(db, user, setup=setup)


async def forget_everything(db: AsyncSession, user: User) -> None:
    """Delete the account with everything stored for it, keys and sign-ins included."""
    services, apps = await _signed_in(user.id)
    await asyncio.gather(*(_try(signin.sign_out(user.id, s)) for s in services), *(_try(app_oauth.disconnect(user.id, BY_ID[a])) for a in apps))
    async with inbox._sync_locks[user.id], raising._locks[user.id], brief._locks[user.id]:
        sites = select(Monitor.id).where(Monitor.user_id == user.id)
        await db.execute(delete(Check).where(Check.monitor_id.in_(sites)).execution_options(synchronize_session=False))
        for table in (Incident, Monitor, Email, Promise, FixClaim, Brief, InvestorUpdate, AiUsage, Credential):
            await db.execute(delete(table).where(table.user_id == user.id).execution_options(synchronize_session=False))
        await db.execute(delete(OAuthValue).where(OAuthValue.key.startswith(app_oauth.StoreKey.user_prefix(user.id), autoescape=True)).execution_options(synchronize_session=False))
        await db.execute(delete(User).where(User.id == user.id).execution_options(synchronize_session=False))
        await db.commit()
        await asyncio.to_thread(_clean_file)
    mcp_read.forget(user.id)
    customers.forget(user.id)
    buffer.forget(user.id)
