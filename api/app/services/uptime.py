from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm, setup
from ..agent.agent import run_agent
from ..config import get_settings
from ..models import Check, Incident, Monitor, User

TIMEOUT = 15.0


async def probe(url: str) -> tuple[bool, int | None, int, str | None]:
    if get_settings().demo_mode:
        from ..integrations.demo import demo_probe

        if (fake := demo_probe(url)) is not None:
            return fake
    start = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=True) as client:
            resp = await client.get(url, headers={"User-Agent": "FundaOS-Uptime/0.1"})
        latency = int((time.monotonic() - start) * 1000)
        ok = resp.status_code < 400
        return ok, resp.status_code, latency, None if ok else f"HTTP {resp.status_code} {resp.reason_phrase}"
    except (httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:
        latency = int((time.monotonic() - start) * 1000)
        return False, None, latency, f"{exc.__class__.__name__}: {str(exc)[:200]}"


def _log_entry(c: Check) -> dict:
    return {"at": c.checked_at.isoformat(), "ok": c.ok, "status": c.status_code, "latency_ms": c.latency_ms, "error": c.error}


async def check_monitor(db: AsyncSession, m: Monitor) -> Incident | None:
    """Probe one monitor, record the check, open or close an incident. Returns a newly resolved incident."""
    ok, status, latency, error = await probe(m.url)
    now = datetime.now(timezone.utc)
    check = Check(monitor_id=m.id, checked_at=now, ok=ok, status_code=status, latency_ms=latency, error=error)
    db.add(check)
    m.last_status = "up" if ok else "down"
    m.last_checked_at = now
    m.last_latency_ms = latency

    open_incident = (
        await db.execute(select(Incident).where(Incident.monitor_id == m.id, Incident.resolved_at.is_(None)))
    ).scalars().first()
    resolved = None
    if not ok and open_incident is None:
        prev = (
            await db.execute(select(Check).where(Check.monitor_id == m.id).order_by(Check.checked_at.desc()).limit(3))
        ).scalars().all()
        db.add(
            Incident(
                user_id=m.user_id,
                monitor_id=m.id,
                started_at=now,
                cause=error,
                log=[_log_entry(c) for c in reversed(prev)] + [_log_entry(check)],
            )
        )
    elif open_incident is not None:
        open_incident.log = [*(open_incident.log or []), _log_entry(check)][-200:]
        if ok:
            open_incident.resolved_at = now
            resolved = open_incident
    await db.commit()
    return resolved


INCIDENT_INSTRUCTIONS = """Explain this website incident to a non-technical founder in 2 to 4 plain-English sentences:
what broke, for how long, the most likely cause from the log, and whether anything needs doing now.
Check github_activity for deploys shortly before the incident started and mention one if it lines up.
Reply with the explanation only."""


async def summarize_incident(db: AsyncSession, user: User, incident: Incident, *, ai: bool = True) -> Incident:
    m = await db.get(Monitor, incident.monitor_id)
    duration = None
    if incident.resolved_at:
        duration = int((incident.resolved_at - incident.started_at).total_seconds() // 60)
    if ai and llm.available():
        log_lines = "\n".join(
            f"{e['at']} ok={e['ok']} status={e['status']} latency={e['latency_ms']}ms {e['error'] or ''}" for e in (incident.log or [])
        )
        prompt = (
            f"Monitor: {m.name if m else '?'} ({m.url if m else '?'})\nStarted: {incident.started_at.isoformat()}\n"
            f"Resolved: {incident.resolved_at.isoformat() if incident.resolved_at else 'still down'}\n"
            f"First error: {incident.cause}\n\nCheck log:\n{log_lines}"
        )
        result = await run_agent(user, [{"role": "user", "content": prompt}], extra_system=INCIDENT_INSTRUCTIONS, effort="low")
        incident.summary = result.text
    else:
        span = f"for about {duration} minutes" if duration is not None else "and is still down"
        incident.summary = f"{m.name if m else 'A monitor'} failed {span}. First error: {incident.cause}."
    await db.commit()
    return incident


async def summarize_recovery(db: AsyncSession, user: User, incident: Incident) -> Incident:
    """The automatic summary when a site comes back. Plain wording if the AI fails, so there is always one."""
    try:
        return await summarize_incident(db, user, incident)
    except llm.ERRORS as exc:
        print(f"[uptime] AI summary failed: {exc.__class__.__name__}")
        return await summarize_incident(db, user, incident, ai=False)


async def run_all_checks(db: AsyncSession) -> None:
    monitors = (await db.execute(select(Monitor))).scalars().all()
    for m in monitors:
        try:
            resolved = await check_monitor(db, m)
            if resolved:
                user = await db.get(User, m.user_id)
                if user:
                    await setup.use(db, user)
                    await summarize_recovery(db, user, resolved)
        except Exception as exc:
            print(f"[uptime] monitor {m.id} check failed: {exc.__class__.__name__}: {exc}")
            await db.rollback()
    # Keep 7 days of raw checks
    cutoff = datetime.now(timezone.utc) - timedelta(days=7)
    from sqlalchemy import delete

    await db.execute(delete(Check).where(Check.checked_at < cutoff))
    await db.commit()


async def uptime_pct(db: AsyncSession, monitor_id: int, hours: int = 24) -> float | None:
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    rows = (await db.execute(select(Check.ok).where(Check.monitor_id == monitor_id, Check.checked_at >= since))).scalars().all()
    if not rows:
        return None
    return round(100.0 * sum(1 for r in rows if r) / len(rows), 2)
