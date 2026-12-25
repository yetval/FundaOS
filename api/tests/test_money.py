"""Every number a founder repeats to an investor, with examples worked out by hand."""

import socket
from datetime import date, datetime, timedelta, timezone

import pytest

from app.config import get_settings
from app.integrations import calendar, calendar_ics, github, mercury, stripe
from app.integrations.client import NotConnected, ProviderError, Unreachable
from app.integrations.gmail import RawEmail
from app.models import Email, Incident, Monitor, User
from app.services import brief, inbox, meetings, metrics, raising, spending, updates, uptime

NOW = datetime(2026, 12, 24, 12, tzinfo=timezone.utc)
TODAY = NOW.date()


def ago(days, of=NOW):
    return int((of - timedelta(days=days)).timestamp())


def price(amount=None, interval="month", count=1, usage="licensed", **kw):
    return {"id": "p", "unit_amount": amount, "recurring": {"interval": interval, "interval_count": count, "usage_type": usage}, **kw}


def sub(*prices, qty=1, **kw):
    items = [p if "price" in p else {"price": p, "quantity": qty} for p in prices]
    return {"id": f"s{id(items)}", "currency": "usd", "start_date": ago(200), "items": {"data": items}, **kw}


def compute(active, canceled=(), new=0):
    return stripe.compute_metrics(list(active), list(canceled), new, NOW)


class Fake:
    """Answers by path. A function gets the params, and an exception is raised."""

    via = "token"

    def __init__(self, **paths):
        self.paths, self.asked = {k.replace("__", "/"): v for k, v in paths.items()}, []

    async def get(self, path, params=None):
        self.asked.append((path, dict(params or {})))
        answer = next((v for k, v in self.paths.items() if path.endswith(k)), ProviderError(f"{path} 403"))
        if callable(answer) and not isinstance(answer, type):
            answer = answer(params or {})
        if isinstance(answer, Exception):
            raise answer
        return answer


@pytest.fixture
def link(monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_mode", False)

    def use(module, fake):
        async def get_client(*_):
            return fake

        monkeypatch.setattr(module, "client_or_pasted" if module is calendar else "get_client", get_client)
        return fake

    return use


# ---- MRR


@pytest.mark.parametrize(
    ("s", "mrr"),
    [
        (sub(price(1200, "week")), 52.14),  # 12 * 365 / 84
        (sub(price(120_000, "year"), price(500)), 105),
        (sub(price(500), qty=0), 0),  # nobody is paying for zero seats
        (sub(price(None, unit_amount_decimal="0.5"), qty=10_000), 50),  # half a cent each
        (sub(price(5000), currency="jpy"), 5000),
        (sub(price(5000), currency="kwd"), 5),
        (sub(price(5000), currency="ugx"), 50),  # Stripe keeps two decimals here
        (sub(price(1000, transform_quantity={"divide_by": 10, "round": "up"}), qty=25), 30),
        (sub(price(None, billing_scheme="tiered", tiers_mode="graduated", tiers=[{"up_to": 10, "unit_amount": 500}, {"up_to": None, "unit_amount": 300, "flat_amount": 1000}]), qty=15), 75),
        (sub(price(None, billing_scheme="tiered", tiers_mode="volume", tiers=[{"up_to": 10, "unit_amount": 500}, {"up_to": None, "unit_amount": 300}]), qty=15), 45),
        (sub(price(10_000), discount={"coupon": {"percent_off": 25, "duration": "forever"}}), 75),
        (sub(price(10_000), discounts=[{"source": {"coupon": {"amount_off": 2000, "currency": "usd", "duration": "repeating"}}}]), 80),
        (sub(price(120_000, "year"), discounts=[{"coupon": {"amount_off": 12_000, "currency": "usd", "duration": "forever"}}]), 90),
        (sub(price(10_000), discounts=[{"coupon": {"percent_off": 50, "duration": "once"}}]), 100),
    ],
)
def test_what_one_subscription_brings_in(s, mrr):
    assert round(stripe.subscription_mrr(s), 2) == mrr and not stripe.read_subscription(s)[1]


def test_what_cannot_be_counted_is_said_and_not_a_zero_or_a_guess():
    usage, steps, off = sub(price(300, usage="metered"), price(1000)), sub(price(None, billing_scheme="tiered")), sub(price(1000), discounts=["di_1"])
    m = compute([usage, steps, off])
    assert m["mrr"] == 20 and m["mrr_notes"] == [
        "Usage-based prices aren't in MRR.",
        "The price of 1 subscription couldn't be read, so MRR is without it.",
        "The discount on 1 subscription couldn't be read, so MRR is before it.",
    ]


def test_currencies_are_not_added_up():
    m = compute([sub(price(10_000)), sub(price(10_000)), sub(price(50_000), currency="eur"), sub(price(9000), currency="jpy")])
    assert (m["mrr"], m["currency"]) == (200, "usd")
    assert m["mrr_notes"] == ["Another 500 EUR and 9,000 JPY a month isn't in MRR, because currencies aren't converted."]


def test_late_payments_count_and_paused_ones_do_not():
    m = compute([sub(price(1000), status="past_due"), sub(price(1000), pause_collection={"behavior": "void"})])
    assert m["mrr"] == 10 and m["active_subscriptions"] == 1


def test_the_week_counts_what_began_and_ended_to_pay_in_it():
    asked_long_ago = sub(price(5000), canceled_at=ago(40), ended_at=ago(2), customer="a")
    converted = sub(price(3000), start_date=ago(16), trial_end=ago(2))
    never_paid = sub(price(9000), start_date=ago(16), trial_end=ago(2), canceled_at=ago(5), ended_at=ago(2), customer="b")
    in_and_out = sub(price(7000), start_date=ago(5), ended_at=ago(1), customer="c")
    m = compute([sub(price(10_000)), converted], [asked_long_ago, never_paid, in_and_out])
    assert (m["mrr"], m["mrr_week_ago"], m["mrr_change_pct"]) == (130, 150, -13.3)
    assert (m["churned_30d"], m["churned_mrr_30d"]) == (2, 120)


def test_moving_to_another_plan_is_not_churn():
    old = [sub(price(1000), ended_at=ago(3), customer="a"), sub(price(1000), ended_at=ago(3), customer="gone"), sub(price(2000), ended_at=ago(3), customer="gone"), sub(price(0), ended_at=ago(3), customer="free")]
    m = compute([sub(price(4000), customer="a", start_date=ago(3))], old)
    assert (m["churned_30d"], m["churned_mrr_30d"]) == (1, 30)


def test_no_change_is_never_minus_zero():
    m = compute([sub(price(1_000_000)), sub(price(1000), start_date=ago(1))], [sub(price(1001), ended_at=ago(1))])
    assert str(m["mrr_change_pct"]) == "0.0"


async def test_stripe_is_read_to_the_last_page_with_its_discounts_and_steps(link):
    rows = [{**sub(price(1000)), "id": f"s{n}"} for n in range(230)]
    rows[0]["discounts"] = ["di_1"]
    rows[1]["items"]["data"][0]["price"] = price(None, billing_scheme="tiered", id="steps", tiers_mode="volume")

    def subscriptions(params):
        if params["status"] != "active":
            return {"data": []}
        at = next((n + 1 for n, r in enumerate(rows) if r["id"] == params.get("starting_after")), 0)
        page = [dict(r) for r in rows[at : at + 100]]
        coupon = {"percent_off": 50, "duration": "forever"} if params.get("expand[]") == "data.discounts.source.coupon" else "half"
        if params.get("expand[]") and at == 0:
            page[0]["discounts"] = [{"source": {"coupon": coupon}}]
        return {"data": page, "has_more": at + 100 < len(rows)}

    fake = link(stripe, Fake(subscriptions=subscriptions, customers={"data": [{"id": "c"}]}, prices__steps={"tiers": [{"up_to": None, "unit_amount": 700}]}))
    m = await stripe.metrics("u")
    assert (m["mrr"], m["active_subscriptions"], m["mrr_notes"]) == (228 * 10 + 5 + 7, 230, [])
    canceled = next(p for path, p in fake.asked if p.get("status") == "canceled")
    assert "created[gte]" not in canceled  # a customer of three years who leaves is churn too


async def test_a_key_that_cannot_read_coupons_still_gives_an_honest_mrr(link):
    row = sub(price(1000), discounts=["di_1"])
    link(stripe, Fake(subscriptions=lambda p: ProviderError("403") if p.get("expand[]") else {"data": [row] if p["status"] == "active" else []}, customers={"data": []}))
    m = await stripe.metrics("u")
    assert m["mrr"] == 10 and "before it" in m["mrr_notes"][0]


async def test_half_an_answer_from_stripe_is_no_answer(link, monkeypatch):
    page = {"data": [sub(price(1000))], "has_more": True}
    link(stripe, Fake(subscriptions=lambda p: Unreachable("gone") if p.get("starting_after") else page))
    with pytest.raises(Unreachable):
        await stripe.metrics("u")
    monkeypatch.setattr(stripe, "MAX_PAGES", 2)
    link(stripe, Fake(subscriptions=page))
    with pytest.raises(stripe.TooMany):
        await stripe.metrics("u")
    link(stripe, Fake(subscriptions={"data": []}, customers={"data": [{"id": "c"}], "has_more": True}))
    assert (await stripe.metrics("u"))["new_customers_30d"] is None


async def test_a_customer_with_two_records_keeps_their_plan(link):
    paying = {"id": "c2", "name": "Acme", "created": ago(400), "subscriptions": {"data": [{**sub(price(9900, nickname="Growth"), currency="eur"), "status": "active"}]}}
    link(stripe, Fake(customers={"data": [{"id": "c1", "name": "New", "created": ago(1), "subscriptions": {"data": []}}, paying]}))
    c = await stripe.customer_by_email("u", "a@acme.co")
    assert (c["name"], c["mrr"], c["currency"], c["plans"]) == ("Acme", 99, "eur", ["Growth"])


# ---- Bank


def tx(day, amount, **kw):
    return {"id": f"{day}{amount}{kw}", "postedAt": f"{day}T18:00:00Z", "amount": amount, "kind": "externalTransfer", "status": "sent", **kw}


@pytest.mark.parametrize("payday", [1, 5, 15, 24, 25, 28, 29, 30, 31])
def test_a_month_costs_the_same_on_every_day_of_the_year(payday):
    """A payroll of 30,000 once a month is 30,000 a month. In the last 90 days there are sometimes only two of them."""
    last = lambda y, m: (date(y + m // 12, m % 12 + 1, 1) - timedelta(days=1)).day  # noqa: E731
    paid = [date(y, m, min(payday, last(y, m))) for y in (2025, 2026) for m in range(1, 13)]
    wrong = []
    for n in range(365):
        today = date(2026, 1, 1) + timedelta(days=n)
        out = mercury.spending([tx(d, -30_000) for d in paid if today - timedelta(days=200) < d <= today], today)["monthly_out"]
        if out != 30_000:
            wrong.append((today, out))
    assert not wrong


def test_an_investors_wire_is_not_income():
    rows = [tx(f"2026-{m:02}-15", -40_000) for m in range(6, 13)] + [tx(f"2026-{m:02}-03", 10_000, counterpartyName="Stripe") for m in range(6, 13)]
    out = mercury.spending([*rows, tx("2026-12-10", 2_000_000, counterpartyName="Northside Ventures")], TODAY)
    assert (out["monthly_in"], out["net_burn"]) == (10_000, 30_000)
    assert out["notes"] == ["$2,000,000 that came in once from Northside Ventures isn't counted as income."]
    regular = mercury.spending([*rows, *(tx(f"2026-{m:02}-10", 90_000, counterpartyName="Big Customer") for m in (10, 11, 12))], TODAY)
    assert regular["net_burn"] == -60_000 and regular["notes"] == []


def test_a_month_ends_when_the_founders_does():
    late = [{**tx("2026-12-01", -500), "postedAt": "2026-12-01T03:00:00Z"}, tx("2026-06-01", -100)]
    history = lambda offset: {m["month"]: m["out"] for m in mercury.spending(late, TODAY, offset)["history"]}  # noqa: E731
    assert history(-480)["2026-11"] == 500 and history(0)["2026-11"] == 0


async def test_treasury_is_cash_and_is_missed_out_loud(link):
    checking = {"name": "Checking", "status": "active", "type": "mercury", "kind": "checking", "currentBalance": 50_000}
    moved = tx("2026-12-01", -1_000_000, kind="treasuryTransfer")
    answers = {"accounts": {"accounts": [checking]}, "transactions": {"transactions": [moved]}}
    treasury = {"accounts": [{"status": "active", "currentBalance": 1_000_000}, {"status": "archived", "currentBalance": 7}]}
    fake = link(mercury, Fake(**answers, treasury=treasury))
    assert (await mercury.summary("u"))["cash"] == 1_050_000
    start = date.fromisoformat(next(p["start"] for path, p in fake.asked if path.endswith("transactions")))
    assert start.day == 1 and 181 <= (datetime.now(timezone.utc).date() - start).days <= 215  # six full months
    link(mercury, Fake(**answers))
    out = await mercury.summary("u")
    assert out["cash"] == 50_000 and out["notes"] == ["Mercury Treasury couldn't be read, so its balance isn't in the cash."]
    link(mercury, Fake(**{**answers, "transactions": {"transactions": []}}))
    assert (await mercury.summary("u"))["notes"] == []


async def test_a_page_that_repeats_is_an_error_and_not_more_spending(link):
    page = {"transactions": [tx("2026-12-01", -1000)], "page": {"nextPage": "x"}}
    link(mercury, Fake(accounts={"accounts": []}, treasury={"accounts": []}, transactions=page))
    with pytest.raises(ProviderError, match="all of your transactions"):
        await mercury.summary("u")


def test_runway_says_the_same_as_the_app():
    """app/src/lib/runway.ts gives 0 when overdrawn, and "10+ years" when it's far away. Neither is "default alive"."""
    assert spending.bank_runway({"cash": -5, "net_burn": -100}, TODAY) == {"runway_months": 0, "net_burn": -100}
    assert spending.runway_months(0, 0, [50], TODAY) == pytest.approx(8 / 31)
    far = spending.bank_runway({"cash": 1e7, "net_burn": 1000}, TODAY)
    assert far["runway_months"] == 10_000 and spending.months_text(far["runway_months"]) == "10+ years"
    assert spending.bank_runway({"cash": 0, "net_burn": -1}, TODAY)["note"]


# ---- What is said about them


@pytest.fixture
def founder():
    return User(id="nobody", name="Ada L", company_name="Lumen", email="ada@gmail.com", investor_emails=[], github_repos=[], cash_on_hand=100_000, monthly_expenses=20_000, tz_offset=0)


def answers(monkeypatch, stripe_says, bank_says):
    for module, name, said in ((stripe, "metrics", stripe_says), (mercury, "summary", bank_says)):

        async def answer(*_, said=said):
            if isinstance(said, Exception):
                raise said
            return said

        monkeypatch.setattr(module, name, answer)


async def test_runway_without_revenue_says_so_and_does_not_reach_investors(founder, monkeypatch):
    answers(monkeypatch, ProviderError("Stripe is down"), NotConnected("mercury"))
    m = await metrics.business_metrics(founder)
    assert m["runway_months"] == 5 and m["runway_notes"] == ["Stripe didn't answer, so revenue counts as zero."]
    assert not metrics.runway_is_solid(m)
    data = {"emails": [], "metrics": m, "meetings": [], "incidents": [], "monitors": [], "github": None, "since_last_brief": None, "missing": [], "failed": ["stripe"]}
    assert "revenue counts as zero" in brief.fallback_brief(data).items[0].detail
    assert meetings._numbers(m) == "Couldn't check MRR or runway just now."

    answers(monkeypatch, compute([sub(price(1_000_000), currency="eur")]), ProviderError("Mercury is down"))
    m = await metrics.business_metrics(founder)
    assert meetings._numbers(m) == "Numbers to have ready: MRR 10.0k EUR (+0.0% this week). Couldn't check runway just now."
    assert "cash" not in brief.checked({**data, "metrics": m, "failed": ["mercury"]})

    answers(monkeypatch, NotConnected("stripe"), {"cash": 0, "monthly_out": 10, "net_burn": 10})
    assert meetings._numbers(await metrics.business_metrics(founder)) == "Numbers to have ready: runway 0.0 months."


async def test_revenue_in_another_currency_never_makes_a_company_look_profitable(founder, monkeypatch):
    answers(monkeypatch, compute([sub(price(1_500_000), currency="jpy")]), NotConnected("mercury"))
    m = await metrics.business_metrics(founder)
    assert m["mrr"] == 1_500_000 and (m["runway_months"], m["net_burn"]) == (5, 20_000)
    assert m["runway_notes"] == ["Your revenue is in JPY and isn't counted, because your cash and costs are in dollars."]


async def test_the_fixed_reply_to_an_investor_has_the_right_currency_and_no_shaky_runway(founder, monkeypatch):
    founder.investor_emails = ["dana@fund.vc"]
    mail = Email(id="x", from_email="dana@fund.vc", subject="Numbers?")
    answers(monkeypatch, compute([sub(price(1_500_000), currency="jpy")]), NotConnected("mercury"))
    text, _ = await inbox._plain_draft(founder, mail, None)
    assert "MRR is 1,500,000 JPY" in text and "runway is 5.0 months" in text
    answers(monkeypatch, ProviderError("Stripe is down"), ProviderError("Mercury is down"))
    text, sources = await inbox._plain_draft(founder, mail, None)
    assert "runway" not in text and sources == []


async def test_the_update_has_the_right_currency_and_month_and_no_shaky_runway(client, monkeypatch, founder):
    from app.db import SessionLocal

    monkeypatch.setattr(get_settings(), "demo_mode", False)
    monkeypatch.setattr(get_settings(), "github_token", None)
    m = compute([sub(price(1_842_000), currency="eur")], new=3)
    async with SessionLocal() as db:
        db.add(founder)
        await db.commit()
        answers(monkeypatch, m, ProviderError("Mercury is down"))
        body = (await updates.generate(db, founder)).body
        assert "- MRR: 18,420 EUR" in body and "Runway" not in body
        answers(monkeypatch, m, NotConnected("mercury"))
        u = await updates.generate(db, founder)
        assert u.metrics["runway_months"] == 5 and "Runway" not in u.body  # 100,000 / 20,000: euros don't come off dollars
        await db.rollback()
    assert updates.period_label(datetime(2027, 1, 1, 3, tzinfo=timezone.utc), -480) == "December 2026"
    assert updates.period_label(datetime(2026, 12, 31, 20, tzinfo=timezone.utc), 540) == "January 2027"


def test_money_below_zero_reads_like_money():
    assert brief._money(-5000) == "-$5,000" and brief._money(-5000, "eur") == "-5,000 EUR"


async def test_a_meeting_only_names_the_places_that_were_searched(client, founder, monkeypatch):
    from app.db import SessionLocal

    monkeypatch.setattr(get_settings(), "demo_mode", False)
    event = {"title": "Intro", "start": "x", "attendees": [{"email": "grace.lin@gmail.com", "name": "Grace"}]}
    said = {}
    for how, result in (("ok", None), ("missing", NotConnected("stripe")), ("failed", ProviderError("no"))):

        async def look(*_, result=result):
            if result:
                raise result

        monkeypatch.setattr(stripe, "customer_by_email", look)
        async with SessionLocal() as db:
            out = await meetings.prep_event(db, founder, event, None)
        said[how] = out["points"][0]
        assert out["kind"] == "external"  # two people with Gmail don't work at the same company
    assert said == {"ok": "No history with them in Stripe.", "missing": "Link Gmail or Stripe to see your history with them.", "failed": "Stripe didn't answer."}


# ---- Meetings, code and sites


async def test_a_meeting_that_was_declined_is_not_today(link):
    at = {"start": {"dateTime": "2026-12-24T10:00:00Z"}, "end": {"dateTime": "2026-12-24T10:30:00Z"}}
    me = {"email": "me@co.com", "self": True}
    pages = {
        None: {"items": [], "nextPageToken": "2"},
        "2": {"items": [{**at, "id": "yes", "attendees": [{**me, "responseStatus": "accepted"}]}, {**at, "id": "no", "attendees": [{**me, "responseStatus": "declined"}]}, {**at, "id": "ooo", "eventType": "outOfOffice"}]},
    }
    link(calendar, Fake(events=lambda p: pages[p.get("pageToken")]))
    assert [e["id"] for e in await calendar.events_between("u", NOW, NOW + timedelta(days=1))] == ["yes"]
    file = calendar_ics.parse(b"BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART:20261224T100000Z\nATTENDEE;PARTSTAT=DECLINED:mailto:me@co.com\nEND:VEVENT\nEND:VCALENDAR")
    file.owner = "me@co.com"
    (event,) = calendar_ics.between(file, NOW - timedelta(days=1), NOW + timedelta(days=1))
    assert calendar.parse_event(event) is None


async def test_everything_that_shipped_is_counted(link):
    recent = datetime.now(timezone.utc) - timedelta(days=1)
    pull = lambda n: {"number": n, "title": f"#{n}", "merged_at": recent.isoformat(), "updated_at": recent.isoformat(), "html_url": "u"}  # noqa: E731
    link(github, Fake(commits=[], pulls=lambda p: [pull(n) for n in range(130)][(p["page"] - 1) * 100 :][:100]))
    out = await github.recent_activity("u", ["a/b"])
    assert len(out["repos"][0]["merged_pull_requests"]) == 130


async def test_issues_behind_a_page_of_pull_requests_are_found(link):
    row = {"title": "t", "created_at": "2026-12-01T00:00:00Z", "html_url": "u"}
    pages = {1: [{**row, "number": n, "pull_request": {}} for n in range(100)], 2: [{**row, "number": 7}]}
    link(github, Fake(issues=lambda p: pages[p["page"]]))
    assert [i["number"] for i in await github.open_issues("u", ["a/b"])] == [7]


def incident(checks, start=NOW - timedelta(hours=10), end=NOW):
    return Incident(started_at=start, resolved_at=end, log=[{"at": (start + timedelta(minutes=n)).isoformat()} for n in checks])


def test_an_outage_is_only_as_long_as_somebody_saw():
    assert uptime.outage(incident([0, 1, 2, 3, 600]), NOW) == (3, False)  # closed for the night after three minutes
    assert uptime.outage(incident(range(601)), NOW) == (600, True)
    assert uptime.outage(incident(range(401, 601)), NOW) == (600, True)  # the log keeps the last 200 checks
    assert uptime._lasted(incident([0, 1, 2, 3, 600])) == "at least 3 minutes"


async def test_no_network_is_not_an_outage(client, monkeypatch):
    from app.db import SessionLocal

    class NoNetwork(socket.socket):
        def connect(self, address):
            raise OSError("no route")

    async def nothing(_):
        return False, None, 5, "ConnectError"

    monkeypatch.setattr(uptime, "probe", nothing)
    client.get("/me", headers={"Authorization": "Bearer test-token"})
    async with SessionLocal() as db:
        m = Monitor(user_id="founder", name="x", url="https://x.example", last_status="up")
        db.add(m)
        await db.flush()
        with monkeypatch.context() as patch:
            patch.setattr(uptime.socket, "socket", NoNetwork)
            assert uptime._offline(m.url) and not uptime._offline("http://localhost:3000")
            await uptime.check_monitor(db, m)
        assert m.last_status == "up"
        monkeypatch.setattr(uptime, "_offline", lambda _: False)
        monkeypatch.setattr(uptime, "AGAIN_SECONDS", 0)
        await uptime.check_monitor(db, m)
        assert m.last_status == "down"
    client.delete(f"/systems/monitors/{m.id}", headers={"Authorization": "Bearer test-token"})


async def test_an_outage_that_began_long_ago_and_goes_on_is_still_listed(client):
    from app.db import SessionLocal

    from .conftest import AUTH

    client.get("/me", headers=AUTH)
    async with SessionLocal() as db:
        m = Monitor(user_id="founder", name="Old", url="https://old.example", last_status="down")
        db.add(m)
        await db.flush()
        db.add(Incident(user_id="founder", monitor_id=m.id, started_at=datetime.now(timezone.utc) - timedelta(days=9), log=[]))
        await db.commit()
    try:
        assert "Old" in [i["monitor"] for i in client.get("/systems", headers=AUTH).json()["incidents"]]
    finally:
        client.delete(f"/systems/monitors/{m.id}", headers=AUTH)


# ---- The raise


def mail(body, subject="Hi", days=1):
    return RawEmail("i", None, None, "N", "a@b.vc", None, subject, body[:50], body, NOW - timedelta(days=days), [])


@pytest.mark.parametrize(
    ("body", "stage", "amount"),
    [
        ("We're in for $250k.", "committed", 250_000),
        ("We\u2019re in. I'll commit $250,000.", "committed", 250_000),
        ("We usually invest $2M, but we're in for $500k.", "committed", 500_000),
        ("We're in for up to $500k.", "committed", None),  # nobody knows how much of it
        ("We are in the middle of closing our own fund.", "contacted", None),
        ("We're in Berlin next week, coffee?", "meeting", None),
        ("Count me in for the call on Tuesday.", "meeting", None),
        ("We will commit to getting back to you by Friday.", "contacted", None),
        ("Before we send a term sheet, we need more time.", "contacted", None),
        ("We aren't ready for a term sheet.", "contacted", None),
        ("Attached is our term sheet.", "term_sheet", None),
        ("I won't be able to make Tuesday. Can we do a call on Thursday?", "meeting", None),
        ("We won't be able to invest this time.", "passed", None),
        ("Thanks, will read it.\n\nOn Mon, Dec 21, 2026 at 9:00 AM Ada <a@x.com> wrote:\n> Our data room and cap table are open.", "contacted", None),
    ],
)
def test_what_an_investor_really_said(body, stage, amount):
    letter = [mail(body)]
    assert raising.stage_of(letter) == stage
    assert raising.amount_of(letter) == amount


def test_a_no_stays_a_no_until_they_open_it_again():
    before = [mail("We decided to pass.", days=4), mail("Here is a term sheet", days=9)]
    assert raising.stage_of([mail("Thanks, keep us posted."), *before]) == "passed"
    assert raising.stage_of([mail("We changed our minds. Can we meet?"), *before]) == "meeting"


@pytest.mark.parametrize(
    ("body", "target", "name"),
    [
        ("A $4M seed round makes sense for where you are.", 4e6, "Seed"),
        ("Are you raising $2,500,000?", 2.5e6, None),
        ("We're raising US$3 million at a $15M cap.", 3e6, None),
        ("So $1M of the $4M round is in?", 4e6, None),
        ("We led Acme's $30M Series B round last month.", None, None),
        ("Our $200M fund backs seed companies. Tell me about the round.", None, None),
        ("Are you at around $50M in ARR?", None, None),  # "around" has "round" in it
        ("Would you raise at a $20M cap?", None, None),
        ("We usually write a $500k check into a Series A round.", None, None),
        ("Is the C$3M round still open?", None, None),
        ("Would you like us to lead your Series A?", None, "Series A"),
    ],
)
def test_the_target_and_round_are_the_founders_own(body, target, name):
    found, round_ = raising.find_target([mail(body)]), raising.find_round([mail(body)])
    assert (found and found["value"], round_ and round_["value"]) == (target, name)


async def test_the_founders_own_mail_is_not_an_investor(client, founder, monkeypatch):
    from app.db import SessionLocal

    async def search(*_):
        return [RawEmail("i", None, None, "Ada", "Ada@lumen.dev", None, "x", "", "As a general partner of our fund you'd lead the round. Term sheet?", NOW, [])]

    async def my_address(_):
        return "ada@lumen.dev"

    monkeypatch.setattr(get_settings(), "demo_mode", False)
    monkeypatch.setattr(raising.gmail, "search", search)
    monkeypatch.setattr(raising.gmail, "my_address", my_address)
    async with SessionLocal() as db:
        user = User(id="owner", email="founder@example.com", investor_emails=[], github_repos=[])
        db.add(user)
        await db.commit()
        assert (await raising.scan(db, user))["investors"] == []


def test_a_yes_without_an_amount_and_no_round_at_all():
    rows = [{"email": e, "stage": "committed", "amount": a, "emails": 1, "last": None} for e, a in (("a@b.vc", 50_000), ("c@d.vc", None))]
    out = raising.view(User(fundraise={"found": {"round": {"value": "Seed", "from": None}, "investors": rows}, "own": {"round": "none"}}))
    assert (out["committed"], out["committed_unknown"]) == (50_000, 1)
    assert out["round"] == {"value": None, "from": None, "by": "you"}


async def test_the_update_says_what_changed_since_last_month(client, monkeypatch, founder):
    from app.db import SessionLocal
    from app.models import Brief, InvestorUpdate

    monkeypatch.setattr(get_settings(), "demo_mode", False)
    monkeypatch.setattr(get_settings(), "github_token", None)
    now = datetime.now(timezone.utc)
    founder.id = "since-last-month"
    m = compute([sub(price(1_842_000), currency="usd")], new=None)
    answers(monkeypatch, m, NotConnected("mercury"))

    async def line(db):
        body = (await updates.generate(db, founder)).body
        assert "New customers" not in body  # Stripe couldn't count them, which isn't zero
        return next(x for x in body.splitlines() if x.startswith("- MRR"))

    async with SessionLocal() as db:
        db.add(founder)
        await db.commit()
        brief_of = lambda days, **facts: Brief(user_id=founder.id, created_at=now - timedelta(days=days), headline="x", items=[], facts=facts)  # noqa: E731
        # Too recent, too old, in another currency, or from a day Stripe didn't answer.
        db.add_all([brief_of(3, mrr=1.0, currency="usd"), brief_of(60, mrr=2.0, currency="usd"), brief_of(30, mrr=3.0, currency="eur"), brief_of(30, mrr=None, currency="usd")])
        await db.commit()
        assert await updates.mrr_before(db, founder, m, now) is None
        assert " since " not in await line(db)
        db.add(InvestorUpdate(user_id=founder.id, created_at=now - timedelta(days=28), period="x", subject="x", body="x", metrics={"mrr": 17_300.0, "currency": "usd"}))
        await db.commit()
        then = now - timedelta(days=28)
        assert await line(db) == f"- MRR: $18,420, up 6.5% since {then:%B} {then.day}"
        db.add(brief_of(30, mrr=18_420.0, currency="usd"))  # closer to a month ago
        await db.commit()
        assert ", the same as on " in await line(db)
        await db.rollback()


def test_shipped_work_reads_like_a_person_wrote_it():
    told = {
        "feat(billing): usage meter": "Added usage meter",
        "fix: signup regex (#12)": "Fixed signup",
        "Raise CSV export timeout from 2s to 5s": "Raised CSV export timeout from 2s to 5s",
        "[LUM-12] Support SAML SSO": "Added support for SAML SSO",
        "Usage-based billing meter": "Usage-based billing meter",
        "iOS widget": "iOS widget",
        "Build an onboarding tour": "Built an onboarding tour",
        "chore: bump deps": None,
        "Refactor signup form": None,
        "ci(deps): cache pnpm": None,
    }
    assert {title: updates.plain_title(title) for title in told} == told


def test_work_a_customer_still_reports_is_held_back():
    from app.models import Email

    at = lambda day: datetime(2026, 12, day, 12, tzinfo=timezone.utc)  # noqa: E731
    pull = lambda title, day: {"title": title, "at": at(day).isoformat()}  # noqa: E731
    report = lambda day, subject, body="": Email(id=str(day), subject=subject, body=body, received_at=at(day))  # noqa: E731
    pulls = [pull("Raise CSV export timeout from 2s to 5s", 10), pull("Usage-based billing meter", 11)]
    held = lambda *reports, more=(): sorted(updates.still_broken([*pulls, *more], list(reports)))  # noqa: E731
    assert held(report(12, "CSV export still timing out?")) == [0]
    assert held(report(12, "Help", "We tried exporting to CSV again and it failed")) == [0]
    assert held(report(9, "CSV export is timing out")) == []  # that is what it fixed
    assert held(report(12, "CSV export still timing out?"), more=[pull("Stream the CSV export", 13)]) == []  # settled since
    assert held(report(12, "Login fails with an error")) == []
    # The founder's own words, quoted below an answer, aren't a report.
    assert held(report(12, "Thanks", "Great\n\nOn Dec 11, 2026, Sam <s@l.co> wrote:\n> The CSV export timed out")) == []


async def test_a_model_never_sees_cash_or_a_claim_a_customer_denies(client, monkeypatch):
    from app.agent import llm
    from app.db import SessionLocal

    seen = []

    async def parse(system, prompt, schema, **_):
        seen.append(prompt)
        return updates.UpdateDraft(subject="s", body="b")

    monkeypatch.setattr(llm, "available", lambda: True)
    monkeypatch.setattr(llm, "parse", parse)
    async with SessionLocal() as db:
        user = await db.get(User, get_settings().dev_user_id)
        await updates.generate(db, user)
    import json

    data = json.loads(seen[-1].split("\n", 1)[1])
    assert not set(updates.PRIVATE) & set(data["metrics"]) and "1450000" not in seen[-1]
    assert data["still_broken"] == ["Raised CSV export timeout from 2s to 5s"]
    assert not any("CSV" in w["title"] for part in data["shipped"].values() for w in part)
