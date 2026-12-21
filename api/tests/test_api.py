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


def test_metrics_and_runway(client):
    m = client.get("/metrics", headers=AUTH).json()
    assert m["mrr"] == 18420.0
    # 1.45M cash / (112k expenses - 18.42k MRR)
    assert m["runway_months"] == round(1_450_000 / (112_000 - 18_420), 1)


def test_systems(client):
    data = client.get("/systems", headers=AUTH).json()
    assert len(data["monitors"]) == 2
    assert data["incidents"] and data["incidents"][0]["summary"]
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
