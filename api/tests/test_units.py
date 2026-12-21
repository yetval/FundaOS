from datetime import datetime, timedelta, timezone

from mcp import Client

from app.agent.toolbox import FounderContext, build_server, runway
from app.integrations.gmail import parse_message
from app.integrations.stripe import compute_metrics, subscription_mrr


def _sub(amount, interval="month", count=1, qty=1, **kw):
    return {"items": {"data": [{"quantity": qty, "price": {"unit_amount": amount, "recurring": {"interval": interval, "interval_count": count}}}]}, **kw}


def test_subscription_mrr_normalizes_intervals():
    assert subscription_mrr(_sub(10000)) == 100
    assert subscription_mrr(_sub(120000, "year")) == 100
    assert subscription_mrr(_sub(30000, "month", count=3)) == 100
    assert subscription_mrr(_sub(5000, qty=2)) == 100


def test_compute_metrics_growth_and_churn():
    now = datetime(2026, 12, 21, tzinfo=timezone.utc)
    old = (now - timedelta(days=60)).timestamp()
    recent = (now - timedelta(days=2)).timestamp()
    active = [_sub(10000, start_date=old), _sub(10000, start_date=recent)]
    canceled = [_sub(5000, canceled_at=recent)]
    m = compute_metrics(active, canceled, 3, now)
    assert m["mrr"] == 200
    assert m["mrr_week_ago"] == 150
    assert m["mrr_change_pct"] == 33.3
    assert m["churned_30d"] == 1


def test_runway():
    ctx = FounderContext(user_id="u", cash_on_hand=100_000, monthly_expenses=20_000)
    assert runway(ctx, 10_000)["runway_months"] == 10.0
    assert runway(ctx, 25_000)["runway_months"] is None
    assert runway(FounderContext(user_id="u"), 0)["runway_months"] is None


def test_parse_gmail_message():
    import base64

    body = base64.urlsafe_b64encode(b"Hello there").decode().rstrip("=")
    msg = {
        "id": "m1",
        "threadId": "t1",
        "internalDate": "1766300000000",
        "snippet": "Hello &amp; welcome",
        "payload": {
            "mimeType": "multipart/alternative",
            "headers": [{"name": "From", "value": "Ann Lee <Ann@Example.com>"}, {"name": "Subject", "value": "Hi"}],
            "parts": [{"mimeType": "text/plain", "body": {"data": body}}],
        },
    }
    e = parse_message(msg)
    assert e.from_email == "ann@example.com" and e.from_name == "Ann Lee"
    assert e.body == "Hello there" and e.snippet == "Hello & welcome"


async def test_mcp_toolbox_lists_and_calls_tools():
    server = build_server(FounderContext(user_id="nobody", cash_on_hand=1000, monthly_expenses=500))
    async with Client(server) as client:
        names = {t.name for t in (await client.list_tools()).tools}
        assert {"search_email", "stripe_metrics", "github_activity", "website_status"} <= names
        result = await client.call_tool("stripe_metrics", {})
        text = result.content[0].text
        assert '"mrr": 18420.0' in text  # demo mode
