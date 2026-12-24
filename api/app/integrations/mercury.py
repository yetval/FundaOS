"""Mercury bank: real cash on hand and net burn, so runway stops being a typed-in guess."""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any

from ..config import get_settings
from ..services.spending import HISTORY_MONTHS, _shift, history, project
from .client import ProviderClient, ProviderError, Unreachable, get_client

BURN_MONTHS = 3
MIN_BURN_DAYS = 30
MAX_PAGES = 40
# One payment of more than a month's spending, from somebody who paid only once, is likely a round and not revenue.
ONE_TIME_MIN = 25_000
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


def burn_from_transactions(transactions: list[dict[str, Any]], days: float = BURN_MONTHS * 30) -> dict[str, float]:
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


def _day(t: dict[str, Any], offset: int = 0) -> date | None:
    """The day it happened where the founder is. Mercury's times are in UTC."""
    try:
        at = datetime.fromisoformat(t.get("postedAt") or t.get("createdAt") or "")
    except ValueError:
        return None
    return (at.astimezone(timezone.utc) + timedelta(minutes=offset)).date() if at.tzinfo else at.date()


def _counts(t: dict[str, Any]) -> bool:
    return t.get("kind") not in INTERNAL_KINDS and t.get("status") not in DEAD_STATUSES


def _payer(t: dict[str, Any]) -> Any:
    return t.get("counterpartyId") or t.get("counterpartyName") or id(t)


def _one_time(money: list[dict[str, Any]], recent: list[dict[str, Any]], monthly_out: float) -> list[dict[str, Any]]:
    """Payments in that say nothing about next month, such as an investor's wire."""
    times = Counter(_payer(t) for t in money if float(t.get("amount") or 0) > 0)
    return [t for t in recent if float(t.get("amount") or 0) >= max(ONE_TIME_MIN, monthly_out) and times[_payer(t)] == 1]


def spending(transactions: list[dict[str, Any]], today: date, offset: int = 0) -> dict[str, Any]:
    """Average month, the months before it and where they are heading."""
    dated = [(day, t) for t in transactions if (day := _day(t, offset)) and _counts(t)]
    real = [(day, float(t.get("amount") or 0)) for day, t in dated]
    # Three months to the day, so every payday is in it three times. 90 days sometimes hold only two. Paydays on the 30th or
    # the last day move from month to month, so at the end of a month it stops at the 27th.
    until = today.replace(day=min(today.day, 27))
    since = _shift(until, -BURN_MONTHS).replace(day=until.day)
    full = (today - since).days
    # An account opened six weeks ago has six weeks of spending. Spread over three months it would look like half of it.
    age = (today - min(day for day, _ in real)).days if real else full
    old = age >= full
    window = (until - since).days if old else max(MIN_BURN_DAYS, age)
    per = BURN_MONTHS * 30 if old else window
    recent = [t for day, t in dated if (since < day <= until if old else day > today - timedelta(days=window))]
    once = _one_time([t for _, t in dated], recent, burn_from_transactions(recent, per)["monthly_out"])
    burn = burn_from_transactions([t for t in recent if t not in once], per)
    months = history(real, today)
    notes = [f"${float(t['amount']):,.0f} that came in once{f' from {name}' if (name := t.get('counterpartyName')) else ''} isn't counted as income." for t in once]
    return {"window_days": window, **burn, "history": months, "projection": project(months, burn["monthly_out"], today), "notes": notes}


async def _accounts(client: ProviderClient) -> list[dict[str, Any]]:
    page = await client.get("/api/v1/accounts")
    return (page or {}).get("accounts", [])


async def _treasury(client: ProviderClient) -> list[dict[str, Any]] | None:
    """Treasury isn't among the accounts Mercury lists. None when this link can't read it."""
    if getattr(client, "via", None) == "mcp":
        return None
    try:
        page = await client.get("/api/v1/treasury") or {}
    except Unreachable:
        raise
    except ProviderError:
        return None
    return [a for a in page.get("accounts") or [] if a.get("status") == "active"]


async def _transactions(client: ProviderClient, start: date, end: date) -> list[dict[str, Any]]:
    out: dict[Any, dict[str, Any]] = {}
    cursor = None
    for _ in range(MAX_PAGES):
        params: dict[str, Any] = {"start": start.isoformat(), "end": end.isoformat(), "limit": 500}
        if cursor:
            params["start_after"] = cursor
        page = await client.get("/api/v1/transactions", params=params) or {}
        before = len(out)
        out.update({t.get("id") or (before, n): t for n, t in enumerate(page.get("transactions", []))})
        cursor = (page.get("page") or {}).get("nextPage")
        if not cursor:
            return list(out.values())
        if len(out) == before:  # the same page again
            break
    # Averages over a part of them would be wrong, and look right.
    raise ProviderError("Mercury didn't give all of your transactions, so what you spend isn't known.")


async def summary(user_id: str, offset: int = 0) -> dict[str, Any]:
    """Cash across accounts, average burn and projected spending. Raises NotConnected when Mercury is not set up.

    `offset` is the founder's minutes east of UTC, so a month ends when theirs does.
    """
    if get_settings().demo_mode:
        from .demo import demo_mercury

        return demo_mercury()
    client = await get_client(user_id, "mercury")
    now = datetime.now(timezone.utc)
    today = (now + timedelta(minutes=offset)).date()
    accounts = [a for a in await _accounts(client) if a.get("status") == "active" and a.get("type", "mercury") == "mercury"]
    treasury = await _treasury(client)
    # Six full months and what has passed of this one.
    transactions = await _transactions(client, _shift(today, -HISTORY_MONTHS), max(today, now.date()))
    spent = spending(transactions, today, offset)
    if treasury is None and any(t.get("kind") == "treasuryTransfer" for t in transactions):
        spent["notes"].append("Mercury Treasury couldn't be read, so its balance isn't in the cash.")
    return {
        "cash": round(cash_from_accounts(accounts) + sum(float(a.get("currentBalance") or 0) for a in treasury or []), 2),
        "accounts": [{"name": a.get("name"), "kind": a.get("kind"), "balance": a.get("currentBalance")} for a in accounts]
        + [{"name": "Mercury Treasury", "kind": "treasury", "balance": a.get("currentBalance")} for a in treasury or []],
        **spent,
        "as_of": now.isoformat(),
    }
