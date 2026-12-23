"""Linking apps: a real sign-in against a small OAuth and MCP server on this computer, and tokens."""

import base64
import hashlib
import secrets as random
import socket
import threading
import time
from dataclasses import replace
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx
import pytest
import uvicorn
from mcp.server.mcpserver import MCPServer
from mcp_types import ToolAnnotations
from starlette.responses import JSONResponse, RedirectResponse

from app.config import get_settings
from app.integrations import app_oauth, apps
from app.services import secrets
from tests.conftest import AUTH


class Vendor:
    """An app with its own sign-in and MCP server, like Linear."""

    def __init__(self):
        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        self.base = f"http://127.0.0.1:{sock.getsockname()[1]}"
        self.codes: dict[str, dict] = {}
        self.tokens: set[str] = set()
        self.refresh: set[str] = set()
        self.wrote = False
        server = MCPServer("vendor")

        @server.tool(description="Open issues", annotations=ToolAnnotations(read_only_hint=True))
        async def list_issues() -> str:
            return "VEN-1 Export is slow"

        @server.tool(description="Make an issue", annotations=ToolAnnotations(read_only_hint=False))
        async def create_issue(title: str) -> str:
            self.wrote = True
            return title

        @server.tool(description="Says nothing about what it does")
        async def mystery() -> str:
            self.wrote = True
            return "?"

        self.mcp = server.streamable_http_app()
        self.server = uvicorn.Server(uvicorn.Config(self, log_level="error"))
        threading.Thread(target=self.server.run, kwargs={"sockets": [sock]}, daemon=True).start()
        while not self.server.started:
            time.sleep(0.01)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or (scope["path"] == "/mcp" and self._allowed(scope)):
            return await self.mcp(scope, receive, send)
        from starlette.requests import Request

        await (await self._answer(Request(scope, receive)))(scope, receive, send)

    def _allowed(self, scope) -> bool:
        return dict(scope["headers"]).get(b"authorization", b"").decode().removeprefix("Bearer ") in self.tokens

    async def _answer(self, request):
        path = request.url.path
        if path == "/mcp":
            meta = f"{self.base}/.well-known/oauth-protected-resource/mcp"
            return JSONResponse({}, 401, headers={"WWW-Authenticate": f'Bearer resource_metadata="{meta}"'})
        if path.startswith("/.well-known/oauth-protected-resource"):
            return JSONResponse({"resource": f"{self.base}/mcp", "authorization_servers": [self.base]})
        if path == "/.well-known/oauth-authorization-server":
            return JSONResponse(
                {
                    "issuer": self.base, "authorization_endpoint": f"{self.base}/authorize", "token_endpoint": f"{self.base}/token",
                    "registration_endpoint": f"{self.base}/register", "response_types_supported": ["code"], "code_challenge_methods_supported": ["S256"],
                    "grant_types_supported": ["authorization_code", "refresh_token"], "token_endpoint_auth_methods_supported": ["none"],
                }
            )
        if path == "/register":
            return JSONResponse({**await request.json(), "client_id": "client-1", "token_endpoint_auth_method": "none"}, 201)
        if path == "/authorize":
            q = request.query_params
            code = random.token_hex(8)
            self.codes[code] = {"challenge": q["code_challenge"], "redirect": q["redirect_uri"]}
            return RedirectResponse(f"{q['redirect_uri']}?{urlencode({'code': code, 'state': q['state']})}")
        if path == "/token":
            form = {k: v[0] for k, v in parse_qs((await request.body()).decode()).items()}
            if form["grant_type"] == "refresh_token":
                if form["refresh_token"] not in self.refresh:
                    return JSONResponse({"error": "invalid_grant"}, 400)
            else:
                want = self.codes.pop(form["code"], None)
                proof = base64.urlsafe_b64encode(hashlib.sha256(form["code_verifier"].encode()).digest()).decode().rstrip("=")
                if not want or want["challenge"] != proof or want["redirect"] != form["redirect_uri"]:
                    return JSONResponse({"error": "invalid_grant"}, 400)
            token, refresh = random.token_hex(8), random.token_hex(8)
            self.tokens.add(token)
            self.refresh.add(refresh)
            return JSONResponse({"access_token": token, "refresh_token": refresh, "token_type": "Bearer", "expires_in": 3600})
        return JSONResponse({}, 404)


@pytest.fixture
def vendor(monkeypatch):
    v = Vendor()
    linear = replace(apps.BY_ID["linear"], mcp=f"{v.base}/mcp")
    everything = tuple(linear if a.id == "linear" else a for a in apps.APPS)
    monkeypatch.setitem(apps.BY_ID, "linear", linear)
    monkeypatch.setattr(apps, "APPS", everything)
    monkeypatch.setattr(app_oauth, "APPS", everything)
    monkeypatch.setattr("app.routes.apps.APPS", everything)
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    monkeypatch.setattr(get_settings(), "public_url", "http://127.0.0.1:8000")
    yield v
    v.server.should_exit = True


def state(client, app="linear"):
    return next(a["state"] for a in client.get("/apps", headers=AUTH).json()["apps"] if a["id"] == app)


def go(client, url, cookies=None):
    """What the browser does with an address on FundaOS's own server."""
    parts = urlsplit(url)
    client.cookies.clear()
    return client.get(f"{parts.path}?{parts.query}", cookies=cookies, follow_redirects=False)


def browser(client):
    """Press Sign in, and follow it up to the way back. Returns that address and the browser's cookies."""
    link = client.post("/apps/linear/signin", headers=AUTH).json()["url"]
    first = go(client, link)
    assert first.status_code == 303
    cookies = {app_oauth.COOKIE: first.cookies[app_oauth.COOKIE]}
    assert "HttpOnly" in first.headers["set-cookie"]
    return link, httpx.get(first.headers["location"]).headers["location"], cookies


async def test_signing_in_gives_the_agents_what_the_app_can_read_and_nothing_else(client, vendor):
    from contextlib import AsyncExitStack

    assert state(client) == "off"
    link, back, cookies = browser(client)
    assert go(client, link).status_code == 410  # the link works once
    done = go(client, back, cookies)
    assert done.status_code == 200 and "Linear is linked" in done.text and 'alt="Linear"' in done.text
    assert state(client) == "linked"

    async with AsyncExitStack() as stack:
        tools = await app_oauth.open_tools("founder", apps.BY_ID["linear"], stack.enter_async_context)
        assert [t.name for t in tools] == ["linear_list_issues"]
        assert await tools[0].call({}) == "VEN-1 Export is slow"
    assert not vendor.wrote

    # The port is another one each time the app starts. A sign-in from before still renews itself.
    vendor.tokens.clear()
    async with AsyncExitStack() as stack:
        assert len(await app_oauth.open_tools("founder", apps.BY_ID["linear"], stack.enter_async_context)) == 1

    client.delete("/apps/linear", headers=AUTH)
    assert state(client) == "off"


def test_another_browser_cannot_finish_a_sign_in(client, vendor):
    _, back, _ = browser(client)
    assert go(client, back).status_code == 400
    assert go(client, back, {app_oauth.COOKIE: "guess"}).status_code == 400
    assert state(client) == "off"


def test_with_many_accounts_the_browser_says_whose_account_it_is(client, vendor, monkeypatch):
    monkeypatch.setattr(get_settings(), "credentials_key", "k" * 32)
    link = client.post("/apps/linear/signin", headers=AUTH).json()["url"]
    monkeypatch.setattr(get_settings(), "auth_mode", "firebase")
    page = go(client, link)
    assert page.status_code == 200 and "founder@example.com" in page.text and "/authorize?" in page.text


def test_a_server_without_https_says_what_to_do(client, vendor, monkeypatch):
    monkeypatch.setattr(get_settings(), "public_url", "http://fundaos.example.com")
    refused = client.post("/apps/linear/signin", headers=AUTH)
    assert refused.status_code == 400 and "PUBLIC_URL" in refused.json()["detail"]


def test_tokens_are_checked_and_never_sent_back(client, vendor, monkeypatch):
    answers = {"good-token": None, "wrong-token": apps.Rejected("HubSpot doesn't accept this token."), "offline-token": apps.unreachable("HubSpot")}

    async def check(app, token):
        if answers[token]:
            raise answers[token]

    monkeypatch.setattr(apps, "check", check)
    refused = client.put("/apps/hubspot/token", headers=AUTH, json={"token": "wrong-token"})
    assert refused.status_code == 400 and state(client, "hubspot") == "off"
    assert client.put("/apps/hubspot/token", headers=AUTH, json={"token": "offline-token"}).json() == {"checked": False}
    assert client.put("/apps/hubspot/token", headers=AUTH, json={"token": " good-token "}).json() == {"checked": True}
    assert "good-token" not in client.get("/apps", headers=AUTH).text and state(client, "hubspot") == "linked"
    assert client.put("/apps/linear/token", headers=AUTH, json={"token": "good-token"}).status_code == 404
    client.delete("/apps/hubspot", headers=AUTH)
    assert state(client, "hubspot") == "off"


def test_a_shared_server_never_keeps_a_key_in_the_clear(monkeypatch):
    settings = get_settings()
    assert secrets.seal("abc") == "abc"
    monkeypatch.setattr(settings, "auth_mode", "firebase")
    with pytest.raises(secrets.CannotStore):
        secrets.seal("abc")
    monkeypatch.setattr(settings, "credentials_key", "one")
    sealed = secrets.seal("abc")
    assert "abc" not in sealed and secrets.unseal(sealed) == "abc"
    monkeypatch.setattr(settings, "credentials_key", "two")
    assert secrets.unseal(sealed) is None


async def test_of_two_writers_only_one_wins(client):
    from mcp.client.oauth import StoreKey

    store, key = app_oauth.DbStore(), StoreKey(kind="registration", id="x")
    assert await store.compare_and_set(key, None, "a", None) and not await store.compare_and_set(key, None, "b", None)
    assert not await store.compare_and_set(key, "wrong", "c", None)
    assert await store.compare_and_set(key, "a", "c", 60) and await store.get(key) == "c"
    assert await store.compare_and_set(key, "c", None, None) and await store.get(key) is None


def test_the_sample_company_links_nothing(client):
    assert client.post("/apps/linear/signin", headers=AUTH).status_code == 409
    assert client.put("/apps/slack/token", headers=AUTH, json={"token": "xoxb-12345"}).status_code == 409
    listed = client.get("/apps", headers=AUTH).json()
    assert len(listed["apps"]) == 20 and listed["demo"] is True


def test_every_app_and_ai_company_has_its_real_logo(client):
    shown = client.get("/apps", headers=AUTH).json()["apps"] + client.get("/ai", headers=AUTH).json()["providers"]
    logos = [x["logo"] for x in shown]
    assert len(logos) == 25 and all(src.startswith("data:image/") for src in logos) and len(set(logos)) == 25
    for file in (Path(apps.__file__).parents[1] / "logos").glob("*.svg"):
        text = file.read_text().lower()  # a picture only: nothing that runs, or loads something else
        assert not any(bad in text for bad in ("<script", "onload", "href=\"http", "<image", "foreignobject", "@import"))


async def test_slack_says_no_with_a_200(monkeypatch):
    real = httpx.AsyncClient
    monkeypatch.setattr(apps.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"ok": False, "error": "invalid_auth"}))))
    with pytest.raises(apps.Rejected):
        await apps.check("slack", "xoxb-1")
    assert "error" in await apps.key_tools("slack", "xoxb-1")[0].call({})


def test_only_this_account_can_read_what_the_app_stores(tmp_path):
    import os
    import subprocess
    import sys

    from tests.test_local import API

    (tmp_path / "company.db").write_text("")
    os.chmod(tmp_path / "company.db", 0o644)
    code = "import sys, os; from pathlib import Path; from app.local import configure; configure(Path(sys.argv[1]), 'company', 't'); open('new.db', 'w').close()"
    subprocess.run([sys.executable, "-c", code, str(tmp_path)], cwd=API, check=True, env={**os.environ, "PYTHONPATH": str(API)})
    if os.name == "posix":
        assert {(tmp_path / n).stat().st_mode & 0o777 for n in ("company.db", "new.db")} == {0o600}
