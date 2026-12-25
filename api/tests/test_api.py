import asyncio
from datetime import datetime, timedelta, timezone

import anthropic
import httpx
import pytest

from app.agent import llm
from app.config import get_settings
from app.db import SessionLocal
from app.integrations.demo import SAMPLE_DRAFT
from app.main import app
from app.models import Check, Email, Incident, Monitor, User
from app.services import inbox as inbox_service
from app.services import metrics, uptime
from app.services.updates import PROMPTS, unfilled
from tests.conftest import AUTH


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_auth_required(client):
    assert client.get("/me").status_code == 401
    assert client.get("/me", headers={"Authorization": "Bearer wrong"}).status_code == 401


def test_me_seeds_demo_founder(client):
    me = client.get("/me", headers=AUTH).json()
    assert me["company_name"] == "Lumen Labs"
    assert me["server"]["demo_mode"] is True
    assert me["server"]["ai_enabled"] is False


async def test_first_requests_at_once_all_see_the_demo_account(client, monkeypatch):
    from app.auth import current_user

    monkeypatch.setattr(get_settings(), "dev_user_id", "first-open")

    async def first():
        async with SessionLocal() as db:
            return (await current_user(AUTH["Authorization"], db)).onboarded

    assert await asyncio.gather(*(first() for _ in range(5))) == [True] * 5


def test_profile_update_validates(client):
    out = client.patch(
        "/me",
        headers=AUTH,
        json={"investor_emails": ["a@vc.com", "not-an-email"], "github_repos": ["acme/app", "bad"]},
    ).json()
    assert out["investor_emails"] == ["a@vc.com"]
    assert out["github_repos"] == ["acme/app"]
    client.patch("/me", headers=AUTH, json={"investor_emails": ["dana@northside.vc"], "github_repos": []})


def test_connections_demo(client):
    providers = client.get("/connections", headers=AUTH).json()["providers"]
    assert all(p["connected"] for p in providers.values())


def test_inbox_flow(client):
    assert client.post("/inbox/sync", headers=AUTH).json()["added"] == 6
    assert client.post("/inbox/sync", headers=AUTH).json()["added"] == 0
    emails = client.get("/inbox", headers=AUTH).json()["emails"]
    lanes = {e["id"]: e["lane"] for e in emails}
    assert lanes["demo-5"] == "fyi"  # no-reply sender
    assert lanes["demo-1"] == "urgent"  # "timing out" + deadline
    drafted = client.post("/inbox/demo-1/draft", headers=AUTH).json()
    assert drafted["status"] == "drafted" and drafted["draft"].startswith("Hi Priya")
    sent = client.post("/inbox/demo-1/send", headers=AUTH, json={"body": "Fixed in #142!"}).json()
    assert sent["status"] == "sent"
    assert client.post("/inbox/demo-1/send", headers=AUTH, json={"body": "again"}).status_code == 409
    assert "demo-1" not in [e["id"] for e in client.get("/inbox", headers=AUTH).json()["emails"]]


def test_times_carry_their_offset(client):
    """Without one the app reads UTC as local time and shows the wrong age."""
    emails = client.get("/inbox?include_done=true", headers=AUTH).json()["emails"]
    assert emails and all(e["received_at"].endswith("+00:00") for e in emails)


def test_metrics_and_runway(client):
    m = client.get("/metrics", headers=AUTH).json()
    assert m["mrr"] == 18420.0
    # 1.45M cash / (112k expenses - 18.42k MRR)
    assert m["runway_months"] == round(1_450_000 / (112_000 - 18_420), 1)


def test_systems(client):
    data = client.get("/systems", headers=AUTH).json()
    assert len(data["monitors"]) == 2
    assert data["incidents"] and data["incidents"][0]["summary"]
    checked = client.post("/systems/check", headers=AUTH)
    assert checked.status_code == 200
    data = client.get("/systems", headers=AUTH).json()
    assert [m["status"] for m in data["monitors"]] == ["up", "up"]
    assert len(data["incidents"]) == 1
    inc = client.get(f"/systems/incidents/{data['incidents'][0]['id']}", headers=AUTH).json()
    assert len(inc["log"]) == 5
    assert "UTC" not in inc["summary"] and " AM" not in inc["summary"]  # the app shows the time, on the founder's own clock
    api = data["monitors"][1]
    assert 99 < api["uptime_24h"] < 100 and 1430 <= api["watched_24h_minutes"] <= 1441
    assert data["monitors"][0]["uptime_24h"] == 100
    assert data["monitors"][0]["hours"] == [0] * 24
    assert len(api["hours"]) == 24 and 6 <= sum(api["hours"]) <= 9
    assert client.post("/systems/monitors", headers=AUTH, json={"name": "x", "url": "ftp://nope"}).status_code == 400


def test_a_good_explanation_is_not_replaced_by_a_plain_one(client):
    id = client.get("/systems", headers=AUTH).json()["incidents"][0]["id"]
    before = client.get(f"/systems/incidents/{id}", headers=AUTH).json()["summary"]
    assert client.post(f"/systems/incidents/{id}/summarize", headers=AUTH).json()["summary"] == before
    assert client.patch(f"/systems/incidents/{id}", headers=AUTH, json={"summary": "Mine"}).json()["summary"] == "Mine"
    assert client.patch(f"/systems/incidents/{id}", headers=AUTH, json={"summary": before}).json()["summary"] == before
    assert client.patch(f"/systems/incidents/{id}", headers=AUTH, json={"summary": ""}).status_code == 422
    assert client.patch("/systems/incidents/9999", headers=AUTH, json={"summary": "x"}).status_code == 404


async def test_uptime_counts_outages_and_only_the_time_somebody_was_looking(client):
    client.get("/me", headers=AUTH)
    now = datetime.now(timezone.utc)
    ago = lambda **kw: now - timedelta(**kw)  # noqa: E731
    async with SessionLocal() as db:
        m = Monitor(user_id="founder", name="x", url="https://x.example")
        db.add(m)
        await db.flush()
        assert await uptime.uptime(db, m.id) == (None, 0)
        assert await uptime.by_hour(db, m.id) == [None] * 24
        db.add(Check(monitor_id=m.id, checked_at=ago(minutes=60), ok=True))
        await db.flush()
        assert await uptime.uptime(db, m.id) == (None, 0)  # one look says nothing about a day
        db.add_all(Check(monitor_id=m.id, checked_at=ago(minutes=n), ok=True) for n in range(0, 60))
        # Yesterday evening's hour, and nobody looking in between.
        db.add_all(Check(monitor_id=m.id, checked_at=ago(hours=20, minutes=n), ok=True) for n in range(0, 61))
        await db.flush()
        assert await uptime.uptime(db, m.id) == (100, 120)
        # Down for 12 minutes, though every raw check that is left says up.
        db.add(Incident(user_id="founder", monitor_id=m.id, started_at=ago(minutes=30), resolved_at=ago(minutes=18), log=[]))
        await db.flush()
        assert await uptime.uptime(db, m.id) == (90, 120)
        hours = await uptime.by_hour(db, m.id)
        assert hours[-1] == 12 and [n for n, h in enumerate(hours) if h == 0] == [3] and hours.count(None) == 22
        db.add(Incident(user_id="founder", monitor_id=m.id, started_at=ago(seconds=1), resolved_at=now, log=[]))
        await db.flush()
        assert (await uptime.uptime(db, m.id))[0] < 90
        await db.rollback()


async def test_an_explanation_from_during_the_outage_hears_how_it_ended(client):
    client.get("/me", headers=AUTH)
    started = datetime.now(timezone.utc) - timedelta(minutes=9)
    async with SessionLocal() as db:
        user = await db.get(User, "founder")
        m = Monitor(user_id="founder", name="Shop", url="https://x.example")
        db.add(m)
        await db.flush()
        texts = []
        for summary in (None, "The database is full."):
            i = Incident(user_id="founder", monitor_id=m.id, started_at=started, cause="HTTP 500", summary=summary, log=[])
            db.add(i)
            await uptime.summarize_incident(db, user, i)
            i.resolved_at = started + timedelta(minutes=9)
            texts.append((await uptime.summarize_recovery(db, user, i)).summary)
        assert texts == ["Shop failed for about 9 minutes. First error: HTTP 500.", "The database is full. It came back up after about 9 minutes."]
    client.delete(f"/systems/monitors/{m.id}", headers=AUTH)


def test_brief_fallback(client):
    b = client.post("/brief/refresh", headers=AUTH).json()["brief"]
    assert b["headline"]
    assert any(i["kind"] == "email" for i in b["items"])
    assert client.get("/brief", headers=AUTH).json()["brief"]["id"] == b["id"]


def test_ask_needs_ai(client):
    assert client.post("/ask", headers=AUTH, json={"question": "hi"}).status_code == 503


def test_investor_update_flow(client):
    u = client.post("/updates/generate", headers=AUTH).json()
    assert u["status"] == "draft" and "MRR" in u["body"]
    u = client.patch(f"/updates/{u['id']}", headers=AUTH, json={"recipients": ["x@vc.com", "junk"]}).json()
    assert u["recipients"] == ["x@vc.com"]
    # The template's open questions never reach an investor.
    refused = client.post(f"/updates/{u['id']}/send", headers=AUTH)
    assert refused.status_code == 400 and "[One specific ask]" in refused.json()["detail"]
    client.patch(f"/updates/{u['id']}", headers=AUTH, json={"body": "MRR is up. We'd love an intro to Acme."})
    sent = client.post(f"/updates/{u['id']}/send", headers=AUTH).json()
    assert sent["status"] == "sent"


def test_a_board_changed_in_another_window_is_not_overwritten(client):
    before = client.get("/me", headers=AUTH).json()["workspace"]
    save = lambda **kw: client.put("/me/workspace", headers=AUTH, json={"panels": [{"id": "a", "type": "notes"}], "layout": [], **kw})  # noqa: E731
    try:
        assert save(rev="one").status_code == 200  # an older app doesn't say what it follows
        assert save(rev="two", known=["one"]).json()["workspace"]["rev"] == "two"
        late = save(rev="three", known=["one", None])
        assert late.status_code == 409 and "another window" in late.json()["detail"]
        now = client.get("/me", headers=AUTH).json()["workspace"]
        assert now["rev"] == "two" and "known" not in now
        assert save(rev="three", known=["one", "two"]).status_code == 200
    finally:
        client.put("/me/workspace", headers=AUTH, json=before or {"panels": [], "layout": []})


def test_workspace_roundtrip(client):
    me = client.get("/me", headers=AUTH).json()
    assert me["business_type"] == "saas"
    ws = {
        "panels": [
            {"id": "p1", "type": "brief", "config": {}},
            {"id": "p2", "type": "notes", "title": "Ideas", "config": {"text": "ship it"}},
        ],
        "layout": [
            {"i": "p1", "x": 0, "y": 0, "w": 8, "h": 6},
            {"i": "p2", "x": 8, "y": 0, "w": 4, "h": 6},
            {"i": "gone", "x": 0, "y": 6, "w": 4, "h": 4},
        ],
    }
    r = client.put("/me/workspace", json=ws, headers=AUTH)
    assert r.status_code == 200
    assert [i["i"] for i in r.json()["workspace"]["layout"]] == ["p1", "p2"]
    assert client.get("/me", headers=AUTH).json()["workspace"]["panels"][1]["config"]["text"] == "ship it"

    dup = {"panels": [{"id": "a", "type": "brief"}, {"id": "a", "type": "notes"}], "layout": []}
    assert client.put("/me/workspace", json=dup, headers=AUTH).status_code == 422
    bad = {"panels": [{"id": "a", "type": "Bad Type!"}], "layout": []}
    assert client.put("/me/workspace", json=bad, headers=AUTH).status_code == 422
    big = {"panels": [{"id": "a", "type": "notes", "config": {"text": "x" * 30000}}], "layout": []}
    assert client.put("/me/workspace", json=big, headers=AUTH).status_code == 422

    assert client.patch("/me", json={"business_type": "ai"}, headers=AUTH).json()["business_type"] == "ai"
    assert client.patch("/me", json={"business_type": "crypto-casino"}, headers=AUTH).status_code == 422


def test_workspace_with_several_boards(client):
    def board(id, *panels):
        return {
            "id": id,
            "name": id.title(),
            "panels": [{"id": p, "type": "notes", "config": {}} for p in panels],
            "layout": [{"i": p, "x": 0, "y": 0, "w": 4, "h": 4} for p in (*panels, "gone")],
        }

    def save(**change):
        return client.put("/me/workspace", headers=AUTH, json={**board("home", "a"), "rev": "r1", "active": "build", "boards": [board("build", "b")], **change})

    assert save().status_code == 200
    ws = client.get("/me", headers=AUTH).json()["workspace"]
    assert [p["id"] for p in ws["panels"]] == ["a"]  # an older app only looks here
    assert (ws["active"], ws["rev"], ws["boards"][0]["name"]) == ("build", "r1", "Build")
    assert [item["i"] for item in ws["boards"][0]["layout"]] == ["b"]

    assert save(boards=[board("build", "a")]).status_code == 422  # the same panel on two boards
    assert save(boards=[board("home", "b")]).status_code == 422
    assert save(boards=[board(f"b{i}") for i in range(12)]).status_code == 422
    assert save(boards=[board(f"b{i}") for i in range(11)]).status_code == 200

    def note(id, text):
        return {"id": id, "type": "notes", "config": {"text": text}}

    assert save(panels=[note("a", "\u05d0" * 15000)]).status_code == 200  # as long in Hebrew as in English
    full = [{**board(f"b{i}"), "panels": [note(f"p{i}-{j}", "x" * 19000) for j in range(40)]} for i in range(4)]
    assert save(boards=full).status_code == 422



def test_github_activity(client):
    r = client.get("/github/activity", headers=AUTH)
    assert r.status_code == 200
    assert r.json()["repos"][0]["merged_pull_requests"][0]["number"] == 142


def test_mercury_runway(client):
    m = client.get("/metrics", headers=AUTH).json()
    assert m["cash_source"] == "mercury"
    assert m["cash_on_hand"] == 1_450_000.0
    assert m["net_burn"] == 93_580.0
    providers = client.get("/connections", headers=AUTH).json()["providers"]
    assert {"mercury", "calendar"} <= set(providers)


def test_calendar_today_with_prep(client):
    client.post("/inbox/sync", headers=AUTH)
    data = client.get("/calendar/today?tz_offset=0", headers=AUTH).json()
    assert data["connected"] is True
    events = {e["id"]: e for e in data["events"]}
    assert [e["start"] for e in data["events"]] == sorted(e["start"] for e in data["events"])
    investor = events["demo-ev-1"]
    assert investor["kind"] == "investor"
    assert any("MRR $18.4k" in p for p in investor["points"])
    customer = events["demo-ev-2"]
    assert customer["kind"] == "customer"
    assert any("Brightpath" in p and "$799" in p for p in customer["points"])
    assert any("#142" in p for p in customer["points"])
    assert events["demo-ev-3"]["kind"] == "internal"
    assert client.post("/calendar/prep/demo-ev-1", headers=AUTH).status_code == 409  # no AI key in tests


def test_fix_prompt(client):
    client.post("/inbox/sync", headers=AUTH)
    out = client.post("/inbox/demo-1/fix-prompt", headers=AUTH).json()
    prompt = out["prompt"]
    assert "\n" not in prompt
    assert "Brightpath" in prompt and "#142" in prompt
    assert "<<<REPORT" in prompt and "REPORT>>>" in prompt
    assert "CSV" in prompt
    assert client.post("/inbox/nope/fix-prompt", headers=AUTH).status_code == 404


def test_reply_uses_the_fix(client, monkeypatch):
    client.post("/inbox/sync", headers=AUTH)
    fix = {"commits": ["Fetch owners once per page"], "files": ["src/export.js"], "diff": "+usersByIds"}
    out = client.post("/inbox/demo-2/draft", headers=AUTH, json={"fix": fix}).json()
    assert "fix ready" in out["draft"] and out["draft_sources"] == ["Your fix"]

    from app.agent.agent import AgentResult
    from app.services import inbox

    seen = {}

    async def fake_agent(user, messages, **kwargs):
        seen["prompt"] = messages[0]["content"]
        return AgentResult(text="Hi Priya", sources=["Stripe"])

    monkeypatch.setattr(inbox.llm, "available", lambda: True)
    monkeypatch.setattr(inbox, "run_agent", fake_agent)
    out = client.post("/inbox/demo-2/draft", headers=AUTH, json={"fix": fix}).json()
    assert out["draft_sources"] == ["Your fix", "Stripe"]
    assert "Fetch owners once per page" in seen["prompt"] and "+usersByIds" in seen["prompt"]
    client.post("/inbox/demo-2/draft", headers=AUTH)
    assert "CHANGE" not in seen["prompt"]


def test_investor_draft_has_real_numbers_without_ai(client):
    client.post("/inbox/sync", headers=AUTH)
    out = client.post("/inbox/demo-2/draft", headers=AUTH).json()
    assert "$18,420" in out["draft"] and "15.5 months" in out["draft"]
    assert out["draft_sources"] == ["Stripe", "Mercury", SAMPLE_DRAFT]


# ---- rough handling: bad input, and an AI that fails


@pytest.mark.parametrize("url", ["http://[bad", "https://exa mple.com", "http://localhost:99999", "https://a..b", "http://", "not a site", "javascript:alert(1)", ""])
def test_bad_site_address_is_refused_and_not_saved(client, url):
    before = len(client.get("/systems", headers=AUTH).json()["monitors"])
    r = client.post("/systems/monitors", headers=AUTH, json={"name": "x", "url": url})
    assert r.status_code == 400 and "website address" in r.json()["detail"]
    assert len(client.get("/systems", headers=AUTH).json()["monitors"]) == before


def test_removing_a_site_removes_its_outages(client):
    m = client.post("/systems/monitors", headers=AUTH, json={"name": "  ", "url": "http://127.0.0.1:9"}).json()
    assert m["name"] == "127.0.0.1" and m["status"] == "down"
    count = lambda: len(client.get("/systems", headers=AUTH).json()["incidents"])  # noqa: E731
    before = count()
    client.delete(f"/systems/monitors/{m['id']}", headers=AUTH)
    assert count() == before - 1


def test_blank_reply_is_refused(client):
    assert client.post("/inbox/demo-3/send", headers=AUTH, json={"body": " \n "}).status_code == 422


def _ai_error(kind):
    request = httpx.Request("POST", "https://ai.invalid")
    if kind == "timeout":
        return anthropic.APITimeoutError(request)
    if kind == "offline":
        return anthropic.APIConnectionError(request=request)
    status, cls = {"key": (401, anthropic.AuthenticationError), "limit": (429, anthropic.RateLimitError)}[kind]
    return cls("secret provider text", response=httpx.Response(status, request=request), body=None)


@pytest.fixture
def broken_ai(monkeypatch):
    def use(kind):
        async def fail(*_, **__):
            raise _ai_error(kind)

        monkeypatch.setattr(llm, "available", lambda: True)
        monkeypatch.setattr(llm, "parse", fail)
        monkeypatch.setattr(inbox_service, "run_agent", fail)

    return use


@pytest.mark.parametrize("kind,words", [("key", "ANTHROPIC_API_KEY"), ("limit", "usage limit"), ("timeout", "too long"), ("offline", "didn't answer")])
def test_ai_failure_is_explained(client, broken_ai, monkeypatch, kind, words):
    broken_ai(kind)
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    r = client.post("/inbox/demo-2/draft", headers={**AUTH, "Origin": "http://localhost:1420"})
    assert r.status_code == 502 and words in r.json()["detail"] and "secret" not in r.text
    # Without this header the app can't read the error and says the server is unreachable.
    assert r.headers["access-control-allow-origin"]


@pytest.mark.parametrize("kind", ["key", "offline", "slow"])
def test_demo_draft_never_waits_on_the_ai(client, broken_ai, monkeypatch, kind):
    client.post("/inbox/sync", headers=AUTH)
    broken_ai(kind if kind != "slow" else "offline")
    if kind == "slow":
        monkeypatch.setattr(llm, "DEMO_TIMEOUT_SECONDS", 0.05)

        async def hang(*_, **__):
            await asyncio.sleep(30)

        monkeypatch.setattr(inbox_service, "run_agent", hang)
    out = client.post("/inbox/demo-2/draft", headers=AUTH).json()
    assert "$18,420" in out["draft"] and out["draft_sources"] == ["Stripe", "Mercury", SAMPLE_DRAFT, inbox_service.NO_AI_SOURCE]


def test_sent_mail_cannot_come_back(client):
    client.post("/inbox/sync", headers=AUTH)
    client.post("/inbox/demo-4/send", headers=AUTH, json={"body": "Hi"})
    for status in ("archived", "new"):
        assert client.patch("/inbox/demo-4", headers=AUTH, json={"status": status}).json()["status"] == "sent"
    assert client.post("/inbox/demo-4/send", headers=AUTH, json={"body": "Hi"}).status_code == 409


def test_brief_falls_back_when_ai_fails(client, broken_ai):
    broken_ai("offline")
    r = client.post("/brief/refresh", headers=AUTH)
    assert r.status_code == 200 and r.json()["brief"]["items"]


async def test_triage_falls_back_and_picks_up_unsorted_mail(client, broken_ai):
    broken_ai("offline")
    async with SessionLocal() as db:
        email = await db.get(Email, "demo-5")
        email.lane = None
        await db.commit()
    assert client.post("/inbox/sync", headers=AUTH).status_code == 200
    lanes = {e["id"]: e["lane"] for e in client.get("/inbox", headers=AUTH).json()["emails"]}
    assert lanes["demo-5"] in {"urgent", "reply", "fyi"}


def test_plain_investor_update_has_no_empty_bullets(client):
    body = client.post("/updates/generate", headers=AUTH).json()["body"]
    # Pull request titles are only a start: the update can't go out before the founder reworded them.
    assert "Shipped\n[Reword these for investors]\n- Fixed signup email validation\n- Usage-based billing meter\n" in body
    assert unfilled(body) == list(PROMPTS.values())
    assert not [line for line in body.splitlines() if line.strip() == "-"]


def test_the_update_claims_nothing_a_customer_still_reports_and_keeps_cash_for_the_founder(client):
    u = client.post("/updates/generate", headers=AUTH).json()
    # Priya wrote that the export still fails, after #142 was merged.
    assert "CSV" not in u["body"] and "timeout" not in u["body"]
    assert u["metrics"]["held_back"] == [{"title": "Raised CSV export timeout from 2s to 5s", "who": "Priya Raman", "email_id": "demo-1"}]
    assert "- Churn: 2 customers in 30 days, $398 a month" in u["body"]
    assert not any(word in u["body"].lower() for word in ("cash", "runway", "burn"))
    assert u["metrics"]["runway_months"] == 15.5  # the app offers it


def test_the_token_from_the_docs_only_works_on_this_computer(client, monkeypatch):
    """A web page can point a name of its own at 127.0.0.1, and then knows everything but the token."""
    settings = get_settings()
    monkeypatch.setattr(settings, "dev_token", "dev")

    def ask(host, token="dev", client="127.0.0.1", server="127.0.0.1", **headers):
        async def get():
            over = httpx.ASGITransport(app=app, client=(client, 1))
            async with httpx.AsyncClient(transport=over, base_url=f"http://{server}:8000") as http:
                return await http.get("/me", headers={"Authorization": f"Bearer {token}", "Host": host, **headers})

        return asyncio.run(get())

    assert ask("localhost:8000").status_code == ask("127.0.0.1:8000").status_code == ask("[::1]:8000").status_code == 200
    refused = ask("evil.example:8000")
    assert refused.status_code == 401 and "DEV_TOKEN" in refused.json()["detail"]
    assert "DEV_TOKEN" not in ask("evil.example:8000", "guess").text
    # The name is written by whoever asks. Where they ask from isn't.
    assert ask("localhost", client="192.168.1.30").status_code == 401
    assert ask("localhost", client="172.18.0.1", server="172.18.0.2").status_code == 401  # through Docker
    assert ask("localhost", **{"X-Forwarded-For": "203.0.113.9"}).status_code == 401
    assert ask("localhost", "a-real-one", client="192.168.1.30").status_code == 401
    monkeypatch.setattr(settings, "dev_token", "a-real-one")
    assert ask("fundaos.example", "a-real-one", client="192.168.1.30").status_code == 200


def test_a_token_in_other_letters_is_only_a_wrong_token(client):
    assert client.get("/me", headers={"Authorization": "Bearer d\u00e9j\u00e0".encode("latin-1")}).status_code == 401


def test_firebase_is_set_up_from_the_env_file(monkeypatch):
    from app import firebase

    made = {}
    stand_in = type("Admin", (), {"_apps": {}, "initialize_app": staticmethod(lambda cred, options: made.update(cred=cred, **options))})
    monkeypatch.setattr(firebase, "firebase_admin", stand_in)
    monkeypatch.setattr(firebase, "credentials", type("Credentials", (), {"Certificate": staticmethod(lambda c: c), "ApplicationDefault": staticmethod(lambda: "none")}))
    monkeypatch.setattr(get_settings(), "firebase_project_id", "lumen")  # where a .env file ends up
    monkeypatch.setattr(get_settings(), "firebase_service_account_json", '{"type": "service_account"}')
    firebase.init_firebase()
    assert made == {"cred": {"type": "service_account"}, "projectId": "lumen"}


def test_typed_numbers_carry_the_day_they_were_typed(client, monkeypatch):
    before = client.get("/me", headers=AUTH).json()
    first = client.patch("/me", headers=AUTH, json={"cash_on_hand": 500_000, "monthly_expenses": 50_000}).json()

    async def dated(**ago):
        async with SessionLocal() as db:
            user = await db.get(User, first["id"])
            if ago:
                user.numbers_as_of = datetime.now(timezone.utc) - timedelta(**ago)
                await db.commit()
            return user.numbers_as_of

    try:
        assert datetime.now(timezone.utc) - asyncio.run(dated()) < timedelta(minutes=1)
        old = asyncio.run(dated(days=90))
        client.patch("/me", headers=AUTH, json={"company_name": "Lumen", "cash_on_hand": 500_000, "monthly_expenses": 50_000})
        assert asyncio.run(dated()) == old  # the same numbers, saved again with the rest of the form
        m = {"cash_source": "manual", "cash_as_of": old.isoformat(), "error": None}
        assert metrics._runway_notes(m, []) == ["Your cash and costs are over a month old."] and not metrics.runway_is_solid(m)
        assert metrics.runway_is_solid({**m, "cash_as_of": None}) and metrics.runway_is_solid({**m, "cash_source": "mercury"})
        client.patch("/me", headers=AUTH, json={"cash_on_hand": 450_000})
        assert asyncio.run(dated()) > old
    finally:
        client.patch("/me", headers=AUTH, json={k: before[k] for k in ("company_name", "cash_on_hand", "monthly_expenses")})


def test_a_site_is_named_after_its_address_and_watched_once(client, monkeypatch):
    async def up(url):
        return True, 200, 10, None

    monkeypatch.setattr(uptime, "probe", up)
    add = lambda **body: client.post("/systems/monitors", headers=AUTH, json=body).json()  # noqa: E731
    one = add(url="https://www.shop.example/")
    try:
        assert one["name"] == "shop.example" and "known" not in one
        again = add(name="Mine", url="https://WWW.shop.example")
        assert again["known"] and again["id"] == one["id"]
    finally:
        client.delete(f"/systems/monitors/{one['id']}", headers=AUTH)
