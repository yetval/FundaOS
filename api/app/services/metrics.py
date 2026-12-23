from __future__ import annotations

import asyncio
from typing import Any

import httpx

from ..agent.agent import founder_context
from ..agent.toolbox import runway
from ..integrations import mercury, stripe
from ..integrations.client import NotConnected, ProviderError
from ..models import User


def bank_runway(bank: dict[str, Any]) -> dict[str, Any]:
    """Runway from real bank data: cash divided by the average net outflow."""
    net_burn = bank.get("net_burn") or 0
    if net_burn <= 0:
        return {"runway_months": None, "net_burn": round(net_burn, 2), "note": "Money in covers money out (default alive)."}
    return {"runway_months": round(max(0, bank["cash"]) / net_burn, 1), "net_burn": round(net_burn, 2)}


def _reason(exc: BaseException, name: str) -> str:
    if isinstance(exc, httpx.HTTPError):
        return f"{name} didn't answer. Try again in a moment."
    if isinstance(exc, ProviderError):
        return str(exc)[:300]
    raise exc


async def business_metrics(user: User) -> dict[str, Any]:
    """Stripe metrics plus runway. Uses Mercury cash and burn when connected. Never raises for a missing connection."""
    out: dict[str, Any] = {"connected": True, "error": None}
    revenue, bank = await asyncio.gather(stripe.metrics(user.id), mercury.summary(user.id), return_exceptions=True)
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
        out.update(bank_runway(bank))
        out["cash_on_hand"] = bank["cash"]
        out["monthly_expenses"] = bank["monthly_out"]
        out["cash_source"] = "mercury"
        out["cash_as_of"] = bank.get("as_of")
    else:
        out.update(runway(founder_context(user), out.get("mrr")))
        out["cash_on_hand"] = user.cash_on_hand
        out["monthly_expenses"] = user.monthly_expenses
        out["cash_source"] = "manual"
    return out
