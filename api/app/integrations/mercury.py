"""Mercury bank: real cash on hand and net burn, so runway stops being a typed-in guess."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any

from ..config import get_settings
from ..services.spending import history, project
from .client import ProviderClient, get_client

BURN_DAYS = 90
MIN_BURN_DAYS = 30
HISTORY_DAYS = 200  # six full months and what has passed of this one
MAX_PAGES = 20
# Money moving between the founder's own accounts is not burn.
INTERNAL_KINDS = {"internalTransfer", "treasuryTransfer"}
DEAD_STATUSES = {"cancelled", "failed", "reversed", "blocked"}


def cash_from_accounts(accounts: list[dict[str, Any]]) -> float:
    """Sum current balances of open Mercury-held accounts (skips linked external and recipient rows)."""
    return round(
        sum(
            float(a.get("currentBalance") or 0)
            for a in accounts
            if a.get("status") == "active" and a.get("type", "mercury") == "mercury" and a.get("kind") != "creditCard"
        ),
        2,
    )


def burn_from_transactions(transactions: list[dict[str, Any]], days: int = BURN_DAYS) -> dict[str, float]:
    """Monthly money in, money out and net burn over the window. Positive net burn means cash going down."""
    money_in = money_out = 0.0
    for t in transactions:
        if t.get("kind") in INTERNAL_KINDS or t.get("status") in DEAD_STATUSES:
            continue
        amount = float(t.get("amount") or 0)
        if amount >= 0:
            money_in += amount
        else:
            money_out += -amount
    months = days / 30.0
    return {
        "monthly_in": round(money_in / months, 2),
        "monthly_out": round(money_out / months, 2),
        "net_burn": round((money_out - money_in) / months, 2),
    }


def _day(t: dict[str, Any]) -> date | None:
    try:
        return datetime.fromisoformat(t.get("postedAt") or t.get("createdAt") or "").date()
    except ValueError:
        return None


def spending(transactions: list[dict[str, Any]], today: date) -> dict[str, Any]:
    """Average month, the months before it and where they are heading."""
    dated = [(day, t) for t in transactions if (day := _day(t))]
    real = [(day, float(t.get("amount") or 0)) for day, t in dated if t.get("kind") not in INTERNAL_KINDS and t.get("status") not in DEAD_STATUSES]
    # An account opened six weeks ago has six weeks of spending. Spread over 90 days it would look like half of it.
    age = (today - min(day for day, _ in real)).days if real else BURN_DAYS
    window = max(MIN_BURN_DAYS, min(BURN_DAYS, age))
    recent = [t for day, t in dated if day > today - timedelta(days=window)]
    burn = burn_from_transactions(recent, window)
    months = history(real, today)
    return {"window_days": window, **burn, "history": months, "projection": project(months, burn["monthly_out"], today)}


async def _accounts(client: ProviderClient) -> list[dict[str, Any]]:
    page = await client.get("/api/v1/accounts")
    return (page or {}).get("accounts", [])


async def _transactions(client: ProviderClient, start: date, end: date) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    cursor = None
    for _ in range(MAX_PAGES):
        params: dict[str, Any] = {"start": start.isoformat(), "end": end.isoformat(), "limit": 500}
        if cursor:
            params["start_after"] = cursor
        page = await client.get("/api/v1/transactions", params=params) or {}
        out.extend(page.get("transactions", []))
        cursor = (page.get("page") or {}).get("nextPage")
        if not cursor:
            break
    return out


async def summary(user_id: str) -> dict[str, Any]:
    """Cash across accounts, average burn and projected spending. Raises NotConnected when Mercury is not set up."""
    if get_settings().demo_mode:
        from .demo import demo_mercury

        return demo_mercury()
    client = await get_client(user_id, "mercury")
    today = datetime.now(timezone.utc).date()
    accounts = await _accounts(client)
    transactions = await _transactions(client, today - timedelta(days=HISTORY_DAYS), today)
    return {
        "cash": cash_from_accounts(accounts),
        "accounts": [
            {"name": a.get("name"), "kind": a.get("kind"), "balance": a.get("currentBalance")}
            for a in accounts
            if a.get("status") == "active" and a.get("type", "mercury") == "mercury"
        ],
        **spending(transactions, today),
        "as_of": datetime.now(timezone.utc).isoformat(),
    }
