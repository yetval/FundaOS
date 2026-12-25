"""Signing in with Google to open an account, and starting the sample company over."""

import json
from pathlib import Path

from app.config import get_settings
from app.integrations import account, demo, signin
from app.routes.account import COOKIE
from tests.conftest import AUTH
from tests.test_signin import company, go  # noqa: F401  (the stand-in for Google)

import httpx
import pytest


def press(client):
    link = client.post("/account/google", headers=AUTH).json()["url"]
    first = go(client, link)
    assert first.status_code == 303 and go(client, link).status_code == 410  # once
    return httpx.get(first.headers["location"]).headers["location"], {COOKIE: first.cookies[COOKIE]}


def test_google_says_who_it_is_and_nothing_else(client, company):  # noqa: F811
    back, cookies = press(client)
    asked = company.asked[-1]
    assert asked["scope"] == "openid email profile" and asked["code_challenge_method"] == "S256"
    assert client.get("/account/google", headers=AUTH).json() == {"account": None, "failed": None}
    assert go(client, back).status_code == 400  # another browser
    assert go(client, back.replace("state=", "state=x"), cookies).status_code == 400
    page = go(client, back, cookies)
    assert page.status_code == 200 and "founder@lumen.dev" in page.text
    who = client.get("/account/google", headers=AUTH).json()["account"]
    assert who["email"] == "founder@lumen.dev" and len(who["id"]) == 24 and who["id"].isalnum()
    assert go(client, back, cookies).status_code == 400  # once
    # The same person gets the same account, and someone else another one.
    go(client, *press(client))
    assert client.get("/account/google", headers=AUTH).json()["account"]["id"] == who["id"]
    company.subject = "user-2"
    go(client, *press(client))
    assert client.get("/account/google", headers=AUTH).json()["account"]["id"] != who["id"]
    # It isn't a way into their mail.
    apps = {a["id"]: a["state"] for a in client.get("/apps", headers=AUTH).json()["apps"]}
    assert apps["gmail"] == "off"


def test_a_cancelled_sign_in_is_said_in_the_app(client, company):  # noqa: F811
    back, cookies = press(client)
    state = httpx.URL(back).params["state"]
    page = go(client, f"http://127.0.0.1:8000/account/google/done?error=access_denied&state={state}", cookies)
    assert page.status_code == 400 and "cancelled" in client.get("/account/google", headers=AUTH).json()["failed"]


def test_without_a_registration_it_says_so(client, company, monkeypatch):  # noqa: F811
    monkeypatch.setattr(get_settings(), "google_client_id", None)
    refused = client.post("/account/google", headers=AUTH)
    assert refused.status_code == 409 and "isn't set up" in refused.json()["detail"]
    monkeypatch.setattr(get_settings(), "public_url", "https://api.example.com")
    assert client.post("/account/google", headers=AUTH).status_code == 404
    assert signin.SERVICES["google"].registered and not account.ready()


@pytest.fixture
def rehearsal(client):
    """Sets up a new company in the demo, with the sample company back afterwards."""

    def begin(name, cash=600_000, expenses=50_000, business="saas"):
        assert client.post("/demo/restart", headers=AUTH, json={"setup": True}).status_code == 200
        me = client.get("/me", headers=AUTH).json()
        kept = {k: me[k] for k in ("onboarded", "company_name", "role", "workspace", "business_type", "cash_on_hand", "monthly_expenses", "selected_apps", "investor_emails")}
        assert not any(kept.values()), kept
        client.patch("/me", headers=AUTH, json={"company_name": name, "cash_on_hand": cash, "monthly_expenses": expenses, "business_type": business, "role": "ceo"})

    yield begin
    client.post("/demo/restart", headers=AUTH, json={})


def linked(client):
    return {a["id"] for a in client.get("/apps", headers=AUTH).json()["apps"] if a["state"] == "linked"}


def link(client, *apps):
    for a in apps:
        assert client.post(f"/apps/{a}/signin", headers=AUTH).json() == {"ok": True, "demo": True}


def todays(client):
    return client.post("/brief/today?tz_offset=0", headers=AUTH).json()["brief"]


def test_a_new_company_can_be_set_up_again_and_again(client, rehearsal):
    for name, cash, spent in (("Acme", 500_000, 50_000), ("Second try", 90_000, 5_000), ("Third try", 9_000_000, 400_000)):
        rehearsal(name, cash, spent)
        assert linked(client) == set()
        m = client.get("/metrics", headers=AUTH).json()
        assert (m["connected"], m["cash_source"], m["runway_months"]) == (False, "manual", round(cash / spent, 1))
        for path in ("/inbox/sync", "/raise/scan"):
            r = client.post(path, headers=AUTH)
            assert r.status_code in (404, 409), path
        assert client.get("/inbox", headers=AUTH).json()["emails"] == []
        assert client.get("/systems", headers=AUTH).json()["monitors"] == []
        link(client, "gmail", "calendar", "stripe", "mercury", "github", "slack")
        assert linked(client) == {"gmail", "calendar", "stripe", "mercury", "github", "slack"}
        client.post("/inbox/sync", headers=AUTH)
        emails = client.get("/inbox", headers=AUTH).json()["emails"]
        assert len(emails) == 6
        words = " ".join(client.get(f"/inbox/{e['id']}", headers=AUTH).json()["body"] for e in emails)
        assert name in words and "Lumen" not in words
        m = client.get("/metrics", headers=AUTH).json()
        assert (m["cash_source"], m["cash_on_hand"], m["monthly_expenses"]) == ("mercury", cash, spent) and 0 < m["mrr"] < spent
        assert m["runway_months"] >= round(cash / spent, 1)
    client.post("/demo/restart", headers=AUTH, json={})
    me = client.get("/me", headers=AUTH).json()
    assert me["onboarded"] and me["company_name"] == "Lumen Labs" and me["role"] is None
    assert linked(client) == {"gmail", "calendar", "stripe", "mercury", "github"}
    m = client.get("/metrics", headers=AUTH).json()
    assert (m["mrr"], m["cash_on_hand"], m["runway_months"]) == (18420.0, 1_450_000.0, 15.5)
    assert len(client.get("/systems", headers=AUTH).json()["monitors"]) == 2
    assert todays(client)["headline"] == "2 things need you today."


def test_linking_an_app_is_what_brings_its_data_in(client, rehearsal):
    rehearsal("Acme")
    asks = lambda: {i["ref_id"] for i in todays(client)["items"] if i["kind"] == "connect"}  # noqa: E731
    assert "gmail" in asks() and "email" not in todays(client)["headline"]
    assert client.get("/calendar/today", headers=AUTH).json()["connected"] is False
    link(client, "stripe", "github")
    b = todays(client)
    assert "email" not in b["headline"] and "revenue" in b["headline"] and "gmail" in b["missing"]
    link(client, "gmail")
    b = todays(client)
    assert b["headline"] == "2 things need you today." and [i["ref_id"] for i in b["items"][:2]] == ["demo-1", "demo-2"]
    assert client.get("/me", headers=AUTH).json()["selected_apps"] is None
    # And out again. The copy goes when the founder says so, as with a real account.
    assert client.delete("/apps/gmail", headers=AUTH).status_code == 200
    assert client.delete("/me/mail", headers=AUTH).json() == {"deleted": 6}
    assert client.post("/inbox/sync", headers=AUTH).status_code == 409
    assert "gmail" in asks()


async def test_what_was_linked_survives_a_restart_of_the_server(client, rehearsal, monkeypatch):
    rehearsal("Acme", 100_000, 10_000)
    link(client, "mercury")
    before = demo._open
    monkeypatch.setattr(demo, "_open", demo.Open())
    monkeypatch.setattr(demo, "_loaded", False)
    await demo.load()
    assert demo._open == before and demo.is_linked("mercury") and not demo.is_linked("gmail")


def test_a_demo_shared_by_accounts_links_nothing(client, rehearsal, monkeypatch):
    """What is linked is kept for the whole server, so one account must not empty the others."""
    rehearsal("Acme")
    monkeypatch.setattr(demo, "can_link", lambda: False)
    assert client.post("/apps/gmail/signin", headers=AUTH).status_code == 409


def test_sample_drafts_use_the_facts_and_say_what_they_are(client, rehearsal):
    client.post("/demo/restart", headers=AUTH, json={})
    client.post("/inbox/sync", headers=AUTH)
    draft = lambda i, **body: client.post(f"/inbox/demo-{i}/draft", headers=AUTH, json=body).json()  # noqa: E731
    priya = draft(1)
    assert "from 2 to 5 seconds" in priya["draft"] and "board meeting on Friday" in priya["draft"]
    assert priya["draft_sources"] == ["GitHub PR #142", demo.SAMPLE_DRAFT]
    fixed = draft(1, fix={"commits": [], "files": ["src/export.js"], "diff": ""})
    assert "have a fix ready" in fixed["draft"] and fixed["draft_sources"] == ["Your fix", "GitHub PR #142", demo.SAMPLE_FIX]
    dana = draft(2)
    assert all(fact in dana["draft"] for fact in ("Lumen Labs", "$18,420", "up 4.1%", "15.5 months", "94 paying"))
    assert draft(4)["draft_sources"] == ["GitHub issue #146", demo.SAMPLE_DRAFT]
    assert draft(6)["draft_sources"] == [] and "Thanks for reaching out" in draft(6)["draft"]


def test_a_sample_draft_never_claims_what_is_not_linked(client, rehearsal):
    rehearsal("Acme", 600_000, 50_000)
    link(client, "gmail")
    client.post("/inbox/sync", headers=AUTH)
    draft = lambda i: client.post(f"/inbox/demo-{i}/draft", headers=AUTH).json()  # noqa: E731
    assert "seconds" not in draft(1)["draft"] and draft(1)["draft_sources"] == [demo.SAMPLE_DRAFT]
    dana = draft(2)
    assert "Acme" in dana["draft"] and "12.0 months" in dana["draft"] and "MRR" not in dana["draft"] and dana["draft_sources"] == [demo.SAMPLE_DRAFT]
    assert draft(4)["draft_sources"] == []  # what they support is on GitHub
    client.patch("/me", headers=AUTH, json={"investor_emails": []})
    assert "months" not in draft(2)["draft"]  # the numbers are for investors only


def test_a_real_company_is_never_started_over(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    assert client.post("/demo/restart", headers=AUTH, json={"setup": True}).status_code == 404
    assert client.get("/me", headers=AUTH).json()["onboarded"]


def test_an_account_has_its_own_keys_and_name(tmp_path):
    from tests.test_local import quit_app, start

    (tmp_path / "keys.env").write_text("STRIPE_API_KEY=rk_of_someone_else\nGOOGLE_CLIENT_ID=shared-id\nGOOGLE_CLIENT_SECRET=shared-secret\n")
    mine = tmp_path / "accounts" / "a1"
    mine.mkdir(parents=True)
    Path(mine / "account.json").write_text(json.dumps({"id": "a1", "email": "Ada@Lumen.dev", "name": "Ada"}))
    process, http = start(mine, "company")
    me = http.get("/me").json()
    assert (me["name"], me["email"], me["onboarded"]) == ("Ada", "ada@lumen.dev", False)
    linked = {a["id"]: a for a in http.get("/apps").json()["apps"]}
    assert linked["stripe"]["state"] == "off" and linked["gmail"]["signin"]  # not their key, but the shared registration
    quit_app(process)
