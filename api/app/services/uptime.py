from __future__ import annotations

import math
import time
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import or_, select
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
Never give a time of day: the times you see are UTC, and the app shows them on the founder's own clock beside your text. Say how long things took instead.
Reply with the explanation only."""


def _minutes_down(incident: Incident) -> int | None:
    return int((incident.resolved_at - incident.started_at).total_seconds() // 60) if incident.resolved_at else None


async def summarize_incident(db: AsyncSession, user: User, incident: Incident, *, ai: bool = True) -> Incident:
    m = await db.get(Monitor, incident.monitor_id)
    first_error = f"First error: {incident.cause}."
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
        if not result.text.strip():  # an empty answer must not take the place of an explanation
            raise llm.NoAnswer("No explanation came back")
        incident.summary = result.text
    elif not incident.summary or incident.summary.endswith(first_error):  # says less than an explanation, so it only replaces itself
        duration = _minutes_down(incident)
        span = f"for about {duration} minutes" if duration is not None else "and is still down"
        incident.summary = f"{m.name if m else 'A monitor'} failed {span}. {first_error}"
    await db.commit()
    return incident


async def summarize_recovery(db: AsyncSession, user: User, incident: Incident) -> Incident:
    """The automatic summary when a site comes back. Plain wording if the AI fails, so there is always one."""
    before = incident.summary
    try:
        await summarize_incident(db, user, incident)
    except llm.ERRORS as exc:
        print(f"[uptime] AI summary failed: {exc.__class__.__name__}")
        await summarize_incident(db, user, incident, ai=False)
    if before and incident.summary == before:  # explained while the site was down, so the end is missing
        incident.summary = f"{before} It came back up after about {_minutes_down(incident)} minutes."
        await db.commit()
    return incident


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


Span = tuple[datetime, datetime]


def _overlap(a: list[Span], b: list[Span]) -> float:
    """Seconds covered by both. Neither list overlaps itself."""
    return sum(max(0.0, (min(x[1], y[1]) - max(x[0], y[0])).total_seconds()) for x in a for y in b)


def watched_spans(times: list[datetime], every: int) -> list[Span]:
    """When somebody was looking. A longer pause than a few checks means FundaOS was closed, and nobody knows what happened."""
    longest = timedelta(seconds=max(300, 3 * every + TIMEOUT))
    spans: list[Span] = []
    for at in sorted(times):
        if spans and at - spans[-1][1] <= longest:
            spans[-1] = (spans[-1][0], at)
        else:
            spans.append((at, at))
    return spans


async def uptime(db: AsyncSession, monitor_id: int, hours: int = 24) -> tuple[float | None, int]:
    """The share of the watched time a site was up, and how many minutes that was. None before two checks in a row."""
    now = datetime.now(timezone.utc)
    since = now - timedelta(hours=hours)
    times = list((await db.execute(select(Check.checked_at).where(Check.monitor_id == monitor_id, Check.checked_at >= since))).scalars())
    incidents = (
        await db.execute(
            select(Incident).where(Incident.monitor_id == monitor_id, or_(Incident.resolved_at.is_(None), Incident.resolved_at > since)).order_by(Incident.started_at)
        )
    ).scalars().all()
    # An outage keeps its own log, so its checks count even where the raw ones are gone.
    times += [at for i in incidents for e in i.log or [] if (at := datetime.fromisoformat(e["at"])) >= since]
    spans = watched_spans(times, get_settings().uptime_interval_seconds)
    watched = sum((end - start).total_seconds() for start, end in spans)
    if not watched:
        return None, 0
    down = min(watched, _overlap(spans, [(max(since, i.started_at), i.resolved_at or now) for i in incidents]))
    # Rounded down, so a site that was down for a moment never shows 100%.
    return math.floor(10_000 * (watched - down) / watched) / 100, round(watched / 60)
