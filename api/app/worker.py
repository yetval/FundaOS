"""Background jobs that run inside the API process: uptime checks, inbox sync, morning brief."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone

from sqlalchemy import select

from .agent import llm
from .config import get_settings
from .db import SessionLocal
from .integrations.client import NotConnected, connection_status
from .models import Email, User
from .services import brief, inbox, uptime


async def _uptime_loop() -> None:
    interval = max(15, get_settings().uptime_interval_seconds)
    while True:
        try:
            async with SessionLocal() as db:
                await uptime.run_all_checks(db)
        except Exception as exc:
            print(f"[worker] uptime loop error: {exc.__class__.__name__}: {exc}")
        await asyncio.sleep(interval)


async def _inbox_and_brief_loop() -> None:
    settings = get_settings()
    interval = max(60, settings.inbox_sync_interval_seconds)
    while True:
        try:
            async with SessionLocal() as db:
                users = (await db.execute(select(User))).scalars().all()
                for user in users:
                    status = await connection_status(user.id)
                    if status["gmail"]["connected"]:
                        try:
                            await inbox.sync(db, user)
                            await _predraft_urgent(db, user)
                        except NotConnected:
                            pass
                        except Exception as exc:
                            print(f"[worker] inbox sync failed for a user: {exc.__class__.__name__}")
                            await db.rollback()
                    now = datetime.now(timezone.utc)
                    if now.hour >= settings.brief_hour_utc:
                        last = await brief.latest(db, user)
                        if last is None or last.created_at.date() < now.date():
                            try:
                                await brief.generate(db, user)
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
            .where(Email.user_id == user.id, Email.lane == "urgent", Email.status == "new", Email.draft.is_(None), inbox.in_view("open"))
            .order_by(Email.received_at.desc())
            .limit(limit)
        )
    ).scalars().all()
    for e in pending:
        await inbox.draft(db, user, e)


def start() -> list[asyncio.Task]:
    return [asyncio.create_task(_uptime_loop()), asyncio.create_task(_inbox_and_brief_loop())]
