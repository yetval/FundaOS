from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from ..config import get_settings
from .client import ProviderClient, ProviderError, Rejected, Unreachable, get_client

MAX_PAGES = 50
# Stripe gives amounts in the smallest unit of a currency. For these that isn't a hundredth (docs.stripe.com/currencies).
ZERO_DECIMAL = {"bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "vnd", "vuv", "xaf", "xof", "xpf"}
THREE_DECIMAL = {"bhd", "jod", "kwd", "omr", "tnd"}


class TooMany(ProviderError):
    """More rows than FundaOS reads. A sum of only some of them would be a wrong number."""


def _units(currency: str) -> int:
    return 1 if currency in ZERO_DECIMAL else 1000 if currency in THREE_DECIMAL else 100


def _currency(sub: dict[str, Any]) -> str:
    items = (sub.get("items") or {}).get("data") or [{}]
    price = items[0].get("price") or items[0].get("plan") or {}
    return (sub.get("currency") or price.get("currency") or "usd").lower()


def _number(value: Any) -> float | None:
    return None if value is None else float(value)


def _tiered(price: dict[str, Any], quantity: float) -> float | None:
    """What a price in steps costs in one period. The steps are only known when they were asked for."""
    tiers = price.get("tiers")
    if not tiers:
        return None
    if price.get("tiers_mode") == "volume":  # every unit at the price of the step the quantity falls in
        tier = next((t for t in tiers if t.get("up_to") is None or quantity <= t["up_to"]), tiers[-1])
        return quantity * (_number(tier.get("unit_amount_decimal") or tier.get("unit_amount")) or 0) + (tier.get("flat_amount") or 0)
    total, below = 0.0, 0.0
    for tier in tiers:
        if quantity <= below and below:
            break
        top = quantity if tier.get("up_to") is None else min(quantity, tier["up_to"])
        total += (top - below) * (_number(tier.get("unit_amount_decimal") or tier.get("unit_amount")) or 0) + (tier.get("flat_amount") or 0)
        below = top
    return total


def _price(item: dict[str, Any]) -> dict[str, Any]:
    return item.get("price") or item.get("plan") or {}


def _is_usage(price: dict[str, Any]) -> bool:
    return (price.get("recurring") or price).get("usage_type") == "metered"


def _per_period(item: dict[str, Any]) -> float | None:
    """What an item costs each time it's billed, in the smallest unit. None when Stripe's answer doesn't say."""
    price = _price(item)
    quantity = 1 if item.get("quantity") is None else item["quantity"]
    if price.get("billing_scheme") == "tiered":
        return _tiered(price, quantity)
    if packs := price.get("transform_quantity") or price.get("transform_usage"):
        whole, rest = divmod(quantity, packs.get("divide_by") or 1)
        quantity = whole + (1 if rest and packs.get("round") == "up" else 0)
    # A price like 0.5 cents has no whole amount, only the decimal one.
    each = next((price[k] for k in ("unit_amount", "unit_amount_decimal", "amount", "amount_decimal") if price.get(k) is not None), None)
    return None if each is None else float(each) * quantity


def _monthly(price: dict[str, Any]) -> float:
    """How many times a price is billed in an average month."""
    recurring = price.get("recurring") or {}
    interval = recurring.get("interval") or price.get("interval") or "month"
    count = recurring.get("interval_count") or price.get("interval_count") or 1
    return {"day": 365 / 12, "week": 365 / 84, "month": 1, "year": 1 / 12}.get(interval, 1) / count


def _coupon(discount: Any) -> Any:
    if not isinstance(discount, dict):
        return None
    return discount.get("coupon") or (discount.get("source") or {}).get("coupon")


def _discounts(row: dict[str, Any]) -> list[Any]:
    return row.get("discounts") or ([row["discount"]] if row.get("discount") else [])


def _less(monthly: float, discounts: list[Any], currency: str, times: float, unread: set[str]) -> float:
    """A monthly amount after the discounts that come back on every bill."""
    for d in discounts:
        coupon = _coupon(d)
        if not isinstance(coupon, dict):
            unread.add("discount")
        elif coupon.get("duration") == "once":
            continue
        elif coupon.get("percent_off") is not None:
            monthly *= 1 - coupon["percent_off"] / 100
        elif coupon.get("amount_off") is not None and (coupon.get("currency") or currency).lower() == currency:
            monthly -= coupon["amount_off"] * times
        else:
            unread.add("discount")
    return max(0.0, monthly)


def read_subscription(sub: dict[str, Any]) -> tuple[float, set[str]]:
    """What a subscription brings in each month, and what of it couldn't be counted: usage, price or discount."""
    unread: set[str] = set()
    currency = _currency(sub)
    items = sub.get("items") or {}
    total, times = 0.0, 1.0
    for n, item in enumerate(items.get("data") or []):
        price = _price(item)
        if n == 0:
            times = _monthly(price)
        if item.get("current_trial"):  # this item is on trial while the rest is paid
            continue
        if _is_usage(price):  # nobody knows what will be used, so it isn't recurring revenue. Stripe leaves it out too
            unread.add("usage")
            continue
        amount = _per_period(item)
        if amount is None:
            unread.add("price")
            continue
        total += _less(amount * _monthly(price), _discounts(item), currency, _monthly(price), unread)
    if items.get("has_more"):
        unread.add("price")
    return _less(total, _discounts(sub), currency, times, unread) / _units(currency), unread


def subscription_mrr(sub: dict[str, Any]) -> float:
    return read_subscription(sub)[0]


async def _list(client: ProviderClient, path: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    starting_after = None
    for _ in range(MAX_PAGES):
        page_params = {**params, "limit": 100}
        if starting_after:
            page_params["starting_after"] = starting_after
        page = await client.get(path, params=page_params) or {}
        data = page.get("data", [])
        out.extend(data)
        if not page.get("has_more") or not data:
            return out
        starting_after = data[-1]["id"]
    raise TooMany(f"Stripe has more than {MAX_PAGES * 100:,} rows here, which is more than FundaOS can add up.")


async def _optional(call: Any) -> Any:
    """An answer that makes a number exact. A key may not be allowed to read it, and then the number says so."""
    try:
        return await call
    except (Unreachable, Rejected):
        raise
    except ProviderError:
        return None


async def _subscriptions(client: ProviderClient, params: dict[str, Any]) -> list[dict[str, Any]]:
    """Subscriptions with their discounts and price steps, which Stripe only gives when asked."""
    rows = await _list(client, "/v1/subscriptions", params)
    if any(isinstance(d, str) for s in rows for d in _discounts(s)):
        rows = await _optional(_list(client, "/v1/subscriptions", {**params, "expand[]": "data.discounts"})) or rows
        if any(isinstance(_coupon(d), str) for s in rows for d in _discounts(s)):
            rows = await _optional(_list(client, "/v1/subscriptions", {**params, "expand[]": "data.discounts.source.coupon"})) or rows
    steps: dict[str, Any] = {}
    for item in (i for s in rows for i in (s.get("items") or {}).get("data") or []):
        price = _price(item)
        if price.get("billing_scheme") != "tiered" or price.get("tiers") or _is_usage(price) or not price.get("id"):
            continue
        if price["id"] not in steps:
            if None in steps.values():  # one refusal is enough to know this key can't read prices
                break
            found = await _optional(client.get(f"/v1/prices/{price['id']}", params={"expand[]": "tiers"}))
            steps[price["id"]] = (found or {}).get("tiers")
        price["tiers"] = steps[price["id"]]
    return rows


def _paid_from(sub: dict[str, Any]) -> float:
    """When it started to bring in money. A trial doesn't."""
    return max(sub.get("start_date") or sub.get("created") or 0, sub.get("trial_end") or 0)


def _ended(sub: dict[str, Any]) -> float:
    """`canceled_at` is when somebody asked. With "cancel at the end of the period" the money comes in until `ended_at`."""
    return sub.get("ended_at") or sub.get("canceled_at") or 0


def _customer(sub: dict[str, Any]) -> str | None:
    customer = sub.get("customer")
    return customer.get("id") if isinstance(customer, dict) else customer


def _main_currency(subs: list[dict[str, Any]]) -> str:
    """The one most subscriptions are in. Amounts in different currencies can't be added up."""
    found = Counter(_currency(s) for s in subs)
    return min(found, key=lambda c: (-found[c], c != "usd", c)) if found else "usd"


def _amount(value: float, currency: str) -> str:
    return f"{value:,.0f} {currency.upper()}"


def compute_metrics(
    active: list[dict[str, Any]],
    canceled: list[dict[str, Any]],
    new_customers: int | None,
    now: datetime,
) -> dict[str, Any]:
    """`active` holds what is being billed, late payments included, as in Stripe's own MRR.

    The change over a week counts subscriptions that started and ended. Stripe doesn't say what one that changed plan
    was worth before, so an upgrade shows in MRR and not in the change.
    """
    week_ago = (now - timedelta(days=7)).timestamp()
    month_ago = (now - timedelta(days=30)).timestamp()
    billed = [s for s in active if not s.get("pause_collection")]  # paused ones aren't charged
    # A trial that was never paid for is not revenue that was lost.
    left = [s for s in canceled if not (s.get("trial_end") and _ended(s) <= s["trial_end"] + 3600)]
    read = {id(s): read_subscription(s) for s in [*billed, *left]}
    currency = _main_currency(billed or left)

    def total(subs: list[dict[str, Any]], unit: str = currency) -> float:
        return sum(read[id(s)][0] for s in subs if _currency(s) == unit)

    mrr = total(billed)
    mrr_week_ago = round(total([s for s in billed if _paid_from(s) < week_ago]) + total([s for s in left if _ended(s) >= week_ago and _paid_from(s) < week_ago]), 2)
    change = ((mrr - mrr_week_ago) / mrr_week_ago * 100.0) if mrr_week_ago > 0 else None

    # Somebody who moved to another subscription didn't leave, and free plans aren't customers lost.
    still = {c for s in billed if (c := _customer(s))}
    churned = [s for s in left if _ended(s) >= month_ago and _customer(s) not in still and (read[id(s)][0] > 0 or read[id(s)][1])]

    notes = []
    if others := sorted({_currency(s) for s in billed} - {currency}):
        amounts = [_amount(t, c) for c in others if round(t := total(billed, c))]
        if amounts:
            notes.append(f"Another {' and '.join(amounts)} a month isn't in MRR, because currencies aren't converted.")
    missed = Counter(why for s in billed for why in read[id(s)][1])
    if missed["usage"]:
        notes.append("Usage-based prices aren't in MRR.")
    if n := missed["price"]:
        notes.append(f"The price of {n} subscription{'' if n == 1 else 's'} couldn't be read, so MRR is without {'it' if n == 1 else 'them'}.")
    if n := missed["discount"]:
        notes.append(f"The discount on {n} subscription{'' if n == 1 else 's'} couldn't be read, so MRR is before {'it' if n == 1 else 'them'}.")
    return {
        "mrr": round(mrr, 2),
        "mrr_week_ago": mrr_week_ago,
        "mrr_change_pct": round(change, 1) + 0.0 if change is not None else None,  # never -0.0
        "active_subscriptions": len(billed),
        "new_customers_30d": new_customers,
        "churned_30d": len({_customer(s) or id(s) for s in churned}),
        "churned_mrr_30d": round(total(churned), 2),
        "currency": currency,
        "mrr_notes": notes,
    }


async def metrics(user_id: str) -> dict[str, Any]:
    if get_settings().demo_mode:
        from .demo import demo_stripe_metrics

        return demo_stripe_metrics()
    client = await get_client(user_id, "stripe")
    now = datetime.now(timezone.utc)
    month_ago = int((now - timedelta(days=30)).timestamp())
    billed: dict[Any, dict[str, Any]] = {}
    for status in ("active", "past_due"):
        # By id, since one can move from one list to the other while they are read.
        billed.update({s.get("id") or id(s): s for s in await _subscriptions(client, {"status": status})})
    # What ended in the last month was paid until then or later, however long ago it was made.
    canceled = await _subscriptions(client, {"status": "canceled", "current_period_end[gte]": month_ago - 86400})
    return compute_metrics(list(billed.values()), canceled, await _count_customers(client, month_ago), now)


async def _count_customers(client: ProviderClient, since: int) -> int | None:
    try:
        return len(await _list(client, "/v1/customers", {"created[gte]": since}))
    except TooMany:
        return None


async def new_customers_since(user_id: str, since: datetime) -> int | None:
    if get_settings().demo_mode:
        from .demo import demo_new_customers

        return demo_new_customers(since)
    client = await get_client(user_id, "stripe")
    return await _count_customers(client, int(since.timestamp()))


async def customer_by_email(user_id: str, email: str) -> dict[str, Any] | None:
    if get_settings().demo_mode:
        from .demo import demo_customer

        return demo_customer(email)
    client = await get_client(user_id, "stripe")
    # Stripe keeps a customer for every checkout, so one person can be there several times.
    page = await client.get("/v1/customers", params={"email": email, "limit": 10, "expand[]": "data.subscriptions"})
    found = (page or {}).get("data", [])
    if not found:
        return None
    subs = [s for c in found for s in (c.get("subscriptions") or {}).get("data", [])]
    paying = [s for s in subs if s.get("status") in ("active", "past_due") and not s.get("pause_collection")]
    if any("discount" in read_subscription(s)[1] or "price" in read_subscription(s)[1] for s in paying):
        exact = [s for c in found if c.get("subscriptions", {}).get("data") for s in await _subscriptions(client, {"customer": c["id"]})]
        paying = [s for s in exact if s.get("status") in ("active", "past_due") and not s.get("pause_collection")]
    currency = _main_currency(paying)
    read = [read_subscription(s) for s in paying if _currency(s) == currency]
    plans = []
    for s in subs:
        for item in (s.get("items") or {}).get("data", []):
            price = item.get("price") or {}
            plans.append(price.get("nickname") or price.get("lookup_key") or price.get("id"))
    cust = next((c for c in found if (c.get("subscriptions") or {}).get("data")), found[0])
    return {
        "name": cust.get("name"),
        "email": cust.get("email"),
        "customer_since": datetime.fromtimestamp(min(c.get("created", 0) for c in found), tz=timezone.utc).date().isoformat(),
        "plans": plans,
        # Unknown rather than too high or too low.
        "mrr": None if any(unread for _, unread in read) else round(sum(amount for amount, _ in read), 2),
        "currency": currency,
        "subscription_status": [s.get("status") for s in subs],
        "delinquent": any(c.get("delinquent") for c in found),
    }
