"""Which of the people waiting in the inbox pay, and how much. Asked for on its own, so the inbox never waits for Stripe."""

from __future__ import annotations

import asyncio
import time
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..integrations import stripe
from ..integrations.client import NotConnected, ProviderError
from ..models import Email, User
from . import inbox

MOST = 30  # people asked about in one go, the newest mail first
AT_ONCE = 4
KEEP_SECONDS = 600

_kept: dict[tuple[str, str], tuple[float, dict[str, Any] | None]] = {}


def forget(user_id: str) -> None:
    """After Stripe was unlinked, or linked to another account."""
    for key in [k for k in _kept if k[0] == user_id]:
        del _kept[key]


async def waiting(db: AsyncSession, user: User) -> dict[str, Any]:
    """The customers with open mail. `checked` is False when Stripe didn't answer for all of them."""
    rows = await db.execute(
        select(Email.from_email)
        .where(Email.user_id == user.id, inbox.in_view("open"), Email.from_email.is_not(None), or_(Email.lane.is_(None), Email.lane.in_(["urgent", "reply"])))
        .order_by(Email.received_at.desc())
        .limit(200)
    )
    investors = {a.lower() for a in user.investor_emails or []}
    people = [a for a in dict.fromkeys(a.lower() for a in rows.scalars()) if a not in investors][:MOST]
    room = asyncio.Semaphore(AT_ONCE)
    now = time.monotonic()
    for key in [k for k, (until, _) in _kept.items() if until <= now]:
        del _kept[key]

    async def look(address: str) -> dict[str, Any] | None:
        if kept := _kept.get((user.id, address)):
            return kept[1]
        async with room:
            found = await stripe.customer_by_email(user.id, address)
        if not get_settings().demo_mode:
            _kept[(user.id, address)] = (time.monotonic() + KEEP_SECONDS, found)
        return found

    answers = await asyncio.gather(*(look(a) for a in people), return_exceptions=True)
    failed = [a for a in answers if isinstance(a, BaseException)]
    if any(isinstance(f, NotConnected) for f in failed):
        return {"customers": [], "checked": True}
    if other := next((f for f in failed if not isinstance(f, ProviderError)), None):
        raise other
    # Under the address they wrote from, which is how the app finds them.
    return {"customers": [{**c, "email": a} for a, c in zip(people, answers, strict=True) if isinstance(c, dict)], "checked": not failed}
