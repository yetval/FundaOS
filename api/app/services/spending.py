"""Runway from what the bank says was spent, and where that is heading.

The average of the last three months says what a month costs now. The trend of the last full months says how that changes
over the next six. After that, spending is taken to stay where it is: a trend says little about next year.

app/src/lib/runway.ts does the same math, so plans can be tried out while typing. Keep the two alike.
"""

from __future__ import annotations

import calendar
from collections import defaultdict
from datetime import date, datetime, timezone
from statistics import median
from typing import Any

HISTORY_MONTHS = 6
PROJECTED_MONTHS = 6
MIN_MONTHS = 3  # fewer full months than this don't make a trend
MAX_TREND = 0.10  # a month
SMALL_TREND = 0.01
CAP_MONTHS = 120


def _key(day: date) -> str:
    return f"{day.year}-{day.month:02d}"


def _shift(day: date, months: int) -> date:
    at = day.year * 12 + day.month - 1 + months
    return date(at // 12, at % 12 + 1, 1)


def history(rows: list[tuple[date, float]], today: date) -> list[dict[str, Any]]:
    """Money in and out for each of the last full months with any activity since the first one."""
    totals: defaultdict[str, list[float]] = defaultdict(lambda: [0.0, 0.0])
    for day, amount in rows:
        totals[_key(day)][0 if amount >= 0 else 1] += abs(amount)
    if not rows:
        return []
    first = min(day for day, _ in rows)
    # The account's first month is rarely a whole one.
    start = first if first.day == 1 else _shift(first, 1)
    months = [_shift(today, -n) for n in range(HISTORY_MONTHS, 0, -1)]
    return [{"month": _key(m), "in": round(totals[_key(m)][0], 2), "out": round(totals[_key(m)][1], 2)} for m in months if _key(m) >= _key(start)]


def trend(outs: list[float]) -> float:
    """How much spending changes in a month, as a share of a usual month.

    The middle of all the slopes between two months, so one month with a big one-off bill doesn't make a trend.
    """
    usual = median(outs) if outs else 0
    if len(outs) < MIN_MONTHS or usual <= 0:
        return 0.0
    slopes = [(outs[j] - outs[i]) / (j - i) for i in range(len(outs)) for j in range(i + 1, len(outs))]
    change = median(slopes) / usual
    return 0.0 if abs(change) < SMALL_TREND else round(max(-MAX_TREND, min(MAX_TREND, change)), 4)


def project(months: list[dict[str, Any]], monthly_out: float, today: date) -> dict[str, Any]:
    change = trend([m["out"] for m in months])
    return {
        "trend_pct": round(change * 100, 1),
        "months": [{"month": _key(_shift(today, n)), "out": round(max(0.0, monthly_out * (1 + change * n)), 2)} for n in range(1, PROJECTED_MONTHS + 1)],
    }


def runway_months(cash: float, burn: float, extra: list[float], today: date) -> float | None:
    """Months until the cash is gone, or None when it isn't within ten years.

    `burn` is net and per month. `extra` is what each coming calendar month adds to it, and the last one stays.
    """
    days = calendar.monthrange(today.year, today.month)[1]
    at, i = 0.0, 0
    while at < CAP_MONTHS:
        length = (days - today.day + 1) / days if i == 0 else 1.0
        now = burn + (extra[min(i, len(extra)) - 1] if i and extra else 0.0)
        if cash < 0 or (cash == 0 and now > 0):
            return at
        if now > 0 and cash - now * length <= 0:
            months = at + cash / now
            return months if months <= CAP_MONTHS else None
        cash -= now * length
        at += length
        i += 1
    return None


def bank_runway(bank: dict[str, Any], today: date | None = None) -> dict[str, Any]:
    """Runway from the bank's cash, its average burn, and the projected change in spending."""
    today = today or datetime.now(timezone.utc).date()
    cash, burn = bank["cash"], bank.get("net_burn") or 0
    out = bank.get("monthly_out") or 0
    extra = [m["out"] - out for m in (bank.get("projection") or {}).get("months") or []]
    months = runway_months(cash, burn, extra, today)
    last = burn + (extra[-1] if extra else 0)
    if months is None and last > 0:  # it does run out, in more than ten years. No number would read as "never" or "unknown"
        months = max(CAP_MONTHS + 1, cash / last)
    result: dict[str, Any] = {"runway_months": None if months is None else round(months, 1), "net_burn": round(burn, 2)}
    if months is None and burn <= 0:
        result["note"] = "Money in covers money out (default alive)."
    return result


def months_text(months: float) -> str:
    """Like monthsText in the app: past ten years a forecast says nothing."""
    return "10+ years" if months > CAP_MONTHS else f"{max(0.0, float(months))} months"
