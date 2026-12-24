"""Signing in with Google to open an account, and starting the sample company over."""

import json
from pathlib import Path

from app.config import get_settings
from app.integrations import account, signin
from app.routes.account import COOKIE
from tests.conftest import AUTH
from tests.test_signin import company, go  # noqa: F401  (the stand-in for Google)

import httpx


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
    assert refused.status_code == 409 and "without an account" in refused.json()["detail"]
    monkeypatch.setattr(get_settings(), "public_url", "https://api.example.com")
    assert client.post("/account/google", headers=AUTH).status_code == 404
    assert signin.SERVICES["google"].registered and not account.ready()


def test_the_sample_company_can_be_set_up_again_and_again(client):
    for name in ("Acme", "Second try", "Third try"):
        assert client.post("/demo/restart", headers=AUTH, json={"setup": True}).status_code == 200
        me = client.get("/me", headers=AUTH).json()
        assert (me["onboarded"], me["company_name"], me["role"], me["workspace"], me["business_type"]) == (False, None, None, None, None)
        client.patch("/me", headers=AUTH, json={"company_name": name, "role": "gtm", "onboarded": True})
        client.post("/inbox/sync", headers=AUTH)
        assert len(client.get("/inbox", headers=AUTH).json()["emails"]) == 6
        assert len(client.get("/systems", headers=AUTH).json()["monitors"]) == 2  # and not two more each time
    client.post("/demo/restart", headers=AUTH, json={})
    me = client.get("/me", headers=AUTH).json()
    assert me["onboarded"] and me["company_name"] == "Lumen Labs" and me["role"] is None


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
