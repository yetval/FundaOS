from datetime import datetime, timedelta, timezone

from mcp import Client

import pytest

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


@pytest.mark.usefixtures("client")
async def test_mcp_toolbox_lists_and_calls_tools():
    server = build_server(FounderContext(user_id="nobody", cash_on_hand=1000, monthly_expenses=500))
    async with Client(server) as client:
        names = {t.name for t in (await client.list_tools()).tools}
        assert {"search_email", "stripe_metrics", "github_activity", "website_status"} <= names
        result = await client.call_tool("stripe_metrics", {})
        text = result.content[0].text
        assert '"mrr": 18420.0' in text  # demo mode


def test_mercury_cash_and_burn():
    from app.integrations.mercury import burn_from_transactions, cash_from_accounts

    accounts = [
        {"status": "active", "type": "mercury", "kind": "checking", "currentBalance": 100.5},
        {"status": "active", "type": "mercury", "kind": "savings", "currentBalance": 900},
        {"status": "archived", "type": "mercury", "kind": "checking", "currentBalance": 50},
        {"status": "active", "type": "external", "kind": "checking", "currentBalance": 7000},
    ]
    assert cash_from_accounts(accounts) == 1000.5
    txs = [
        {"amount": -9000, "status": "sent", "kind": "outgoingPayment"},
        {"amount": 3000, "status": "sent", "kind": "externalTransfer"},
        {"amount": -5000, "status": "sent", "kind": "internalTransfer"},
        {"amount": -400, "status": "failed", "kind": "outgoingPayment"},
    ]
    assert burn_from_transactions(txs, days=90) == {"monthly_in": 1000.0, "monthly_out": 3000.0, "net_burn": 2000.0}


def test_calendar_parse_event():
    from app.integrations.calendar import parse_event

    ev = {
        "id": "x",
        "summary": "Intro",
        "start": {"dateTime": "2026-12-21T15:00:00Z"},
        "end": {"dateTime": "2026-12-21T15:30:00Z"},
        "attendees": [{"email": "me@co.com", "self": True}, {"email": "Ann@VC.com", "displayName": "Ann"}, {"email": "room@resource.calendar.google.com", "resource": True}],
        "hangoutLink": "https://meet.google.com/abc",
    }
    out = parse_event(ev)
    assert out["attendees"] == [{"email": "ann@vc.com", "name": "Ann"}]
    assert out["link"] == "https://meet.google.com/abc"
    assert parse_event({"start": {"date": "2026-12-21"}}) is None
    assert parse_event({**ev, "status": "cancelled"}) is None


def test_own_numbers_for_the_update():
    from datetime import date

    from app.services.updates import own_numbers

    def panel(*numbers):
        return {"panels": [{"type": "numbers", "config": {"numbers": list(numbers)}}]}

    number = lambda name, unit, *points: {"name": name, "unit": unit, "points": list(points)}  # noqa: E731
    ws = panel(number("Orders", "", ["2026-12-01", 90], ["2026-12-20", 1240]), number("Old", "$", ["2026-01-01", 5]), number("Empty", "$"), {"bad": 1}, None)
    ws["boards"] = [panel(number("Margin", "%", ["2026-12-20", 41.5]), number("Refunds", "$", ["2026-12-20", -30]))]
    assert [(n["name"], n["value"]) for n in own_numbers(ws, date(2026, 12, 22))] == [("Orders", "1,240"), ("Margin", "41.5%"), ("Refunds", "-$30")]
    assert own_numbers(None, date(2026, 12, 22)) == []


def test_the_agent_knows_the_founders_clock():
    from app.agent.agent import system_prompt
    from app.models import User

    assert "at UTC-05:00." in system_prompt(User(id="u", tz_offset=-300))
    assert "at UTC+05:30." in system_prompt(User(id="u", tz_offset=330))
    assert "at UTC+00:00." in system_prompt(User(id="u"))


async def test_a_tool_that_failed_is_not_a_source():
    from app.agent.agent import _Run, _watched
    from app.agent.providers import AgentTool

    run = _Run()
    for answer in ('{"error": "stripe is not connected"}', "Error: Linear didn't answer.", '{"mrr": 5}'):
        async def call(_, answer=answer):
            return answer

        assert await _watched(AgentTool("t", "", {}, call, "Stripe"), run).call({}) == answer
    assert [c["label"] for c in run.calls] == ["", "", "Stripe"]


def test_a_meeting_says_since_when_in_words():
    from app.services.meetings import _since

    assert _since("2026-03-14") == "customer since March 2026, "
    assert _since(None) == _since("soon") == ""
