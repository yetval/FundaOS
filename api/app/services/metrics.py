from __future__ import annotations

from typing import Any

from ..agent.agent import founder_context
from ..agent.toolbox import runway
from ..integrations import stripe
from ..integrations.client import NotConnected, ProviderError
from ..models import User


async def business_metrics(user: User) -> dict[str, Any]:
    """Stripe metrics plus runway. Never raises for a missing connection."""
    out: dict[str, Any] = {"connected": True, "error": None}
    try:
        out.update(await stripe.metrics(user.id))
    except NotConnected:
        out.update({"connected": False, "mrr": None})
    except ProviderError as exc:
        out.update({"error": str(exc)[:300], "mrr": None})
    out.update(runway(founder_context(user), out.get("mrr")))
    out["cash_on_hand"] = user.cash_on_hand
    out["monthly_expenses"] = user.monthly_expenses
    return out
