from __future__ import annotations

import asyncio
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..db import get_db
from ..models import Check, Incident, Monitor, User
from ..services import uptime
from ..trouble import Body, Id

router = APIRouter(prefix="/systems", tags=["systems"])


def incident_out(i: Incident, names: dict[int, str], full: bool = False) -> dict:
    minutes, watched = uptime.outage(i, datetime.now(timezone.utc))
    out = {
        "id": i.id,
        "monitor_id": i.monitor_id,
        "monitor": names.get(i.monitor_id),
        "started_at": i.started_at.isoformat(),
        "resolved_at": i.resolved_at.isoformat() if i.resolved_at else None,
        # Checks only run while FundaOS does. When it was closed for part of it, the site was down for at least this long.
        "minutes_down": minutes,
        "watched": watched,
        "cause": i.cause,
        "summary": i.summary,
    }
    if full:
        out["log"] = i.log or []
    return out


@router.get("")
async def overview(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    monitors = (await db.execute(select(Monitor).where(Monitor.user_id == user.id).order_by(Monitor.id))).scalars().all()
    since = datetime.now(timezone.utc) - timedelta(days=7)
    incidents = (
        await db.execute(
            # One that began earlier but went on, or still does, belongs to these seven days too.
            select(Incident)
            .where(Incident.user_id == user.id, or_(Incident.started_at >= since, Incident.resolved_at.is_(None), Incident.resolved_at >= since))
            .order_by(Incident.started_at.desc())
        )
    ).scalars().all()
    names = {m.id: m.name for m in monitors}
    up = {m.id: await uptime.uptime(db, m.id) for m in monitors}
    hours = {m.id: await uptime.by_hour(db, m.id) for m in monitors}
    return {
        "monitors": [
            {
                "id": m.id,
                "name": m.name,
                "url": m.url,
                "status": m.last_status,
                "latency_ms": m.last_latency_ms,
                "last_checked_at": m.last_checked_at.isoformat() if m.last_checked_at else None,
                # The last look is a while ago: this computer was off, asleep or offline. The app says since when.
                "stale": uptime.is_stale(m, datetime.now(timezone.utc)),
                "uptime_24h": up[m.id][0],
                # Checks only run while FundaOS does. The app says so when this is much less than a day.
                "watched_24h_minutes": up[m.id][1],
                # Minutes down in each of those hours, oldest first. None where nobody was watching.
                "hours": hours[m.id],
            }
            for m in monitors
        ],
        "incidents": [incident_out(i, names) for i in incidents],
    }


class MonitorIn(Body):
    name: str = Field("", max_length=200)  # empty: named after its address
    url: str = Field(max_length=2000)


def _site_url(raw: str) -> str | None:
    """A web address that can really be requested, or None."""
    url = raw.strip()
    if "://" not in url:
        url = f"https://{url}"
    try:
        parsed = urlparse(url)
        parsed.port  # raises when it isn't a number from 0 to 65535
        httpx.URL(url)
    except (ValueError, httpx.InvalidURL):
        return None
    host = parsed.hostname or ""
    if parsed.scheme not in {"http", "https"} or not re.fullmatch(r"[^\s.]+(\.[^\s.]+)*\.?", host):
        return None
    return url


_adding: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)


@router.post("/monitors")
async def add_monitor(body: MonitorIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    url = _site_url(body.url)
    if url is None:
        raise HTTPException(status_code=400, detail="Enter a full website address, like https://yourstartup.com")
    same = lambda u: u.lower().rstrip("/")  # noqa: E731
    async with _adding[user.id]:  # pressing the button twice must not watch it twice
        for known in (await db.execute(select(Monitor).where(Monitor.user_id == user.id))).scalars():
            if same(known.url) == same(url):
                return {"id": known.id, "name": known.name, "url": known.url, "status": known.last_status, "known": True}
        m = Monitor(user_id=user.id, name=body.name.strip() or (urlparse(url).hostname or url).removeprefix("www."), url=url)
        db.add(m)
        await db.commit()
    await uptime.check_monitor(db, m)
    return {"id": m.id, "name": m.name, "url": m.url, "status": m.last_status}


@router.delete("/monitors/{monitor_id}")
async def delete_monitor(monitor_id: Id, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    m = await db.get(Monitor, monitor_id)
    if not m or m.user_id != user.id:
        raise HTTPException(status_code=404, detail="Monitor not found")
    # Postgres would cascade. SQLite doesn't, and it reuses ids, so a new site would inherit the old one's outages.
    await db.execute(delete(Check).where(Check.monitor_id == m.id))
    await db.execute(delete(Incident).where(Incident.monitor_id == m.id))
    await db.delete(m)
    await db.commit()
    return {"ok": True}


@router.post("/check")
async def check_now(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return {"checked": await uptime.run_all_checks(db, user.id)}


async def _incident(db: AsyncSession, user: User, incident_id: int) -> Incident:
    i = await db.get(Incident, incident_id)
    if not i or i.user_id != user.id:
        raise HTTPException(status_code=404, detail="Incident not found")
    return i


@router.get("/incidents/{incident_id}")
async def get_incident(incident_id: Id, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    i = await _incident(db, user, incident_id)
    m = await db.get(Monitor, i.monitor_id)
    return incident_out(i, {i.monitor_id: m.name if m else "?"}, full=True)


class IncidentIn(Body):
    summary: str = Field(min_length=1, max_length=8000)


@router.patch("/incidents/{incident_id}")
async def edit_incident(incident_id: Id, body: IncidentIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Puts back the explanation the founder had, when a new one is worse."""
    i = await _incident(db, user, incident_id)
    i.summary = body.summary
    await db.commit()
    m = await db.get(Monitor, i.monitor_id)
    return incident_out(i, {i.monitor_id: m.name if m else "?"}, full=True)


@router.post("/incidents/{incident_id}/summarize")
async def summarize(incident_id: Id, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    i = await uptime.summarize_incident(db, user, await _incident(db, user, incident_id))
    m = await db.get(Monitor, i.monitor_id)
    return incident_out(i, {i.monitor_id: m.name if m else "?"}, full=True)
