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
    assert client.post("/systems/monitors", headers=AUTH, json={"name": "x", "url": "ftp://nope"}).status_code == 400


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
    sent = client.post(f"/updates/{u['id']}/send", headers=AUTH).json()
    assert sent["status"] == "sent"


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
    out = client.post("/inbox/demo-1/draft", headers=AUTH, json={"fix": fix}).json()
    assert "fix ready" in out["draft"] and out["draft_sources"] == ["Your fix"]

    from app.agent.agent import AgentResult
    from app.services import inbox

    seen = {}

    async def fake_agent(user, messages, **kwargs):
        seen["prompt"] = messages[0]["content"]
        return AgentResult(text="Hi Priya", sources=["Stripe"])

    monkeypatch.setattr(inbox.llm, "available", lambda: True)
    monkeypatch.setattr(inbox, "run_agent", fake_agent)
    out = client.post("/inbox/demo-1/draft", headers=AUTH, json={"fix": fix}).json()
    assert out["draft_sources"] == ["Your fix", "Stripe"]
    assert "Fetch owners once per page" in seen["prompt"] and "+usersByIds" in seen["prompt"]
    client.post("/inbox/demo-1/draft", headers=AUTH)
    assert "CHANGE" not in seen["prompt"]


def test_investor_draft_has_real_numbers_without_ai(client):
    client.post("/inbox/sync", headers=AUTH)
    out = client.post("/inbox/demo-2/draft", headers=AUTH).json()
    assert "$18,420" in out["draft"] and "15.5 months" in out["draft"]
    assert out["draft_sources"] == ["Stripe", "Mercury"]
