import asyncio
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import delete, func, select

from app.agent import llm
from app.config import get_settings
from app.db import SessionLocal
from app.integrations import calendar, demo, github, mercury, stripe
from app.integrations.client import Rejected
from app.integrations.demo import seed_user
from app.models import Brief, Credential, Email, Incident, Monitor, User
from app.services import brief, inbox, metrics
from app.worker import _brief_is_due

from .conftest import AUTH


@pytest.fixture
async def founder(client):
    """A founder with nothing connected and no sample data."""
    async with SessionLocal() as db:
        user = User(id=f"f-{datetime.now().timestamp()}", email="a@b.co", investor_emails=[], github_repos=[], onboarded=True)
        db.add(user)
        await db.commit()
        yield db, user
        for table in (Brief, Incident, Monitor, Email, Credential):
            await db.execute(delete(table).where(table.user_id == user.id))
        await db.delete(user)
        await db.commit()


@pytest.fixture
def real_mode(monkeypatch):
    for name in ("demo_mode", "nango_host", "stripe_api_key", "github_token", "mercury_api_token"):
        monkeypatch.setattr(get_settings(), name, None)


def data(**kw):
    m = {"connected": True, "error": None, "mrr": 1000.0, "mrr_change_pct": 0.0, "currency": "usd", "cash_on_hand": 9e5, "runway_months": 20.0, "net_burn": 45000.0}
    base = {"emails": [], "metrics": m, "meetings": [], "incidents": [], "monitors": [], "github": None, "since_last_brief": None, "missing": [], "failed": []}
    return {**base, **kw, "metrics": {**m, **kw.get("metrics", {})}}


async def test_demo_brief_is_ready_on_first_open_without_ai_and_matches_the_sample(founder, monkeypatch):
    db, user = founder

    async def fail(*_, **__):
        raise AssertionError("no AI on open")

    monkeypatch.setattr(llm, "available", lambda: True)
    monkeypatch.setattr(llm, "parse", fail)
    await db.execute(delete(Email).where(Email.id.startswith("demo-")))  # another test's founder may have the sample mail
    await seed_user(db, user)
    b = await brief.today(db, user, 0)
    titles = [i["title"] for i in b.items]
    assert b.written_by == "rules" and b.headline == "2 things need you today."
    assert titles[:2] == ["Reply to Priya Raman", "Reply to Dana Whitfield"]
    since = next(i for i in b.items if i["title"] == "Since yesterday")
    assert since["detail"] == "MRR up $142 to $18,420. Cash down $3,120 to $1,450,000. 1 new customer."


async def test_a_demo_brief_without_gmail_asks_for_it_and_never_calls_the_mail_quiet(founder, monkeypatch):
    db, user = founder
    await db.execute(delete(Email).where(Email.id.startswith("demo-")))
    await seed_user(db, user)
    monkeypatch.setattr(demo, "_open", demo.Open(linked=["stripe", "mercury", "github"]))
    b = await brief.today(db, user, 0)
    assert b.facts["missing"] == ["gmail", "calendar"] and "email" not in b.facts["checked"]
    assert "email" not in b.headline and not any(i["kind"] == "email" for i in b.items)
    assert "Link Gmail" in [i["title"] for i in b.items]
    monkeypatch.setattr(demo, "_open", demo.Open())
    b = await brief.today(db, user, 0)  # linked since, so it is written again
    assert b.headline == "2 things need you today."


def test_todays_brief_route(client):
    b = client.post("/brief/today?tz_offset=-300", headers=AUTH).json()["brief"]
    assert b["headline"] and b["written_by"]
    assert client.post("/brief/today?tz_offset=-300", headers=AUTH).json()["brief"]["id"] == b["id"]


async def test_windows_opening_together_share_one_brief_and_one_ai_call(founder, real_mode, monkeypatch):
    db, user = founder
    user.cash_on_hand, user.monthly_expenses = 100_000, 20_000
    await db.commit()
    calls = []

    async def broken(*_, **__):
        calls.append(1)
        await asyncio.sleep(0.02)
        raise ValueError("not JSON")

    monkeypatch.setattr(llm, "available", lambda: True)
    monkeypatch.setattr(llm, "parse", broken)

    async def window():
        async with SessionLocal() as own:
            return (await brief.today(own, await own.get(User, user.id), 0)).id

    ids = await asyncio.gather(*(window() for _ in range(5)))
    assert len(set(ids)) == 1 and len(calls) == 1
    assert await window() == ids[0] and len(calls) == 1
    b = await brief.latest(db, user)
    assert b.written_by == "ai_failed" and b.items[0]["title"] == "5.0 months of runway left"


async def test_a_new_brief_when_the_founders_day_turns(founder, real_mode):
    db, user = founder
    now = datetime.now(timezone.utc)
    # A zone where the day began about an hour ago.
    offset = -(now.hour * 60 + now.minute) + 60
    offset += 24 * 60 if offset < -720 else 0
    db.add(Brief(user_id=user.id, created_at=now - timedelta(hours=2), headline="Old", items=[]))
    await db.commit()
    assert (await brief.latest(db, user)).headline == "Old"
    first = await brief.today(db, user, offset)
    assert first.headline != "Old"
    assert (await brief.today(db, user, offset)).id == first.id
    assert (await db.execute(select(func.count()).select_from(Brief).where(Brief.user_id == user.id))).scalar() == 2


async def test_nothing_connected_says_what_to_connect_and_costs_no_ai(founder, real_mode, monkeypatch):
    db, user = founder

    async def fail(*_, **__):
        raise AssertionError("nothing to write about")

    monkeypatch.setattr(llm, "available", lambda: True)
    monkeypatch.setattr(llm, "parse", fail)
    b = await brief.today(db, user, 0)
    assert "urgent" not in b.headline.lower() and b.written_by == "rules"
    assert [i["ref_id"] for i in b.items] == ["stripe", "gmail", "calendar", "company", "github"]
    # Once one of them is there, the brief stops asking for it.
    user.cash_on_hand, user.monthly_expenses = 1_000_000, 20_000
    await db.commit()
    again = await brief.today(db, user, 0)
    assert again.id != b.id and "company" not in [i["ref_id"] for i in again.items]
    assert (await brief.today(db, user, 0)).id == again.id


async def test_offline_accounts_are_not_reported_as_good_news(founder, real_mode, monkeypatch):
    db, user = founder

    async def offline(*_, **__):
        raise httpx.ConnectError("no internet")

    for module, name in ((stripe, "metrics"), (mercury, "summary"), (github, "recent_activity"), (calendar, "today"), (inbox, "sync")):
        monkeypatch.setattr(module, name, offline)
    b = await brief.today(db, user, 0)
    assert b.headline == "Your accounts didn't answer just now."
    assert [i["kind"] for i in b.items] == ["other"]
    assert (await brief.today(db, user, 0)).id == b.id  # not written again on every open
    monkeypatch.setattr(brief, "RETRY_AFTER", timedelta(0))
    assert (await brief.today(db, user, 0)).id == b.id  # they still don't answer

    async def online(*_, **__):
        return []

    monkeypatch.setattr(calendar, "today", online)
    assert (await brief.today(db, user, 0)).id != b.id
    m = await metrics.business_metrics(user)
    assert m["connected"] and m["error"] == "Stripe didn't answer. Try again in a moment." and "Mercury" in m["bank_error"]


def test_ranking():
    email = {"id": "e", "from": "Ann", "from_email": "ann@x.co", "subject": "Broken", "lane": "urgent", "summary": None}
    down = {"id": "1", "site": "API", "started": "3:02 AM", "minutes_down": 9, "resolved": False, "cause": "HTTP 503", "summary": None}
    meeting = {"title": "Ann sync", "at": "2:00 PM", "with": ["Ann"], "emails": ["ann@x.co"]}
    out = brief.fallback_brief(data(emails=[{**email, "lane": "reply", "id": "r"}, email], incidents=[down], meetings=[meeting], metrics={"runway_months": 4.0, "mrr_change_pct": -3.0}))
    assert [i.title for i in out.items] == ["API is down", "Reply to Ann", "4.0 months of runway left", "MRR is down 3.0% this week", "1 meeting today", "1 person is waiting on a reply"]
    assert out.items[1].detail == "Broken. You meet at 2:00 PM."
    assert out.headline == "3 things need you today."
    # The ones behind "2 more urgent emails" need the founder too, and one person with three emails is one person.
    many = [{**email, "id": f"u{n}"} for n in range(5)] + [{**email, "lane": "reply", "id": f"r{n}", "from": who} for n, who in enumerate(("Bo", "Bo", "Cy"))]
    out = brief.fallback_brief(data(emails=many))
    assert out.headline == "5 things need you today."
    assert [i.title for i in out.items if i.kind == "email"][3:] == ["2 more urgent emails", "2 people are waiting on a reply"]


def test_quiet_day_names_only_what_was_checked():
    out = brief.fallback_brief(data(missing=["gmail", "calendar", "github"]))
    assert out.headline == "Nothing urgent in your revenue and cash today."
    assert [i.title for i in out.items] == ["Revenue", "Link Gmail", "Link Google Calendar"]


def test_a_brief_with_nothing_linked_says_nothing_was_checked():
    nothing = data(missing=["gmail", "stripe", "calendar", "company", "github"], metrics={"cash_on_hand": None, "mrr": None})
    assert brief.checked(nothing) == []
    assert brief.checked(data(missing=["gmail", "calendar", "github"])) == ["revenue", "cash"]
    assert brief.checked(data(failed=["gmail"], missing=["github"])) == ["revenue", "cash"]


def test_a_shop_is_asked_for_mail_and_cash_before_stripe_and_never_for_github():
    out = brief.fallback_brief(data(business="ecommerce", metrics={"mrr": None}, missing=["stripe", "gmail", "calendar", "company", "github"]))
    assert [i.ref_id for i in out.items if i.kind == "connect"] == ["gmail", "calendar", "company", "stripe"]


def test_changes_compare_like_with_like():
    now = {"mrr": 1100.0, "currency": "usd", "cash_on_hand": 500.0, "cash_source": "mercury"}
    assert brief.changes({"mrr": 1000.0, "currency": "usd", "cash": 900.0, "cash_source": "manual"}, now, 0) == ["MRR up $100 to $1,100."]
    assert brief.changes({"mrr": 1100.0, "currency": "usd", "cash": 900.0, "cash_source": "mercury"}, now, 2) == ["Cash down $400 to $500.", "2 new customers."]
    assert brief.changes({}, now, None) == []


def test_background_brief_waits_for_the_founders_morning():
    at = datetime(2026, 12, 22, 12, 30, tzinfo=timezone.utc)
    assert not _brief_is_due(User(tz_offset=-480), 11, at)  # 4:30 AM
    assert _brief_is_due(User(tz_offset=-300), 11, at)  # 7:30 AM
    assert _brief_is_due(User(), 11, at) and not _brief_is_due(User(), 13, at)


def test_runway_plan_is_saved(client):
    assert client.get("/runway/plan", headers=AUTH).json() == {"plan": None}
    plan = {
        "hires": [{"id": "a", "name": "Engineer", "start": "2027-02", "monthly": 12000}],
        "growth_pct": 5,
        "one_off": None,
        "raise": {"amount": 2_000_000, "month": "2027-09"},
    }
    assert client.put("/runway/plan", headers=AUTH, json=plan).status_code == 200
    assert client.get("/runway/plan", headers=AUTH).json()["plan"] == plan
    for bad in ({"growth_pct": 900}, {"hires": [{"id": "a", "start": "2027-13", "monthly": 1}]}, {"raise": {"amount": -5, "month": "2027-01"}}):
        assert client.put("/runway/plan", headers=AUTH, json=bad).status_code == 422


def test_opening_the_app_again_leaves_out_mail_handled_since(client):
    client.post("/inbox/sync", headers=AUTH)
    before = client.post("/brief/refresh?tz_offset=0", headers=AUTH).json()["brief"]
    ref = next(i["ref_id"] for i in before["items"] if i["kind"] == "email")
    status = client.get(f"/inbox/{ref}", headers=AUTH).json()["status"]
    client.patch(f"/inbox/{ref}", headers=AUTH, json={"status": "archived"})
    try:
        after = client.post("/brief/today?tz_offset=0", headers=AUTH).json()["brief"]
        assert after["id"] == before["id"] and after["headline"] != before["headline"]
        assert ref not in [i["ref_id"] for i in after["items"]]
    finally:
        client.patch(f"/inbox/{ref}", headers=AUTH, json={"status": status})


async def test_mail_without_a_sender_does_not_stop_the_brief(founder, real_mode):
    db, user = founder
    db.add(Email(id="nobody", user_id=user.id, subject="Hello", body="Hi", lane="reply", status="new", draft_sources=[]))
    await db.commit()
    try:
        b = await brief.today(db, user, 0)
        assert "Someone." in [i["detail"] for i in b.items]
    finally:
        await db.execute(delete(Email).where(Email.user_id == user.id))
        await db.commit()


async def test_a_brief_belongs_to_the_day_its_facts_are_from(founder, real_mode, monkeypatch):
    """One that is still being written at midnight must not pass for the new day's."""
    db, user = founder
    user.cash_on_hand, user.monthly_expenses = 100_000, 20_000
    await db.commit()
    asked = []

    async def slow(*_, **__):
        asked.append(datetime.now(timezone.utc))
        raise ValueError

    monkeypatch.setattr(llm, "available", lambda: True)
    monkeypatch.setattr(llm, "parse", slow)
    assert (await brief.today(db, user, 0)).created_at <= asked[0]


def test_an_overdrawn_account_has_no_runway_rather_than_a_negative_one():
    assert metrics.bank_runway({"cash": -5_000, "net_burn": 10_000})["runway_months"] == 0


async def test_a_dead_key_does_not_buy_a_new_brief_all_day(founder, real_mode, monkeypatch):
    db, user = founder
    paid, answers = [], [False]

    async def parse(*_, **__):
        paid.append(1)
        return brief.BriefResult(headline="Hi", items=[brief.BriefItem(title="x", detail="x", kind="other", priority="low")])

    async def revenue(_):
        if not answers[0]:
            raise Rejected("Stripe didn't accept the saved key.")
        return {"mrr": 1000.0, "currency": "usd"}

    async def nobody_new(*_):
        return []

    monkeypatch.setattr(llm, "available", lambda: True)
    monkeypatch.setattr(llm, "parse", parse)
    monkeypatch.setattr(stripe, "metrics", revenue)
    monkeypatch.setattr(stripe, "new_customers_since", nobody_new)
    # Midday, so ten hours of it are the same day.
    real_start, looked = brief.day_start, []
    monkeypatch.setattr(brief, "day_start", lambda offset, now: now - timedelta(hours=11))
    assert real_start(0, datetime(2026, 12, 25, 9, tzinfo=timezone.utc)).hour == 0

    async def ten_minutes_later():
        looked.append(await brief.today(db, user, 0))
        for b in (await db.execute(select(Brief).where(Brief.user_id == user.id))).scalars():
            b.created_at -= timedelta(minutes=10)
        if user.id in brief._tried:
            brief._tried[user.id] -= timedelta(minutes=10)
        await db.commit()

    for _ in range(30):  # five hours of the background job
        await ten_minutes_later()
    assert len(paid) == 1 and len({b.id for b in looked}) == 1
    # The key is replaced. The next look finds out, and the brief is written with revenue in it.
    answers[0] = True
    for _ in range(3):
        await ten_minutes_later()
    assert len(paid) == 2 and "stripe" not in looked[-1].facts["failed"]
    # An account that comes and goes gets a few briefs a day, not one each time.
    for n in range(24):
        answers[0] = n % 2 == 0
        looked[-1].facts = {**looked[-1].facts, "failed": ["stripe"]}
        await db.commit()
        await ten_minutes_later()
    assert len(paid) == 1 + brief.GAPS_A_DAY
