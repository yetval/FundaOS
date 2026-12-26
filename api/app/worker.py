"""Background jobs that run inside the API process: uptime checks, inbox sync, morning brief."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from . import backup
from .agent import llm, setup
from .config import get_settings
from .db import SessionLocal
from .integrations.client import NotConnected, connection_status
from .models import Email, User, utcnow
from .services import brief, inbox, raising, uptime


LOCAL_BRIEF_HOUR = 5


async def _uptime_loop() -> None:
    interval = max(15, get_settings().uptime_interval_seconds)
    while True:
        try:
            async with SessionLocal() as db:
                await uptime.run_all_checks(db)
        except Exception as exc:
            print(f"[worker] uptime loop error: {exc.__class__.__name__}: {exc}")
        await asyncio.sleep(interval)


def _brief_is_due(user: User, hour_utc: int, now: datetime | None = None) -> bool:
    """From 5 AM where the founder is. Until the app has said where that is, from the configured UTC hour."""
    now = now or datetime.now(timezone.utc)
    if user.tz_offset is None:
        return now.hour >= hour_utc
    return (now + timedelta(minutes=user.tz_offset)).hour >= LOCAL_BRIEF_HOUR


async def _inbox_and_brief_loop() -> None:
    settings = get_settings()
    interval = max(60, settings.inbox_sync_interval_seconds)
    while True:
        await asyncio.to_thread(backup.make)  # the app can stay open for weeks
        try:
            async with SessionLocal() as db:
                for id in (await db.execute(select(User.id))).scalars().all():
                    user = await db.get(User, id, populate_existing=True)
                    if user is None:  # deleted meanwhile
                        continue
                    await setup.use(db, user)
                    status = await connection_status(user.id)
                    if status["gmail"]["connected"]:
                        try:
                            await inbox.sync(db, user)
                            await _predraft_urgent(db, user)
                            if raising.is_stale(user):
                                await raising.scan(db, user)
                        except NotConnected:
                            pass
                        except Exception as exc:
                            print(f"[worker] inbox sync failed for a user: {exc.__class__.__name__}")
                            await db.rollback()
                            await db.refresh(user)  # forgotten with the rollback, and the brief needs it
                    if user.onboarded and _brief_is_due(user, settings.brief_hour_utc):
                        try:
                            await brief.today(db, user, user.tz_offset or 0)
                        except Exception as exc:
                            print(f"[worker] brief failed for a user: {exc.__class__.__name__}")
                            await db.rollback()
        except Exception as exc:
            print(f"[worker] inbox loop error: {exc.__class__.__name__}: {exc}")
        await asyncio.sleep(interval)


async def _predraft_urgent(db, user: User, limit: int = 3) -> None:
    """Draft replies to urgent emails ahead of time, so they're ready when the founder opens them."""
    if not llm.available():
        return
    pending = (
        await db.execute(
            select(Email)
            .where(Email.user_id == user.id, Email.received_at >= utcnow() - timedelta(days=inbox.NEW_DAYS), Email.lane == "urgent", Email.status == "new", Email.draft.is_(None), inbox.in_view("open"))
            .order_by(Email.received_at.desc())
            .limit(limit)
        )
    ).scalars().all()
    for e in pending:
        await inbox.draft(db, user, e)


def start() -> list[asyncio.Task]:
    return [asyncio.create_task(_uptime_loop()), asyncio.create_task(_inbox_and_brief_loop())]
