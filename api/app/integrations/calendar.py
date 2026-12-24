"""Google Calendar: today's meetings, so each one can come with prep."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any

from ..config import get_settings
from .client import client_or_pasted

MAX_PAGES = 10


NOT_MEETINGS = {"outOfOffice", "workingLocation", "focusTime", "birthday"}


def parse_event(ev: dict[str, Any]) -> dict[str, Any] | None:
    if ev.get("status") == "cancelled" or ev.get("eventType") in NOT_MEETINGS:
        return None
    if any(a.get("self") and a.get("responseStatus") == "declined" for a in ev.get("attendees") or []):
        return None
    start = (ev.get("start") or {}).get("dateTime")
    if not start:  # all-day events are not meetings
        return None
    attendees = [
        {"email": (a.get("email") or "").lower(), "name": a.get("displayName")}
        for a in ev.get("attendees") or []
        if a.get("email") and not a.get("self") and not a.get("resource")
    ]
    return {
        "id": ev.get("id"),
        "title": ev.get("summary") or "(no title)",
        "start": start,
        "end": (ev.get("end") or {}).get("dateTime"),
        "location": ev.get("location"),
        "attendees": attendees,
        "link": ev.get("hangoutLink") or ev.get("htmlLink"),
    }


async def events_between(user_id: str, start: datetime, end: datetime) -> list[dict[str, Any]]:
    if get_settings().demo_mode:
        from .demo import demo_calendar_today

        return sorted(demo_calendar_today(start), key=lambda e: e["start"])
    client = await client_or_pasted(user_id, "calendar")
    if client is None:
        from . import calendar_ics

        calendar = await calendar_ics.load(get_settings().calendar_ics_url or "")
        found = await asyncio.to_thread(calendar_ics.between, calendar, start, end)
        return [e for e in map(parse_event, found) if e]
    params = {
        "timeMin": start.isoformat(),
        "timeMax": end.isoformat(),
        "singleEvents": "true",
        "orderBy": "startTime",
        "maxResults": 50,
    }
    found: list[dict[str, Any]] = []
    for _ in range(MAX_PAGES):  # Google may send fewer than it has, and even an empty page, with a token for the rest
        page = await client.get("/calendar/v3/calendars/primary/events", params=params) or {}
        found += page.get("items", [])
        if not page.get("nextPageToken"):
            break
        params["pageToken"] = page["nextPageToken"]
    return [e for e in map(parse_event, found) if e]


async def today(user_id: str, tz_offset_minutes: int = 0) -> list[dict[str, Any]]:
    """Events for the founder's local day. tz_offset_minutes is minutes east of UTC."""
    offset = timedelta(minutes=tz_offset_minutes)
    local_now = datetime.now(timezone.utc) + offset
    day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0) - offset
    return await events_between(user_id, day_start, day_start + timedelta(days=1))
