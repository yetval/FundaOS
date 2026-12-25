from __future__ import annotations

import asyncio
import ipaddress
import math
import re
import socket
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

import httpx
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm, setup
from ..agent.agent import run_agent
from ..config import get_settings
from ..models import Check, Incident, Monitor, User

TIMEOUT = 15.0  # for a whole look, however slowly the site answers
AGAIN_SECONDS = 6.0  # a site that failed gets a second look after this, because one lost answer is not an outage
AT_ONCE = 5
REDIRECTS = 10
EXPLAIN_SECONDS = 60
LOG_LINES = 200


def _offline(url: str) -> bool:
    """True when this computer has no network at all, so a site that doesn't answer says nothing. Nothing is sent to find out."""
    if (urlsplit(url).hostname or "") in ("localhost", "127.0.0.1", "::1"):
        return False
    for family, address in ((socket.AF_INET, "192.0.2.1"), (socket.AF_INET6, "2001:db8::1")):
        try:
            with socket.socket(family, socket.SOCK_DGRAM) as s:
                s.connect((address, 9))  # only looks for a way there
            return False
        except OSError:
            continue
    return True


def _why(exc: Exception) -> str:
    """What went wrong, for the founder first. What the network said comes after it, for whoever fixes it."""
    said = " ".join(str(exc).split())[:160]
    if isinstance(exc, (httpx.TimeoutException, TimeoutError)):
        return f"No answer in {TIMEOUT:.0f} seconds"
    if isinstance(exc, httpx.TooManyRedirects):
        return said
    if "SSL" in said or "certificate" in said.lower():
        return f"No secure connection ({said})"
    if re.search(r"nodename|name or service|getaddrinfo|name resolution", said, re.I):
        return "The address wasn't found"
    if isinstance(exc, httpx.ConnectError):
        return f"Couldn't connect ({said})" if said else "Couldn't connect"
    return f"{exc.__class__.__name__}: {said}"


async def _at_home(host: str) -> bool:
    """Whether a name leads to this computer or its own network. A name nobody knows doesn't."""
    try:
        found = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
        return any(not ipaddress.ip_address(at[0].partition("%")[0]).is_global for *_, at in found)
    except (OSError, ValueError):
        return False


async def _status(client: httpx.AsyncClient, url: str) -> tuple[int, str]:
    """What a site answers in the end. Only the first lines are read, or one that never stops sending would never end.

    An address on the founder's own network is fine when they typed it. A site on the internet can't send the look there."""
    request = client.build_request("GET", url, headers={"User-Agent": "FundaOS-Uptime/0.1"})
    typed = request.url.host
    for _ in range(REDIRECTS + 1):
        resp = await client.send(request, stream=True)
        await resp.aclose()
        to = resp.next_request
        if to is None or (to.url.host != typed and await _at_home(to.url.host) and not await _at_home(typed)):
            return resp.status_code, resp.reason_phrase
        request = to
    raise httpx.TooManyRedirects("It keeps sending visitors on to another address", request=request)


async def probe(url: str) -> tuple[bool, int | None, int, str | None]:
    if get_settings().demo_mode:
        from ..integrations.demo import demo_probe

        if (fake := demo_probe(url)) is not None:
            return fake
    start = time.monotonic()
    try:
        async with asyncio.timeout(TIMEOUT), httpx.AsyncClient(timeout=TIMEOUT) as client:
            status, reason = await _status(client, url)
        latency = int((time.monotonic() - start) * 1000)
        ok = status < 400
        return ok, status, latency, None if ok else f"HTTP {status} {reason}"
    except (httpx.HTTPError, httpx.InvalidURL, ValueError, TimeoutError) as exc:
        latency = int((time.monotonic() - start) * 1000)
        return False, None, latency, _why(exc)


Look = tuple[bool, int | None, int, str | None]


async def look(url: str, known_down: bool) -> Look:
    """A look at a site, and a second one before it counts as down."""
    seen = await probe(url)
    if seen[0] or known_down:
        return seen
    await asyncio.sleep(AGAIN_SECONDS)
    return await probe(url)


def _log_entry(c: Check) -> dict:
    return {"at": c.checked_at.isoformat(), "ok": c.ok, "status": c.status_code, "latency_ms": c.latency_ms, "error": c.error}


async def check_monitor(db: AsyncSession, m: Monitor, seen: Look | None = None) -> Incident | None:
    """Look at one monitor, record the check, open or close an incident. Returns a newly resolved incident."""
    ok, status, latency, error = seen or await look(m.url, m.last_status == "down")
    if not ok and status is None and _offline(m.url):
        return None  # a laptop without Wi-Fi is not an outage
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
        open_incident.log = [*(open_incident.log or []), _log_entry(check)][-LOG_LINES:]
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


def _lasted(incident: Incident) -> str:
    minutes, watched = outage(incident, datetime.now(timezone.utc))
    return f"{'about' if watched else 'at least'} {minutes} minute{'' if minutes == 1 else 's'}"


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
            f"Down for: {_lasted(incident)}{'' if outage(incident, datetime.now(timezone.utc))[1] else ', FundaOS was closed for part of it'}\n"
            f"First error: {incident.cause}\n\nCheck log:\n{log_lines}"
        )
        result = await run_agent(user, [{"role": "user", "content": prompt}], extra_system=INCIDENT_INSTRUCTIONS, effort="low")
        if not result.text.strip():  # an empty answer must not take the place of an explanation
            raise llm.NoAnswer("No explanation came back")
        incident.summary = result.text
    elif not incident.summary or incident.summary.endswith(first_error):  # says less than an explanation, so it only replaces itself
        span = f"for {_lasted(incident)}" if incident.resolved_at else "and is still down"
        incident.summary = f"{m.name if m else 'A monitor'} failed {span}. {first_error}"
    await db.commit()
    return incident


async def summarize_recovery(db: AsyncSession, user: User, incident: Incident) -> Incident:
    """The automatic summary when a site comes back. Plain wording if the AI fails, so there is always one."""
    before = incident.summary
    try:
        async with asyncio.timeout(EXPLAIN_SECONDS):  # the next checks wait for this
            await summarize_incident(db, user, incident)
    except (TimeoutError, *llm.ERRORS) as exc:
        print(f"[uptime] AI summary failed: {exc.__class__.__name__}")
        await summarize_incident(db, user, incident, ai=False)
    if before and incident.summary == before:  # explained while the site was down, so the end is missing
        incident.summary = f"{before} It came back up after {_lasted(incident)}."
        await db.commit()
    return incident


async def run_all_checks(db: AsyncSession, user_id: str | None = None) -> int:
    """Check every site, or one founder's. Returns how many there are."""
    monitors = (await db.execute(select(Monitor).where(Monitor.user_id == user_id) if user_id else select(Monitor))).scalars().all()
    await db.commit()
    room = asyncio.Semaphore(AT_ONCE)

    async def one(m: Monitor) -> Look:
        async with room:
            return await look(m.url, m.last_status == "down")

    # Side by side, so a site that takes its time doesn't keep the others waiting.
    looks = await asyncio.gather(*(one(m) for m in monitors), return_exceptions=True)
    for (id, url), seen in zip([(m.id, m.url) for m in monitors], looks, strict=True):
        try:
            if isinstance(seen, BaseException):
                raise seen
            m = await db.get(Monitor, id, populate_existing=True)
            if m is None or m.url != url:  # removed while it was being looked at
                continue
            resolved = await check_monitor(db, m, seen)
            if resolved:
                user = await db.get(User, m.user_id)
                if user:
                    await setup.use(db, user)
                    await summarize_recovery(db, user, resolved)
        except Exception as exc:
            print(f"[uptime] monitor {id} check failed: {exc.__class__.__name__}: {exc}")
            await db.rollback()
    # Keep 7 days of raw checks
    cutoff = datetime.now(timezone.utc) - timedelta(days=7)
    from sqlalchemy import delete

    await db.execute(delete(Check).where(Check.checked_at < cutoff))
    await db.commit()
    return len(monitors)


Span = tuple[datetime, datetime]


def _overlap(a: list[Span], b: list[Span]) -> float:
    """Seconds covered by both. Neither list overlaps itself."""
    return sum(max(0.0, (min(x[1], y[1]) - max(x[0], y[0])).total_seconds()) for x in a for y in b)


def _longest(every: int) -> timedelta:
    """The longest pause between two checks that is nothing special."""
    return timedelta(seconds=max(300, 3 * every + TIMEOUT))


def is_stale(m: Monitor, now: datetime) -> bool:
    """Whether what is known about a site is old, so it must not be shown as what is true now."""
    return m.last_checked_at is not None and now - m.last_checked_at > _longest(get_settings().uptime_interval_seconds)


def watched_spans(times: list[datetime], every: int) -> list[Span]:
    """When somebody was looking. A longer pause than a few checks means FundaOS was closed, and nobody knows what happened."""
    longest = _longest(every)
    spans: list[Span] = []
    for at in sorted(times):
        if spans and at - spans[-1][1] <= longest:
            spans[-1] = (spans[-1][0], at)
        else:
            spans.append((at, at))
    return spans


def outage(incident: Incident, now: datetime) -> tuple[int, bool]:
    """Minutes a site was seen down, and whether FundaOS was watching all along. If not, it was down for at least that long."""
    start, end = incident.started_at, incident.resolved_at or now
    log = [datetime.fromisoformat(e["at"]) for e in incident.log or []]
    times = [start, *(at for at in log if start <= at <= end), end]
    if len(log) >= LOG_LINES and log[0] > start:  # the first lines made room for later ones
        times += [start + timedelta(minutes=n) for n in range(int((log[0] - start).total_seconds() // 60) + 1)]
    spans = watched_spans(times, get_settings().uptime_interval_seconds) if log else [(start, end)]
    return max(1, round(sum((b - a).total_seconds() for a, b in spans) / 60)), len(spans) == 1


async def _seen(db: AsyncSession, monitor_id: int, since: datetime, now: datetime) -> tuple[list[Span], list[Span]]:
    """When a site was watched since then, and when it was down."""
    times = list((await db.execute(select(Check.checked_at).where(Check.monitor_id == monitor_id, Check.checked_at >= since))).scalars())
    incidents = (
        await db.execute(
            select(Incident).where(Incident.monitor_id == monitor_id, or_(Incident.resolved_at.is_(None), Incident.resolved_at > since)).order_by(Incident.started_at)
        )
    ).scalars().all()
    # An outage keeps its own log, so its checks count even where the raw ones are gone.
    times += [at for i in incidents for e in i.log or [] if (at := datetime.fromisoformat(e["at"])) >= since]
    return watched_spans(times, get_settings().uptime_interval_seconds), [(max(since, i.started_at), i.resolved_at or now) for i in incidents]


async def uptime(db: AsyncSession, monitor_id: int, hours: int = 24) -> tuple[float | None, int]:
    """The share of the watched time a site was up, and how many minutes that was. None before two checks in a row."""
    now = datetime.now(timezone.utc)
    spans, outages = await _seen(db, monitor_id, now - timedelta(hours=hours), now)
    watched = sum((end - start).total_seconds() for start, end in spans)
    if not watched:
        return None, 0
    down = min(watched, _overlap(spans, outages))
    # Rounded down, so a site that was down for a moment never shows 100%.
    return math.floor(10_000 * (watched - down) / watched) / 100, round(watched / 60)


async def by_hour(db: AsyncSession, monitor_id: int, hours: int = 24) -> list[int | None]:
    """The minutes a site was down in each of the last hours, oldest first. None for an hour nobody watched."""
    now = datetime.now(timezone.utc)
    since = now - timedelta(hours=hours)
    spans, outages = await _seen(db, monitor_id, since, now)
    out: list[int | None] = []
    for n in range(hours):
        hour = (since + timedelta(hours=n), since + timedelta(hours=n + 1))
        seen = [(max(a, hour[0]), min(b, hour[1])) for a, b in spans if a < hour[1] and b > hour[0]]
        down = _overlap(seen, outages)
        # A look or two says nothing about an hour.
        out.append(max(1, round(down / 60)) if down else 0 if _overlap(seen, [hour]) >= 60 else None)
    return out
