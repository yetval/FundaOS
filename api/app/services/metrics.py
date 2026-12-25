from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from ..agent.agent import founder_context
from ..agent.toolbox import runway
from ..integrations import mercury, stripe
from ..integrations.client import NotConnected, ProviderError
from ..models import User
from .spending import bank_runway


OLD = timedelta(days=31)


def _reason(exc: BaseException, name: str) -> str:
    if isinstance(exc, httpx.HTTPError):
        return f"{name} didn't answer. Try again in a moment."
    if isinstance(exc, ProviderError):
        return str(exc)[:300]
    raise exc


def _dollars(m: dict[str, Any]) -> float | None:
    """Revenue that can be set against cash and costs, which are in dollars. Nobody gave a rate for any other currency."""
    return m.get("mrr") if (m.get("currency") or "usd") == "usd" else None


def _is_old(m: dict[str, Any]) -> bool:
    """Numbers typed in long ago. Money was spent since, so the runway they give is too long."""
    at = m.get("cash_as_of") if m.get("cash_source") == "manual" else None
    return bool(at) and datetime.now(timezone.utc) - datetime.fromisoformat(at) > OLD


def _runway_notes(m: dict[str, Any], bank: list[str]) -> list[str]:
    """What the runway leaves out, or stands on, that the founder can't see in the number."""
    if m["cash_source"] == "mercury":
        return bank
    notes = ["Mercury didn't answer, so this is from the numbers you entered."] if m.get("bank_error") else []
    if _is_old(m):
        notes.append("Your cash and costs are over a month old.")
    if m["error"]:
        notes.append("Stripe didn't answer, so revenue counts as zero.")
    if m.get("mrr") and _dollars(m) is None:
        notes.append(f"Your revenue is in {m['currency'].upper()} and isn't counted, because your cash and costs are in dollars.")
    return notes


def runway_is_solid(m: dict[str, Any]) -> bool:
    """Whether the runway can be told to somebody else. Not when an account it needs didn't answer."""
    return not _is_old(m) and not m.get("bank_error") and not (m.get("cash_source") == "manual" and m.get("error"))


async def business_metrics(user: User) -> dict[str, Any]:
    """Stripe metrics plus runway. Uses Mercury cash and burn when connected. Never raises for a missing connection."""
    out: dict[str, Any] = {"connected": True, "error": None}
    offset = user.tz_offset or 0
    revenue, bank = await asyncio.gather(stripe.metrics(user.id), mercury.summary(user.id, offset), return_exceptions=True)
    if isinstance(revenue, NotConnected):
        out.update({"connected": False, "mrr": None})
    elif isinstance(revenue, BaseException):
        out.update({"error": _reason(revenue, "Stripe"), "mrr": None})
    else:
        out.update(revenue)

    if isinstance(bank, BaseException):
        if not isinstance(bank, NotConnected):
            out["bank_error"] = _reason(bank, "Mercury")
        bank = None

    if bank:
        out.update(bank_runway(bank, (datetime.now(timezone.utc) + timedelta(minutes=offset)).date()))
        out["cash_on_hand"] = bank["cash"]
        out["monthly_expenses"] = bank["monthly_out"]
        out["cash_source"] = "mercury"
        out["cash_as_of"] = bank.get("as_of")
        out["spending"] = {"history": bank.get("history") or [], "projection": bank.get("projection"), "window_days": bank.get("window_days")}
    else:
        out.update(runway(founder_context(user), _dollars(out)))
        out["cash_on_hand"] = user.cash_on_hand
        out["monthly_expenses"] = user.monthly_expenses
        out["cash_source"] = "manual"
        out["cash_as_of"] = user.numbers_as_of.isoformat() if user.numbers_as_of else None
    out["runway_notes"] = _runway_notes(out, (bank or {}).get("notes") or [])
    return out
