from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from ..config import get_settings
from .client import ProviderClient, get_client

MAX_PAGES = 20


def _monthly_amount(item: dict[str, Any]) -> float:
    price = item.get("price") or item.get("plan") or {}
    amount = price.get("unit_amount")
    if amount is None:
        amount = price.get("amount") or 0
    quantity = item.get("quantity") or 1
    recurring = price.get("recurring") or {}
    interval = recurring.get("interval") or price.get("interval") or "month"
    count = recurring.get("interval_count") or price.get("interval_count") or 1
    per_interval = amount * quantity / 100.0
    factor = {"day": 365 / 12, "week": 52 / 12, "month": 1, "year": 1 / 12}.get(interval, 1)
    return per_interval * factor / count


def subscription_mrr(sub: dict[str, Any]) -> float:
    items = (sub.get("items") or {}).get("data") or []
    return sum(_monthly_amount(i) for i in items)


async def _list(client: ProviderClient, path: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    starting_after = None
    for _ in range(MAX_PAGES):
        page_params = {**params, "limit": 100}
        if starting_after:
            page_params["starting_after"] = starting_after
        page = await client.get(path, params=page_params)
        data = (page or {}).get("data", [])
        out.extend(data)
        if not page.get("has_more") or not data:
            break
        starting_after = data[-1]["id"]
    return out


def compute_metrics(
    active: list[dict[str, Any]],
    canceled: list[dict[str, Any]],
    new_customers: int,
    now: datetime,
) -> dict[str, Any]:
    week_ago = (now - timedelta(days=7)).timestamp()
    month_ago = (now - timedelta(days=30)).timestamp()
    mrr = sum(subscription_mrr(s) for s in active)
    added_week = sum(subscription_mrr(s) for s in active if (s.get("start_date") or s.get("created") or 0) >= week_ago)
    lost_week = sum(subscription_mrr(s) for s in canceled if (s.get("canceled_at") or 0) >= week_ago)
    mrr_week_ago = mrr - added_week + lost_week
    churned = [s for s in canceled if (s.get("canceled_at") or 0) >= month_ago]
    change = ((mrr - mrr_week_ago) / mrr_week_ago * 100.0) if mrr_week_ago > 0 else None
    currency = (active[0].get("currency") if active else None) or "usd"
    return {
        "mrr": round(mrr, 2),
        "mrr_week_ago": round(mrr_week_ago, 2),
        "mrr_change_pct": round(change, 1) if change is not None else None,
        "active_subscriptions": len(active),
        "new_customers_30d": new_customers,
        "churned_30d": len(churned),
        "churned_mrr_30d": round(sum(subscription_mrr(s) for s in churned), 2),
        "currency": currency,
    }


async def metrics(user_id: str) -> dict[str, Any]:
    if get_settings().demo_mode:
        from .demo import demo_stripe_metrics

        return demo_stripe_metrics()
    client = await get_client(user_id, "stripe")
    now = datetime.now(timezone.utc)
    month_ago = int((now - timedelta(days=30)).timestamp())
    active = await _list(client, "/v1/subscriptions", {"status": "active"})
    canceled = await _list(client, "/v1/subscriptions", {"status": "canceled", "created[gte]": month_ago - 86400 * 365})
    customers = await _list(client, "/v1/customers", {"created[gte]": month_ago})
    return compute_metrics(active, canceled, len(customers), now)


async def new_customers_since(user_id: str, since: datetime) -> int:
    if get_settings().demo_mode:
        from .demo import demo_new_customers

        return demo_new_customers(since)
    client = await get_client(user_id, "stripe")
    return len(await _list(client, "/v1/customers", {"created[gte]": int(since.timestamp())}))


async def customer_by_email(user_id: str, email: str) -> dict[str, Any] | None:
    if get_settings().demo_mode:
        from .demo import demo_customer

        return demo_customer(email)
    client = await get_client(user_id, "stripe")
    page = await client.get("/v1/customers", params={"email": email, "limit": 1, "expand[]": "data.subscriptions"})
    data = (page or {}).get("data", [])
    if not data:
        return None
    cust = data[0]
    subs = (cust.get("subscriptions") or {}).get("data", [])
    plans = []
    for s in subs:
        for item in (s.get("items") or {}).get("data", []):
            price = item.get("price") or {}
            plans.append(price.get("nickname") or price.get("lookup_key") or price.get("id"))
    return {
        "name": cust.get("name"),
        "email": cust.get("email"),
        "customer_since": datetime.fromtimestamp(cust.get("created", 0), tz=timezone.utc).date().isoformat(),
        "plans": plans,
        "mrr": round(sum(subscription_mrr(s) for s in subs if s.get("status") == "active"), 2),
        "subscription_status": [s.get("status") for s in subs],
        "delinquent": cust.get("delinquent", False),
    }
