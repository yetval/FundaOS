"""People in the inbox who may become customers: they ask about price, a demo, a trial or a bigger plan."""

from __future__ import annotations

import asyncio
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..integrations import stripe
from ..integrations.client import NotConnected, ProviderError
from ..models import Email, User
from .inbox import OPEN
from .raising import _AUTOMATED, _FUND_DOMAIN

DAYS = 45
LIMIT = 12
_ASKS: list[tuple[str, re.Pattern[str]]] = [
    ("Enterprise", re.compile(r"\benterprise\b|\bSSO\b|\bSAML\b|\bseats\b|procurement|security review", re.I)),
    ("Pricing", re.compile(r"pricing|\bquote\b|how much (?:is|does|would)|price for|discount", re.I)),
    ("Demo", re.compile(r"\bdemo\b|walk (?:me|us) through|see it in action", re.I)),
    ("Trial", re.compile(r"\btrial\b|evaluat(?:e|ing)|upgrade", re.I)),
    ("Partnership", re.compile(r"partnership|reseller|integrat(?:e|ion) with (?:our|your)", re.I)),
]


def asks_for(e: Email, investors: set[str]) -> list[str]:
    address = (e.from_email or "").lower()
    if not address or address in investors or _AUTOMATED.search(address) or _FUND_DOMAIN.search(address.rsplit("@", 1)[-1]):
        return []
    text = f"{e.subject or ''}\n{e.body or ''}"
    return [name for name, words in _ASKS if words.search(text)]


async def _plan(user: User, address: str) -> str | None:
    try:
        customer = await stripe.customer_by_email(user.id, address)
    except (NotConnected, ProviderError):
        return None
    if not customer:
        return None
    return ", ".join(p for p in customer.get("plans") or [] if p) or None


async def find(db: AsyncSession, user: User) -> list[dict[str, Any]]:
    since = datetime.now(timezone.utc) - timedelta(days=DAYS)
    rows = (
        await db.execute(select(Email).where(Email.user_id == user.id, Email.received_at >= since, Email.lane != "fyi").order_by(Email.received_at.desc()).limit(300))
    ).scalars()
    known = {a.lower() for a in user.investor_emails or []}
    out: dict[str, dict[str, Any]] = {}
    for e in rows:
        wants = asks_for(e, known)
        address = (e.from_email or "").lower()
        if not wants or address in out or len(out) >= LIMIT:
            continue
        out[address] = {
            "email_id": e.id,
            "name": e.from_name or address,
            "email": address,
            "wants": wants,
            "subject": e.subject,
            "at": e.received_at.isoformat() if e.received_at else None,
            "answered": e.status == "sent",
            "waiting": e.status in OPEN,  # marked done is not answered, but nobody is waiting either
        }
    for lead, plan in zip(out.values(), await asyncio.gather(*(_plan(user, a) for a in out)), strict=True):
        lead["plan"] = plan
    return sorted(out.values(), key=lambda lead: lead["answered"])  # keeps newest first within each half
