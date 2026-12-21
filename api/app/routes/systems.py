from __future__ import annotations

from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..db import get_db
from ..models import Incident, Monitor, User
from ..services import uptime

router = APIRouter(prefix="/systems", tags=["systems"])


def incident_out(i: Incident, names: dict[int, str], full: bool = False) -> dict:
    out = {
        "id": i.id,
        "monitor_id": i.monitor_id,
        "monitor": names.get(i.monitor_id),
        "started_at": i.started_at.isoformat(),
        "resolved_at": i.resolved_at.isoformat() if i.resolved_at else None,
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
            select(Incident).where(Incident.user_id == user.id, Incident.started_at >= since).order_by(Incident.started_at.desc())
        )
    ).scalars().all()
    names = {m.id: m.name for m in monitors}
    return {
        "monitors": [
            {
                "id": m.id,
                "name": m.name,
                "url": m.url,
                "status": m.last_status,
                "latency_ms": m.last_latency_ms,
                "last_checked_at": m.last_checked_at.isoformat() if m.last_checked_at else None,
                "uptime_24h": await uptime.uptime_pct(db, m.id),
            }
            for m in monitors
        ],
        "incidents": [incident_out(i, names) for i in incidents],
    }


class MonitorIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    url: str = Field(min_length=4, max_length=2000)


@router.post("/monitors")
async def add_monitor(body: MonitorIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    url = body.url.strip()
    if "://" not in url:
        url = f"https://{url}"
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Enter a full website address")
    m = Monitor(user_id=user.id, name=body.name.strip(), url=url)
    db.add(m)
    await db.commit()
    await uptime.check_monitor(db, m)
    return {"id": m.id, "name": m.name, "url": m.url, "status": m.last_status}


@router.delete("/monitors/{monitor_id}")
async def delete_monitor(monitor_id: int, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    m = await db.get(Monitor, monitor_id)
    if not m or m.user_id != user.id:
        raise HTTPException(status_code=404, detail="Monitor not found")
    await db.delete(m)
    await db.commit()
    return {"ok": True}


@router.post("/check")
async def check_now(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    monitors = (await db.execute(select(Monitor).where(Monitor.user_id == user.id))).scalars().all()
    for m in monitors:
        resolved = await uptime.check_monitor(db, m)
        if resolved:
            await uptime.summarize_incident(db, user, resolved)
    return {"checked": len(monitors)}


async def _incident(db: AsyncSession, user: User, incident_id: int) -> Incident:
    i = await db.get(Incident, incident_id)
    if not i or i.user_id != user.id:
        raise HTTPException(status_code=404, detail="Incident not found")
    return i


@router.get("/incidents/{incident_id}")
async def get_incident(incident_id: int, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    i = await _incident(db, user, incident_id)
    m = await db.get(Monitor, i.monitor_id)
    return incident_out(i, {i.monitor_id: m.name if m else "?"}, full=True)


@router.post("/incidents/{incident_id}/summarize")
async def summarize(incident_id: int, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    i = await uptime.summarize_incident(db, user, await _incident(db, user, incident_id))
    m = await db.get(Monitor, i.monitor_id)
    return incident_out(i, {i.monitor_id: m.name if m else "?"}, full=True)
