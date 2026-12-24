"""Google Calendar through its secret iCal address: one read-only file, with no Google app review.

`between` returns events in the same shape as the Google Calendar API, with repeats written out.
The address is as good as a password, so it never goes into an error or a log.
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import re
import time
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone, tzinfo
from itertools import islice
from typing import Any
from urllib.parse import unquote, urlsplit
from zoneinfo import ZoneInfo

import httpx
from dateutil import tz as dateutil_tz
from dateutil.rrule import rrulestr

from ..config import get_settings
from .client import ProviderError, Rejected, Unreachable, unreachable

HOST = "calendar.google.com"
TIMEOUT = 45
MAX_BYTES = 30 * 1024 * 1024
MAX_EVENTS = 50  # same as the Calendar API request
MAX_REPEATS = 20_000  # a daily event for 50 years
CACHE_SECONDS = 300

HOW = "In Google Calendar's settings, open your calendar and copy the Secret address in iCal format."
KEEP = {
    "UID", "SUMMARY", "LOCATION", "STATUS", "DTSTART", "DTEND", "DURATION", "RRULE", "RDATE", "EXDATE",
    "RECURRENCE-ID", "SEQUENCE", "ATTENDEE", "X-GOOGLE-CONFERENCE",
}  # fmt: skip


@dataclass(frozen=True)
class Prop:
    params: dict[str, str]
    value: str


Event = dict[str, list[Prop]]


@dataclass
class Calendar:
    owner: str = ""
    zone: tzinfo = timezone.utc
    zones: dict[str, tzinfo | None] = field(default_factory=dict)
    vtimezones: str = ""
    events: list[Event] = field(default_factory=list)


def check_address(url: str) -> str:
    """Only Google's own host, so a pasted address can't point this computer somewhere else."""
    url = url.strip()
    try:
        parts = urlsplit(url)
    except ValueError:
        raise Rejected(f"That isn't a calendar address. {HOW}") from None
    if parts.scheme != "https" or parts.netloc.lower() != HOST or not url.isascii() or not url.isprintable():
        raise Rejected(f"The address should start with https://{HOST}/calendar/ical/. {HOW}")
    if not re.fullmatch(r"/calendar/ical/[^/]+/[^/]+/[^/]+\.ics", parts.path):
        raise Rejected(f"That's a different calendar link. {HOW}")
    if "/private-" not in parts.path:
        raise Rejected("That's the public address, which only works for public calendars. Copy the Secret address in iCal format.")
    return url


# ---- Download ----

_cache: dict[str, tuple[float, Calendar]] = {}
_lock = asyncio.Lock()


async def _download(url: str) -> bytes:
    data = bytearray()
    try:
        async with asyncio.timeout(TIMEOUT), httpx.AsyncClient(timeout=20, follow_redirects=False) as client:
            async with client.stream("GET", url) as resp:
                if resp.status_code == 429 or resp.status_code >= 500:
                    raise Unreachable("Google Calendar isn't answering right now. Try again in a few minutes.")
                if resp.status_code != 200:
                    raise Rejected("Google doesn't accept this calendar address. It may have been reset, so copy the Secret address in iCal format again.")
                async for chunk in resp.aiter_bytes():
                    data += chunk
                    if len(data) > MAX_BYTES:
                        raise ProviderError("This calendar is too big to read (over 30 MB).")
    except (httpx.HTTPError, TimeoutError):
        raise unreachable("Google Calendar") from None
    return bytes(data)


async def load(url: str, *, fresh: bool = False) -> Calendar:
    url = check_address(url)
    async with _lock:
        cached = _cache.get(url)
        if cached and not fresh and cached[0] > time.monotonic():
            return cached[1]
        data = await _download(url)
        calendar = await asyncio.to_thread(parse, data)
        owner = unquote(urlsplit(url).path.split("/")[3]).lower()
        calendar.owner = owner if "@" in owner else ""
        _cache.clear()
        _cache[url] = (time.monotonic() + CACHE_SECONDS, calendar)
        return calendar


async def check(url: str) -> None:
    """Raises Rejected, with the reason, when the address isn't a calendar Google will show."""
    await load(url, fresh=True)


# ---- Reading the file ----

_NAME = re.compile(r"[A-Za-z0-9-]+")
_PARAM = re.compile(r';([A-Za-z0-9-]+)=("[^"]*"|[^;:"]*)')


def _line(line: str) -> tuple[str, Prop] | None:
    name = _NAME.match(line)
    if not name:
        return None
    pos, params = name.end(), {}
    while found := _PARAM.match(line, pos):
        params[found[1].upper()] = found[2].strip('"')
        pos = found.end()
    if line[pos : pos + 1] != ":":
        return None
    return name[0].upper(), Prop(params, line[pos + 1 :])


def _text(value: str) -> str:
    return re.sub(r"\\(.)", lambda m: "\n" if m[1] in "nN" else m[1], value).strip()


def _zone(name: str) -> tzinfo | None:
    try:
        return ZoneInfo(name)
    except (KeyError, ValueError, OSError):
        return None


def parse(data: bytes) -> Calendar:
    # Long lines are folded by bytes, even in the middle of a letter, so join them before decoding.
    data = data.replace(b"\r\n", b"\n").replace(b"\n ", b"").replace(b"\n\t", b"")
    text = data.decode("utf-8-sig", "replace")
    if not text.lstrip().upper().startswith("BEGIN:VCALENDAR"):
        raise Rejected(f"Google didn't send a calendar for this address. {HOW}")
    calendar = Calendar()
    event: Event | None = None
    inside: list[str] = []
    zone_lines: list[str] = []
    for line in text.split("\n"):
        start = line[:6].upper()
        if start == "BEGIN:":
            inside.append(line[6:].strip().upper())
            if inside[-1] == "VEVENT":
                event = defaultdict(list)
        if "VTIMEZONE" in inside:
            zone_lines.append(line)
        if start == "BEGIN:":
            continue
        if line[:4].upper() == "END:":
            if inside and inside.pop() == "VEVENT" and event is not None:
                calendar.events.append(event)
                event = None
            continue
        if inside == ["VCALENDAR"] and line.upper().startswith("X-WR-TIMEZONE:"):
            calendar.zone = _zone(line[14:].strip()) or calendar.zone
        elif event is not None and inside[-1] == "VEVENT":  # not the alarms inside it
            found = _line(line)
            if found and found[0] in KEEP:
                event[found[0]].append(found[1])
    calendar.vtimezones = "\n".join(zone_lines)
    return calendar


def _named_zone(calendar: Calendar, name: str) -> tzinfo:
    if name not in calendar.zones:
        zone = _zone(name)
        if zone is None and calendar.vtimezones:  # a zone the file describes itself, common in Outlook invitations
            try:
                zone = dateutil_tz.tzical(io.StringIO(calendar.vtimezones)).get(name)
            except (ValueError, TypeError, AttributeError):
                zone = None
        calendar.zones[name] = zone
    return calendar.zones[name] or calendar.zone


def _when(calendar: Calendar, prop: Prop, value: str | None = None) -> datetime | date:
    value = (value or prop.value).strip().upper()
    if re.fullmatch(r"\d{8}", value):
        return datetime.strptime(value, "%Y%m%d").date()
    if value.endswith("Z"):
        return datetime.strptime(value, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
    zone = _named_zone(calendar, prop.params["TZID"]) if prop.params.get("TZID") else calendar.zone
    return datetime.strptime(value, "%Y%m%dT%H%M%S").replace(tzinfo=zone)


_DURATION = re.compile(r"([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?")


def _length(calendar: Calendar, event: Event, start: datetime) -> timedelta:
    length = timedelta(0)
    if event.get("DTEND"):
        end = _when(calendar, event["DTEND"][0])
        if isinstance(end, datetime):
            length = end.astimezone(timezone.utc) - start.astimezone(timezone.utc)
    elif event.get("DURATION") and (found := _DURATION.fullmatch(event["DURATION"][0].value.strip().upper())):
        weeks, days, hours, minutes, seconds = (int(g or 0) for g in found.groups()[1:])
        length = timedelta(weeks=weeks, days=days, hours=hours, minutes=minutes, seconds=seconds)
    return max(length, timedelta(0))


def _repeats(calendar: Calendar, event: Event, start: datetime, after: datetime, before: datetime) -> list[datetime]:
    """Starts between two moments. Counted in the event's own time zone, so 9:00 stays 9:00 when clocks change."""
    zone = start.tzinfo
    wall = start.replace(tzinfo=None)

    def local(value: datetime | date) -> datetime:
        if isinstance(value, datetime):
            return value.astimezone(zone).replace(tzinfo=None)
        return datetime.combine(value, wall.time())

    first, last = local(after) - timedelta(days=1), local(before) + timedelta(days=1)
    starts = {wall}
    for prop in event.get("RRULE", []):
        rule = prop.value.strip().upper()
        if not re.search(r"FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)\b", rule):  # Google Calendar has no others
            continue
        until = re.search(r"UNTIL=([0-9TZ]+)", rule)
        if until:
            end = _when(calendar, Prop({}, until[1]))
            end = datetime.combine(end, datetime.max.time()) if not isinstance(end, datetime) else local(end) if until[1].endswith("Z") else end.replace(tzinfo=None)
            if end < first:
                continue
            rule = rule.replace(until[0], f"UNTIL={end:%Y%m%dT%H%M%S}")
        for found in islice(rrulestr(rule, dtstart=wall), MAX_REPEATS):
            if found > last:
                break
            if found >= first:
                starts.add(found)
    for prop in event.get("RDATE", []):
        starts.update(local(_when(calendar, prop, v.split("/")[0])) for v in prop.value.split(","))
    for prop in event.get("EXDATE", []):
        for value in prop.value.split(","):
            starts.discard(local(_when(calendar, prop, value)))
    return [s.replace(tzinfo=zone) for s in starts if first <= s <= last]


def _attendee(calendar: Calendar, prop: Prop, mine: set[str]) -> dict[str, Any]:
    address = re.sub(r"(?i)^mailto:", "", prop.value.strip()).lower()
    if "@" not in address:
        return {}
    name = _text(prop.params.get("CN", ""))
    return {
        "email": address,
        "displayName": name if name and name.lower() != address else None,
        "self": address in mine,
        "responseStatus": prop.params.get("PARTSTAT", "").lower(),
        "resource": prop.params.get("CUTYPE", "").upper() in ("RESOURCE", "ROOM") or address.endswith("@resource.calendar.google.com"),
    }


def _id(uid: str, original: datetime | None) -> str:
    """The Calendar API's own id where possible, and always safe in a web address."""
    base = uid.removesuffix("@google.com")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,200}", base):
        base = "ics" + hashlib.sha256(uid.encode()).hexdigest()[:32]
    return f"{base}_{original.astimezone(timezone.utc):%Y%m%dT%H%M%SZ}" if original else base


def between(calendar: Calendar, after: datetime, before: datetime) -> list[dict[str, Any]]:
    """Events that touch the window, in order, shaped like the Calendar API's."""
    changed: dict[str, dict[datetime, Event]] = defaultdict(dict)
    whole: dict[str, Event] = {}

    def value(event: Event, name: str) -> str:
        return event[name][0].value.strip() if event.get(name) else ""

    def version(event: Event | None) -> int:
        number = value(event, "SEQUENCE") if event else "-1"
        return int(number) if re.fullmatch(r"-?\d{1,9}", number) else 0

    for event in calendar.events:
        try:
            uid = value(event, "UID")
            start = _when(calendar, event["DTSTART"][0]) if event.get("DTSTART") else None
            if event.get("RECURRENCE-ID"):
                original = _when(calendar, event["RECURRENCE-ID"][0])
                if isinstance(original, datetime):
                    changed[uid][original.astimezone(timezone.utc)] = event
            elif isinstance(start, datetime) and version(event) >= version(whole.get(uid)):
                whole[uid] = event
        except (ValueError, OverflowError):  # one broken entry shouldn't hide the rest
            continue

    found: list[tuple[datetime, dict[str, Any]]] = []
    settings = get_settings()
    mine = {a.strip().lower() for a in (calendar.owner, settings.gmail_address or "") if a.strip()}

    def add(event: Event, start: datetime, length: timedelta, original: datetime | None) -> None:
        begins = start.astimezone(timezone.utc)
        ends = begins + length
        if begins >= before or (ends <= after and not (ends == begins == after)):
            return
        link = value(event, "X-GOOGLE-CONFERENCE")
        shown = {
            "id": _id(value(event, "UID"), original),
            "status": value(event, "STATUS").lower(),
            "summary": _text(value(event, "SUMMARY")),
            "location": _text(value(event, "LOCATION")) or None,
            "start": {"dateTime": begins.astimezone(calendar.zone).isoformat()},
            "end": {"dateTime": ends.astimezone(calendar.zone).isoformat()},
            "attendees": [_attendee(calendar, p, mine) for p in event.get("ATTENDEE", [])],
            "hangoutLink": link if link.startswith("https://") else None,
        }
        if shown["status"] != "cancelled":
            found.append((begins, shown))

    for uid, event in whole.items():
        try:
            start = _when(calendar, event["DTSTART"][0])
            assert isinstance(start, datetime)
            length = _length(calendar, event, start)
            if not event.get("RRULE") and not event.get("RDATE"):
                if start.astimezone(timezone.utc) not in changed[uid]:
                    add(event, start, length, None)
                continue
            for repeat in _repeats(calendar, event, start, after - length, before):
                if repeat.astimezone(timezone.utc) not in changed[uid]:
                    add(event, repeat, length, repeat)
        except (ValueError, TypeError, OverflowError):
            continue
    for events in changed.values():
        for original, event in events.items():
            try:
                start = _when(calendar, event["DTSTART"][0]) if event.get("DTSTART") else None
                if isinstance(start, datetime):
                    add(event, start, _length(calendar, event, start), original)
            except (ValueError, OverflowError):
                continue
    found.sort(key=lambda e: e[0])
    return [e for _, e in found[:MAX_EVENTS]]
