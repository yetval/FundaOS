"""Two people, or two agents, on one bug: one of them gets it, and the other hears who did."""

import asyncio
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.dialects import postgresql

from app.config import get_settings
from app.db import SessionLocal
from app.integrations import github
from app.main import app
from app.models import Email, FixClaim, User
from app.services import claims, stored
from tests.conftest import AUTH
from tests.test_promises import Api, add, clean, do, me, sent  # noqa: F401  (fixtures)

A, B = "computer-a-0123456789", "computer-b-0123456789"
ISSUE = {"repo": "acme/app", "number": 151}


@pytest.fixture(autouse=True)
def none_left(client):
    yield

    async def go():
        async with SessionLocal() as db:
            await db.execute(delete(FixClaim))
            await db.commit()

    asyncio.run(go())


@pytest.fixture
def take(do):  # noqa: F811
    def _take(email, holder=A, code=200, **more):
        return do("POST", "/fix-claims", code, email_id=email, holder=holder, who={A: "Alex", B: "Sam"}.get(holder, holder), **more)["claim"]

    return _take


@pytest.fixture
def news(do):  # noqa: F811
    def _news(email, what, holder=A, code=200, commits=(), files=0):
        return do("POST", "/promises/fix", code, email_id=email, news=what, holder=holder, commits=list(commits), files=files)

    return _news


def later(**kw):
    async def go():
        async with SessionLocal() as db:
            await db.execute(update(FixClaim).values(until=datetime.now(timezone.utc) - timedelta(**kw)))
            await db.commit()

    asyncio.run(go())


def test_when_many_press_start_at_once_one_gets_it(add):  # noqa: F811
    async def go(email):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t", headers=AUTH) as c:
            asks = (c.post("/fix-claims", json={"email_id": email, "holder": f"computer-{n}-0123456789", "who": f"P{n}", "issue": ISSUE}) for n in range(8))
            out = await asyncio.gather(*asks)
            won = [r.json()["claim"]["who"] for r in out if r.status_code == 200]
            told = {r.json()["claim"]["who"] for r in out if r.status_code == 409}
            assert len(won) == 1 and len(out) - len(won) == 7 and told == set(won)

    for _ in range(5):
        email = add()
        asyncio.run(go(email))
        later(minutes=1)


def test_all_of_it_or_none(take, add, do):  # noqa: F811
    first, second = add(), add(subject="Export broken")
    claim = take(first, issue=ISSUE)
    assert claim["mine"] and (claim["who"], claim["name"]) == ("Alex", "Priya Raman")
    held = take(second, B, 409, issue={**ISSUE, "repo": "Acme/App"})  # another email, the same issue
    assert (held["who"], held["mine"], held["email_id"]) == ("Alex", False, first) and A not in str(held)
    assert do("POST", f"/inbox/{second}/fix-prompt", holder=B)["claim"] is None  # so nothing was kept of the one that failed
    take(second, B)
    assert not take(second, A, 409)["mine"]
    mine = take(second, B, issue={**ISSUE, "number": 7})  # the same computer goes on with its own
    assert mine["mine"]


def test_one_founder_with_two_agents_is_told_as_well(take, add):  # noqa: F811
    first, second = add(thread_id="t-1"), add(subject="Export broken", from_name="Ana")
    take(first, issue=ISSUE)
    held = take(second, issue=ISSUE, code=409)
    assert held["mine"] and held["email_id"] == first
    again = add(thread_id="t-1")  # the customer wrote again in the same conversation
    assert take(again, code=409)["email_id"] == first


def test_it_lapses_by_the_servers_clock_and_goes_as_a_whole(take, add, do):  # noqa: F811
    i = add()
    mine = take(i, issue=ISSUE)
    do("PATCH", f"/fix-claims/{mine['id']}", holder=A)
    later(seconds=1)
    do("PATCH", f"/fix-claims/{mine['id']}", holder=A)  # nobody took it, so it goes on
    take(i, B, 409)
    later(seconds=1)
    assert do("POST", f"/inbox/{i}/fix-prompt", holder=B)["claim"]["lapsed"]
    assert take(i, B)["who"] == "Sam"
    out = do("PATCH", f"/fix-claims/{mine['id']}", 409, holder=A)  # the issue isn't left behind as a part of the old one
    assert out["code"] == "claimed"


def test_a_take_over_names_the_one_it_replaces(take, add, do):  # noqa: F811
    i = add()
    old = take(i)
    take(i, B, 409, instead_of="someone-else")
    third = "computer-c-0123456789"

    async def go():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t", headers=AUTH) as c:
            asks = (c.post("/fix-claims", json={"email_id": i, "holder": h, "who": h[:10], "instead_of": old["id"]}) for h in (B, third))
            return sorted(r.status_code for r in await asyncio.gather(*asks))

    assert asyncio.run(go()) == [200, 409]
    do("PATCH", f"/fix-claims/{old['id']}", 409, holder=A)


def test_only_the_holder_is_heard(take, news, add, do, sent):  # noqa: F811
    i = add()
    do.reply(i)
    old = take(i)
    news(i, "started")
    news(i, "ready", files=2)
    assert news(i, "ready", B, 409, files=9)["claim"]["who"] == "Alex"
    take(i, B, instead_of=old["id"])
    [p] = do.rows()
    assert not p["ready_at"] and not p["fix_started_at"]  # what changed is on the other computer
    news(i, "started", B)
    for late in ("stopped", "undone", "ready"):
        news(i, late, A, 409, files=1)
    [p] = do.rows()
    assert p["fix_started_at"] and not p["ready_at"] and p["claim"]["who"] == "Sam"
    do("POST", "/promises/fix", 409, email_id=i, news="stopped")  # an older app doesn't say who it is


def test_closing_with_nothing_changed_gives_it_back(take, news, add, do):  # noqa: F811
    i = add()
    take(i)
    news(i, "started")
    assert news(i, "stopped")["promises"] == []
    take(i, B)
    mine = do("POST", f"/fix-claims/{claims.id_of(A, i)}/release", holder=A)
    assert mine == {"ok": True}
    take(i, A, 409)  # giving back what isn't yours changes nothing


def test_changes_that_wait_for_an_answer_do_not_lapse(take, news, add, do, sent):  # noqa: F811
    i = add()
    do.reply(i)
    take(i)
    news(i, "started")
    news(i, "ready", files=1)
    held = take(i, B, 409)
    assert (held["state"], held["lapsed"], held["fixed"]) == ("changed", False, False)
    p = do.rows()[0]["id"]
    do.change(p, fixed=True)
    assert take(i, B, 409)["fixed"]
    do.change(p, shipped=True)
    take(i, B)


def test_late_news_about_a_bug_that_is_over_keeps_nothing_claimed(take, news, add, do, sent):  # noqa: F811
    for over in ({"dropped": True}, {"shipped": True}):
        i = add()
        do.reply(i)
        take(i)
        news(i, "started")
        do.change(next(p["id"] for p in do.rows() if p["email"]["id"] == i), **over)
        news(i, "ready", files=1)  # the agent was still open, and is closed now
        take(i, B)


def test_two_customers_wait_for_one_fix(take, news, add, do, sent):  # noqa: F811
    first, second = add(), add(subject="Export broken", from_name="Ana", from_email="ana@o.app")
    mine = take(first, issue=ISSUE)
    news(first, "started")
    do("POST", f"/fix-claims/{mine['id']}/customers", 409, holder=B, email_id=second)
    do("POST", f"/fix-claims/{mine['id']}/customers", holder=A, email_id=second)
    news(first, "ready", commits=["Stream the export"])
    a, b = do.rows()
    assert b["fix_email_id"] == first and a["ready_at"] and b["ready_at"] and b["commits"] == ["Stream the export"]
    assert take(second, B, 409)["who"] == "Alex"
    do.change(a["id"], shipped=True)
    take(second, B, 409)  # Ana still waits for it
    do.change(b["id"], shipped=True)
    take(second, B)


def test_the_plan_says_who_is_on_something_similar(take, add, do):  # noqa: F811
    first = add(subject="CSV export times out")
    take(first)
    out = do("POST", f"/inbox/{add(subject='Our CSV export never finishes', from_name='Ana')}/fix-prompt", holder=B)
    assert [(s["who"], s["email_id"], s["mine"]) for s in out["similar"]] == [("Alex", first, False)]
    assert do("POST", f"/inbox/{add(subject='Lunch?', body='Thursday')}/fix-prompt", holder=B)["similar"] == []


def test_nobody_elses_and_gone_with_the_account(take, add, do, me):  # noqa: F811
    i = add()
    take(i)

    async def other():
        async with SessionLocal() as db:
            db.add(User(id="c-other", investor_emails=[], github_repos=[]))
            await db.flush()
            db.add(Email(id="c-theirs", user_id="c-other", draft_sources=[]))
            await db.commit()
            them = await db.get(User, "c-other")
            await claims.take(db, them, await db.get(Email, "c-theirs"), B, "Kim", claims.issue_key(**ISSUE))

    asyncio.run(other())
    take(i, issue=ISSUE)  # the same issue number in another company
    do("POST", "/fix-claims", 404, email_id="c-theirs", holder=A, who="Alex")

    async def forget():
        async with SessionLocal() as db:
            await stored.forget_everything(db, await db.get(User, "c-other"))
            await stored.forget_mail(db, await db.get(User, me))
            return (await db.execute(select(FixClaim))).first()

    assert asyncio.run(forget()) is None
    do("POST", "/demo/restart", setup=False)


async def test_postgres_gets_one_statement_that_decides():
    """Not run against a Postgres. It checks that what would be sent is one insert that resolves the conflict itself."""
    said = []

    class Db:
        def get_bind(self):
            return type("Bind", (), {"dialect": postgresql.dialect()})

        async def execute(self, statement):
            said.append(str(statement.compile(dialect=postgresql.dialect())))
            return type("R", (), {"first": lambda self: None})()

    now = datetime.now(timezone.utc)
    row = {"user_id": "u", "key": "k", "claim_id": "c", "holder": A, "who": "Alex", "email_id": "e", "state": "fixing", "started_at": now, "seen_at": now, "until": now}
    assert await claims._put(Db(), row, now) is False
    [sql] = said
    assert sql.startswith("INSERT INTO fix_claims") and "ON CONFLICT (user_id, key) DO UPDATE" in sql and "WHERE" in sql and "RETURNING" in sql


# ---- GitHub, asked again right before a fix starts


class Hub:
    def __init__(self, issue, pulls=(), branches=()):
        self.issue, self.pulls, self.branches, self.asked = issue, list(pulls), list(branches), []

    async def get(self, path, params=None):
        self.asked.append(path)
        return {"login": "alex"} if path == "/user" else self.pulls if path.endswith("/pulls") else self.branches if path.endswith("/branches") else self.issue


def pull(number, ref="main-work", title="Something", body=None):
    return {"number": number, "title": title, "body": body, "user": {"login": "sam"}, "html_url": f"u{number}", "head": {"ref": ref}}


def test_who_is_on_an_issue_right_now(client, monkeypatch):
    hub = Hub(
        {"state": "closed", "closed_at": "2026-12-25T10:00:00Z", "assignees": [{"login": "alex"}, {"login": "kim"}]},
        [pull(1, "fix/151-export"), pull(2, body="Fixes #151"), pull(3, title="Release v1.151"), pull(4, body="See #1510 and other/repo#151"), pull(5, body="acme/app#151")],
        [{"name": n} for n in ("fix/151-export", "sam/151", "v1.151", "fix-1511", "main")],
    )

    async def get_client(*_):
        return hub

    monkeypatch.setattr(get_settings(), "demo_mode", False)
    monkeypatch.setattr(github, "get_client", get_client)
    now = client.get("/issues/now", params=ISSUE, headers=AUTH).json()
    assert (now["state"], now["assignees"], now["you"]) == ("closed", ["alex", "kim"], "alex")
    assert [p["number"] for p in now["pull_requests"]] == [1, 2, 5] and now["branches"] == ["sam/151"]
    for bad in ({"repo": "../user", "number": 1}, {"repo": "acme/app/x", "number": 1}, {"repo": "acme/app", "number": -1}):
        assert client.get("/issues/now", params=bad, headers=AUTH).status_code == 422


async def test_a_pull_request_merged_into_another_branch_is_not_out(monkeypatch):
    soon = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()

    def merged(number, ref):
        return {"number": number, "title": "t", "merged_at": soon, "updated_at": soon, "html_url": "u", "base": {"ref": ref, "repo": {"default_branch": "main"}}}

    class Client:
        async def get(self, path, params=None):
            return [merged(1, "develop"), merged(2, "main")] if path.endswith("/pulls") else []

    async def get_client(*_):
        return Client()

    monkeypatch.setattr(get_settings(), "demo_mode", False)
    monkeypatch.setattr(github, "get_client", get_client)
    [repo] = (await github.recent_activity("u", ["acme/app"]))["repos"]
    assert [p["number"] for p in repo["merged_pull_requests"]] == [2]


def test_an_issue_found_by_what_the_email_says(client, add, do, monkeypatch):  # noqa: F811
    async def issues(*_, **__):
        row = {"repo": "acme/app", "number": 9, "title": "Crash on settings page when changing plan", "assignee": "alex", "assignees": ["alex"], "created_at": "", "url": ""}
        return [row, {**row, "number": 151, "title": "CSV export times out", "assignee": None, "assignees": []}]

    async def you(_):
        return "alex"

    monkeypatch.setattr(github, "open_issues", issues)
    monkeypatch.setattr(github, "my_login", you)
    out = do("POST", f"/inbox/{add(subject='Quick question', body='Hi. The settings page crashes when I change my plan.')}/fix-prompt", holder=A)
    assert [i["number"] for i in out["issues"]] == [9] and out["you"] == "alex" and "assigned to the founder" in out["prompt"]


def test_who_else_got_the_email_is_said(add, do, me):  # noqa: F811
    async def address():
        async with SessionLocal() as db:
            return (await db.get(User, me)).email

    mine = asyncio.run(address()) or "nobody@x.co"
    i = add(cc=f'"Ortiz, Tom" <tom@b.io>, legal@b.io, {mine}, PRIYA@b.io')
    assert do("GET", f"/inbox/{i}")["cc"] == ["Ortiz, Tom", "legal@b.io"]
    assert do("GET", f"/inbox/{add()}")["cc"] == []


def test_the_founder_is_never_listed_as_left_out(add, do, monkeypatch):  # noqa: F811
    from app.integrations import signin

    async def status(user_id, service):
        return signin.Status(on=True, account="ada.work@lumen.dev")

    monkeypatch.setattr(signin, "status", status)
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    monkeypatch.setattr(get_settings(), "gmail_address", "ada@gmail.com")
    i = add(cc="Ada <A.da+lists@googlemail.com>, ada.work@lumen.dev, a.d.a@lumen.dev, adam@gmail.com")
    assert do("GET", f"/inbox/{i}")["cc"] == ["a.d.a@lumen.dev", "adam@gmail.com"]
