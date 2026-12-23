"""Signing in to ChatGPT, OpenRouter, Google and Claude, against a small stand-in for them on this computer."""

import base64
import hashlib
import json
import secrets as random
import socket
import threading
import time
from dataclasses import replace
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx
import jwt
import pytest
import uvicorn
from cryptography.hazmat.primitives.asymmetric import rsa
from pydantic import BaseModel
from starlette.requests import Request
from starlette.responses import JSONResponse, RedirectResponse, Response, StreamingResponse

from app.agent import llm, setup
from app.agent.setup import PROVIDERS
from app.config import get_settings
from app.db import SessionLocal
from app.integrations import app_oauth, client as provider_client, mcp_read, signin
from app.models import Credential, User
from app.services import secrets
from tests.conftest import AUTH

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
BASE = "http://127.0.0.1:8000"


class Company:
    """ChatGPT, OpenRouter and Google in one: they only differ in what the browser and the token request carry."""

    def __init__(self):
        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        self.base = f"http://127.0.0.1:{sock.getsockname()[1]}"
        self.codes, self.asked, self.revoked, self.used = {}, [], [], []
        self.access: set[str] = set()
        self.refresh = ""
        self.lasts = 3600
        self.scope = None  # what the founder allowed, when not everything
        self.subject, self.issue, self.down, self.reply, self.nonce = "user-1", "oaiapp_1", False, None, None
        self.server = uvicorn.Server(uvicorn.Config(self, log_level="error", lifespan="off"))
        threading.Thread(target=self.server.run, kwargs={"sockets": [sock]}, daemon=True).start()
        while not self.server.started:
            time.sleep(0.01)

    async def __call__(self, scope, receive, send):
        await (await self.answer(Request(scope, receive)))(scope, receive, send)

    async def answer(self, request) -> Response:
        path, q = request.url.path, dict(request.query_params)
        if path == "/authorize":
            self.asked.append(q)
            back = q.get("redirect_uri") or q["callback_url"]
            code = random.token_hex(6)
            self.codes[code] = {"challenge": q["code_challenge"], "redirect": back, "nonce": q.get("nonce")}
            extra = {"state": q["state"]} if "redirect_uri" in q else {}
            if q.get("client_id") == "dynamic_agent_client":
                extra["client_id"] = self.issue
            return RedirectResponse(f"{back}?{urlencode({'code': code, **extra})}")
        if path == "/.well-known/openid-configuration":
            return JSONResponse({"jwks_uri": f"{self.base}/jwks", "revocation_endpoint": f"{self.base}/revoke"})
        if path == "/jwks":
            public = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(KEY.public_key()))
            return JSONResponse({"keys": [{**public, "kid": "k1", "use": "sig", "alg": "RS256"}]})
        if path == "/revoke":
            self.revoked.append((await request.body()).decode())
            return Response()
        if path in ("/token", "/keys"):
            return await self.token(request, path)
        if not self.down and request.headers.get("authorization", "").removeprefix("Bearer ") not in self.access:
            return JSONResponse({"detail": "no"}, 401)
        if path == "/v1/models":
            return JSONResponse({"models": [{"slug": "gpt-plan", "display_name": "GPT Plan", "visibility": "list"}, {"slug": "hidden", "visibility": "none"}]})
        if path == "/v1/responses":
            body = await request.json()
            self.used.append(body)
            return self.reply(body)
        if path == "/gmail/v1/users/me/profile":
            return JSONResponse({"emailAddress": "founder@lumen.dev"})
        return JSONResponse({}, 404)

    async def token(self, request, path):
        if self.down:
            return JSONResponse({}, 503)
        raw = (await request.body()).decode()
        form = json.loads(raw) if path == "/keys" else {k: v[0] for k, v in parse_qs(raw).items()}
        if form.get("grant_type") == "refresh_token":
            if form["refresh_token"] != self.refresh:
                return JSONResponse({"error": {"code": "refresh_token_reused"}}, 400)
        else:
            want = self.codes.pop(form["code"], None)
            proof = base64.urlsafe_b64encode(hashlib.sha256(form["code_verifier"].encode()).digest()).decode().rstrip("=")
            if not want or want["challenge"] != proof or (path == "/token" and want["redirect"] != form["redirect_uri"]):
                return JSONResponse({"error": "invalid_grant"}, 400)
            self.nonce = want["nonce"]
        if path == "/keys":
            return JSONResponse({"key": "sk-or-from-signin"})
        access, self.refresh = random.token_hex(8), random.token_hex(8)
        self.access.add(access)
        who = {"iss": self.base, "aud": form["client_id"], "sub": self.subject, "email": "founder@lumen.dev", "exp": time.time() + 600, "nonce": self.nonce}
        scope = self.scope or self.asked[-1].get("scope", "")
        return JSONResponse({"access_token": access, "refresh_token": self.refresh, "expires_in": self.lasts, "scope": scope, "id_token": jwt.encode(who, KEY, "RS256", headers={"kid": "k1"})})


def events(*said):
    return StreamingResponse(iter([f"event: x\ndata: {json.dumps(e)}\n\n" for e in said]), media_type="text/event-stream")


def says(text):
    item = {"type": "message", "content": [{"type": "output_text", "text": text}]}
    done = {"status": "completed", "output": [], "usage": {"input_tokens": 3, "output_tokens": 2}}
    return lambda _: events({"type": "response.output_text.delta", "delta": text}, {"type": "response.output_item.done", "item": item}, {"type": "response.completed", "response": done})


@pytest.fixture
def company(client, monkeypatch):
    c = Company()
    for name, s in signin.SERVICES.items():
        monkeypatch.setitem(signin.SERVICES, name, replace(s, authorize=f"{c.base}/authorize", token=f"{c.base}/{'keys' if name == 'openrouter' else 'token'}", revoke=s.revoke and f"{c.base}/revoke", issuer=s.issuer and c.base))
    monkeypatch.setitem(PROVIDERS, "openai", replace(PROVIDERS["openai"], base=f"{c.base}/v1"))
    monkeypatch.setitem(provider_client.DIRECT_BASES, "gmail", c.base)
    settings = get_settings()
    for name, value in {"demo_mode": False, "public_url": BASE, "google_client_id": "g-id", "google_client_secret": "g-secret"}.items():
        monkeypatch.setattr(settings, name, value)
    client.get("/me", headers=AUTH)
    yield c
    c.server.should_exit = True
    signin._wait.clear()
    for path in ("/ai/signin/openai", "/ai/keys/openrouter", "/apps/gmail"):
        client.delete(path, headers=AUTH)
    _forget_all()


def _forget_all():
    import asyncio

    async def wipe():
        from sqlalchemy import delete

        async with SessionLocal() as db:
            await db.execute(delete(Credential).where(Credential.name.startswith("oauth:")))
            await db.commit()

    asyncio.run(wipe())


def go(client, url, cookies=None):
    at = urlsplit(url)
    client.cookies.clear()
    return client.get(f"{at.path}?{at.query}", cookies=cookies, follow_redirects=False)


def browser(client, path, **body):
    """Press the button and let the company send the browser back. Returns the way back, and the browser's cookie."""
    link = client.post(path, headers=AUTH, json=body).json()["url"]
    assert link.startswith(BASE)
    first = go(client, link)
    return httpx.get(first.headers["location"]).headers["location"], {app_oauth.COOKIE: first.cookies[app_oauth.COOKIE]}


def sign_in(client, path, **body):
    return go(client, *browser(client, path, **body))


def ai(client, provider):
    return next(p for p in client.get("/ai", headers=AUTH).json()["providers"] if p["id"] == provider)


class Pet(BaseModel):
    name: str


async def _user_setup():
    async with SessionLocal() as db:
        return await setup.use(db, await db.get(User, "founder"))


def _age(seconds):
    """Pretend the token was issued so long ago that it ends in `seconds`."""
    import asyncio

    async def work():
        record = await signin._load("founder", "openai")
        await signin._save("founder", "openai", {**record, "until": time.time() + seconds})

    asyncio.run(work())


async def test_a_chatgpt_plan_does_the_work_without_a_key(client, company):
    page = sign_in(client, "/ai/signin/openai")
    assert page.status_code == 200 and "ChatGPT is linked" in page.text
    asked = company.asked[0]
    assert asked["client_id"] == "dynamic_agent_client" and asked["agent_name_hint"] == "FundaOS" and asked["ext_agent_host_id"].startswith("urn:uuid:")
    assert asked["redirect_uri"] == f"{BASE}/oauth/done/openai" and signin.CHATGPT_PLAN in asked["scope"] and asked["resource"] == "https://api.openai.com/v1"

    shown = ai(client, "openai")
    assert shown["key"] == "signin" and shown["signin"]["on"] and shown["signin"]["account"] == "founder@lumen.dev"
    everything = client.get("/ai", headers=AUTH).text
    assert not any(t in everything for t in company.access) and company.refresh not in everything
    assert client.get("/ai/models/openai", headers=AUTH).json()["models"] == [{"id": "gpt-plan", "name": "GPT Plan"}]

    # The default for a key isn't in this plan, so the plan's own first model does the work.
    assert (await _user_setup()).choice("agent").model == "gpt-plan"
    company.reply = says('{"name": "Rex"}')
    assert (await llm.parse("s", "p", Pet)).name == "Rex"
    assert company.used[0]["stream"] is True and company.used[0]["store"] is False


async def test_the_plan_says_what_is_wrong(client, company):
    sign_in(client, "/ai/signin/openai")
    await _user_setup()
    limit = {"error": {"code": "subscription_sharing_usage_limit_exceeded"}}
    for reply, words in [
        (lambda _: JSONResponse(limit, 429), "chatgpt.com/settings/usage"),
        (lambda _: events({"type": "response.failed", "response": limit}), "chatgpt.com/settings/usage"),
        (lambda _: JSONResponse({"error": {"code": "subscription_sharing_user_not_eligible"}}, 403), "doesn't let this account"),
        (lambda _: events({"type": "response.output_text.delta", "delta": "{"}), "didn't answer"),
    ]:
        company.reply = reply
        with pytest.raises(llm.AIError) as failed:
            await llm.parse("s", "p", Pet)
        assert words in llm.explain(failed.value)
    # A setting the plan doesn't take is left out, and the request sent again.
    refuse = {"error": {"code": "subscription_sharing_unsupported_capability", "param": "max_output_tokens"}}
    company.reply = lambda body: JSONResponse(refuse, 400) if "max_output_tokens" in body else says('{"name": "Tom"}')(body)
    assert (await llm.parse("s", "p", Pet)).name == "Tom"


def test_a_sign_in_renews_itself_once_and_survives_an_outage(client, company):
    import asyncio

    sign_in(client, "/ai/signin/openai")
    first = company.refresh
    _age(60)

    async def together():
        return await asyncio.gather(*(signin.token("founder", "openai") for _ in range(5)))

    renewed = asyncio.run(together())
    assert len(set(renewed)) == 1 and renewed[0] in company.access and company.refresh != first and len(company.access) == 2
    _age(60)
    company.down = True
    assert asyncio.run(signin.token("founder", "openai")) == renewed[0]  # may still work, and isn't thrown away
    company.down = False
    signin._wait.clear()
    company.refresh = "used by someone else"
    assert asyncio.run(signin.token("founder", "openai")) is None
    ended = ai(client, "openai")
    assert ended["signin"]["ended"] and ended["key"] is None

    # The next sign-in on this computer uses the ID ChatGPT gave it, and has to be the same person.
    company.subject = "user-2"
    refused = sign_in(client, "/ai/signin/openai")
    assert company.asked[-1]["client_id"] == "oaiapp_1" and "agent_name_hint" not in company.asked[-1]
    assert refused.status_code == 400 and "another ChatGPT account" in refused.text
    company.issue = "oaiapp_2"
    assert sign_in(client, "/ai/signin/openai", another=True).status_code == 200
    assert company.asked[-1]["client_id"] == "dynamic_agent_client" and ai(client, "openai")["signin"]["on"]


def test_signing_out_ends_it_at_openai_too(client, company):
    sign_in(client, "/ai/signin/openai")
    held = company.refresh
    gone = client.delete("/ai/signin/openai", headers=AUTH).json()
    assert gone["told"] and held in company.revoked[0] and "client_id=oaiapp_1" in company.revoked[0]
    assert ai(client, "openai")["key"] is None


def test_without_the_plan_permission_nothing_is_used(client, company):
    company.scope = "openid profile email"
    page = sign_in(client, "/ai/signin/openai")
    assert page.status_code == 400 and "may not use your ChatGPT plan" in page.text
    shown = ai(client, "openai")
    assert shown["key"] is None and shown["signin"]["declined"]
    company.scope = None
    assert sign_in(client, "/ai/signin/openai").status_code == 200 and company.asked[-1]["prompt"] == "consent"


def test_a_code_only_works_in_the_browser_that_asked(client, company):
    back, cookies = browser(client, "/ai/signin/openai")
    assert go(client, back).status_code == 400
    assert go(client, back, {app_oauth.COOKIE: "guess"}).status_code == 400
    assert go(client, back.replace("state=", "state=x"), cookies).status_code == 400
    assert go(client, back.replace("/done/openai", "/done/google"), cookies).status_code == 400
    assert ai(client, "openai")["key"] is None
    assert go(client, back, cookies).status_code == 200
    assert go(client, back, cookies).status_code == 400  # once
    back, cookies = browser(client, "/ai/signin/openai")
    state = parse_qs(urlsplit(back).query)["state"][0]
    declined = go(client, f"{BASE}/oauth/done/openai?error=access_denied&state={state}", cookies)
    assert declined.status_code == 400 and "declined" in declined.text


@pytest.mark.parametrize("change", [{"aud": "someone-else"}, {"iss": "https://evil.example"}, {"nonce": "old"}, {"exp": 1}])
def test_an_id_token_for_someone_else_is_refused(client, company, monkeypatch, change):
    real = jwt.encode
    monkeypatch.setattr(jwt, "encode", lambda claims, *a, **k: real({**claims, **change}, *a, **k))
    page = sign_in(client, "/ai/signin/openai")
    assert page.status_code == 400 and "who signed in" in page.text and ai(client, "openai")["key"] is None


def test_openrouter_gives_a_key_that_is_never_shown(client, company):
    assert sign_in(client, "/ai/signin/openrouter").status_code == 200
    assert company.asked[-1]["callback_url"] == f"{BASE}/oauth/done/openrouter"
    shown = client.get("/ai", headers=AUTH)
    assert ai(client, "openrouter")["key"] == "app" and "sk-or-from" not in shown.text


async def test_one_google_sign_in_is_gmail_and_the_calendar(client, company):
    apps = lambda: {a["id"]: a for a in client.get("/apps", headers=AUTH).json()["apps"]}  # noqa: E731
    before = apps()
    assert before["gmail"]["signin"] and before["stripe"]["signin"] and not before["github"]["signin"] and not before["slack"]["signin"]
    assert sign_in(client, "/apps/gmail/signin").status_code == 200
    assert company.asked[-1]["client_id"] == "g-id" and company.asked[-1]["access_type"] == "offline"
    now = apps()
    assert (now["gmail"]["state"], now["gmail"]["via"], now["calendar"]["state"]) == ("linked", "signin", "linked")

    from app.integrations import gmail

    assert await gmail.my_address("founder") == "founder@lumen.dev"
    client.delete("/apps/calendar", headers=AUTH)
    assert apps()["gmail"]["state"] == "off" and company.revoked
    # Someone who unticks the mail boxes gets the calendar only.
    company.scope = "openid https://www.googleapis.com/auth/calendar.readonly"
    sign_in(client, "/apps/gmail/signin")
    assert apps()["gmail"]["state"] == "off" and apps()["calendar"]["state"] == "linked"


def test_what_needs_registering_isnt_offered_before_it_is(client, company, monkeypatch):
    monkeypatch.setattr(get_settings(), "google_client_secret", None)
    assert client.post("/apps/gmail/signin", headers=AUTH).status_code == 404
    monkeypatch.setattr(get_settings(), "slack_client_id", "s")
    monkeypatch.setattr(get_settings(), "slack_client_secret", "s")
    assert not signin.available("slack", BASE) and signin.available("slack", "https://api.example.com")
    # A ChatGPT plan is only for FundaOS on the founder's own computer.
    monkeypatch.setattr(get_settings(), "public_url", "https://api.example.com")
    assert ai(client, "openai")["signin"] is None and ai(client, "anthropic")["signin"] is None
    assert client.post("/ai/signin/openai", headers=AUTH, json={}).status_code == 404
    assert signin.browser_base("http://localhost:8000/") == BASE


def test_a_claude_sign_in_is_only_believed_when_it_works(client, company, monkeypatch):
    from app.routes import ai as routes

    assert "--profile fundaos" in ai(client, "anthropic")["signin"]["command"]

    async def broken(*_):
        raise llm.AnthropicError("secret detail")

    monkeypatch.setattr(routes, "_models", broken)
    refused = client.post("/ai/signin/anthropic", headers=AUTH, json={})
    assert refused.status_code == 400 and "secret" not in refused.text and ai(client, "anthropic")["key"] is None

    async def works(*_):
        return []

    monkeypatch.setattr(routes, "_models", works)
    assert client.post("/ai/signin/anthropic", headers=AUTH, json={}).status_code == 200
    assert ai(client, "anthropic")["key"] == "signin"
    client.delete("/ai/signin/anthropic", headers=AUTH)
    assert ai(client, "anthropic")["key"] is None
    assert client.put("/ai/keys/anthropic", headers=AUTH, json={"key": setup.SIGNED_IN}).status_code == 400


# ---- Stripe and Mercury through their MCP servers


class Tool:
    def __init__(self, name, *takes):
        self.name, self.input_schema = name, {"properties": {t: {} for t in takes}}


class FakeMcp:
    def __init__(self, tools, **answers):
        self.tools, self.answers, self.called = tools, answers, []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def list_tools(self):
        return type("Listing", (), {"tools": self.tools})

    async def call_tool(self, name, args):
        self.called.append((name, args))
        text = type("Text", (), {"type": "text", "text": json.dumps(self.answers[name])})
        return type("Result", (), {"content": [text], "is_error": False, "structured_content": None})


async def test_stripe_is_read_through_the_sign_in(monkeypatch):
    fake = FakeMcp([], list_available_accounts_or_orgs={"accounts": [{"id": "acct_1"}]}, stripe_api_read={"data": [{"id": "sub_1"}], "has_more": False})
    monkeypatch.setattr(mcp_read, "Client", lambda *a, **k: fake)
    mcp_read.forget("founder")
    page = await mcp_read.get("founder", "stripe", "/v1/customers", {"created[gte]": 5, "expand[]": "data.subscriptions", "limit": 100})
    assert page["data"] == [{"id": "sub_1"}]
    assert fake.called[1][1] == {"stripe_api_operation_id": "GetCustomers", "parameters": {"created": {"gte": 5}, "expand": ["data.subscriptions"], "limit": 100}, "stripe_context": "acct_1", "livemode": True}
    mcp_read.forget("founder")
    fake.answers["list_available_accounts_or_orgs"] = [{"id": "acct_1"}, {"id": "acct_2"}]
    with pytest.raises(provider_client.ProviderError, match="several accounts"):
        await mcp_read.get("founder", "stripe", "/v1/customers", {})


async def test_a_bank_answer_in_another_shape_is_an_error_and_not_zero(monkeypatch):
    fake = FakeMcp([Tool("getAccounts"), Tool("listTransactions", "start", "end")], getAccounts={"accounts": [{"currentBalance": 5, "status": "active"}]}, listTransactions=[{"amount": -3, "status": "sent"}])
    monkeypatch.setattr(mcp_read, "Client", lambda *a, **k: fake)
    read = lambda path: mcp_read.get("founder", "mercury", path, {"start": "2026-01-01", "end": "2026-02-01", "limit": 500})  # noqa: E731
    assert (await read("/api/v1/accounts"))["accounts"][0]["currentBalance"] == 5
    assert (await read("/api/v1/transactions"))["transactions"][0]["amount"] == -3
    assert fake.called[-1][1] == {"start": "2026-01-01", "end": "2026-02-01"}
    fake.answers["getAccounts"] = {"accounts": [{"balance": 5}]}
    with pytest.raises(provider_client.ProviderError, match="read-only token"):
        await read("/api/v1/accounts")
    fake.tools = [Tool("listTransactions", "since")]
    with pytest.raises(provider_client.ProviderError, match="read-only token"):
        await read("/api/v1/transactions")
