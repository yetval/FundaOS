from __future__ import annotations

from typing import Any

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
    return {"runway_months": round(bank["cash"] / net_burn, 1), "net_burn": round(net_burn, 2)}


async def business_metrics(user: User) -> dict[str, Any]:
    """Stripe metrics plus runway. Uses Mercury cash and burn when connected. Never raises for a missing connection."""
    out: dict[str, Any] = {"connected": True, "error": None}
    try:
        out.update(await stripe.metrics(user.id))
    except NotConnected:
        out.update({"connected": False, "mrr": None})
    except ProviderError as exc:
        out.update({"error": str(exc)[:300], "mrr": None})

    bank = None
    try:
        bank = await mercury.summary(user.id)
    except NotConnected:
        pass
    except ProviderError as exc:
        out["bank_error"] = str(exc)[:300]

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
