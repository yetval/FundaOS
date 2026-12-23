"""The 20 apps a founder can link, and how each one is linked.

- "core" apps feed FundaOS's own panels. They connect through Nango, by signing in, or with what the founder pastes
  (client.py). Stripe and Mercury sign in through their MCP servers, Google and GitHub through signin.py.
- "oauth" apps run their own MCP server where an app can register itself, so signing in works with nothing set up
  beforehand (app_oauth.py). Their read-only tools go to the agents.
- "key" apps only offer sign-in to apps they approved first, so they take a token, checked before it is saved. Slack and
  HubSpot also sign in on a server that registered FundaOS with them (signin.py).
"""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Literal

import httpx

from ..agent.providers import AgentTool
from .client import Provider, ProviderError, Rejected, unreachable

Area = Literal["finance", "engineering", "growth"]


@dataclass(frozen=True)
class App:
    id: str
    name: str
    category: str
    why: str
    how: Literal["core", "oauth", "key"]
    areas: tuple[Area, ...] = ("finance", "engineering", "growth")  # whose agents get its tools
    mcp: str = ""  # its MCP server, when signing in goes through that
    key_label: str = ""
    key_hint: str = ""
    key_url: str = ""


APPS: tuple[App, ...] = (
    App("gmail", "Gmail", "Mail and calendar", "Who needs a reply, and your investor conversations", "core"),
    App("calendar", "Google Calendar", "Mail and calendar", "Prep for every meeting today", "core"),
    App(
        "slack", "Slack", "Team", "What your team is talking about", "key",
        key_label="Slack bot token",
        key_hint="Make an app in your workspace with the scopes channels:read and channels:history, install it, and copy the token that starts with xoxb. Then invite it to the channels it may read.",
        key_url="https://api.slack.com/apps",
    ),
    App("notion", "Notion", "Team", "Your docs, notes and plans", "oauth", mcp="https://mcp.notion.com/mcp"),
    App("stripe", "Stripe", "Money", "MRR, customers and churn", "core", mcp="https://mcp.stripe.com"),
    App("mercury", "Mercury", "Money", "Cash and spending, so runway keeps itself up to date", "core", mcp="https://mcp.mercury.com/mcp"),
    App("ramp", "Ramp", "Money", "Card spending and bills", "oauth", ("finance",), mcp="https://mcp.ramp.com/mcp"),
    App(
        "brex", "Brex", "Money", "Balances of your Brex cash accounts", "key", ("finance",),
        key_label="Brex user token",
        key_hint="In Brex, under Developer, create a user token that can only read cash accounts.",
        key_url="https://dashboard.brex.com/settings/developer",
    ),
    App("github", "GitHub", "Building", "Open issues, what shipped, and fixes for bugs", "core"),
    App("linear", "Linear", "Building", "Issues and projects", "oauth", ("engineering",), mcp="https://mcp.linear.app/mcp"),
    App("jira", "Jira", "Building", "Issues and Confluence pages", "oauth", ("engineering",), mcp="https://mcp.atlassian.com/v1/mcp"),
    App("sentry", "Sentry", "Building", "Errors your users run into", "oauth", ("engineering",), mcp="https://mcp.sentry.dev/mcp"),
    App("vercel", "Vercel", "Building", "Deployments and their logs", "oauth", ("engineering",), mcp="https://mcp.vercel.com"),
    App(
        "hubspot", "HubSpot", "Customers", "Deals and contacts", "key", ("growth",),
        key_label="HubSpot access token",
        key_hint="In HubSpot settings, make a private app with read access to deals and contacts, and copy its token.",
        key_url="https://app.hubspot.com/l/private-apps",
    ),
    App("attio", "Attio", "Customers", "Your pipeline and relationships", "oauth", ("growth",), mcp="https://mcp.attio.com/mcp"),
    App("intercom", "Intercom", "Customers", "Support conversations", "oauth", ("growth", "engineering"), mcp="https://mcp.intercom.com/mcp"),
    App("posthog", "PostHog", "Customers", "Product usage, funnels and flags", "oauth", ("growth", "engineering"), mcp="https://mcp.posthog.com/mcp"),
    App("mixpanel", "Mixpanel", "Customers", "Signups, funnels and retention", "oauth", ("growth",), mcp="https://mcp.mixpanel.com/mcp"),
    App("granola", "Granola", "Team", "Notes from your meetings", "oauth", mcp="https://mcp.granola.ai/mcp"),
    App("airtable", "Airtable", "Team", "The bases your team works in", "oauth", mcp="https://mcp.airtable.com/mcp"),
)
# The social accounts on the Media page all come through this one, so it isn't one of the 20 tiles.
BUFFER = App("buffer", "Buffer", "Publicity", "Your social accounts, and posting to them", "oauth", (), mcp="https://mcp.buffer.com/mcp")
BY_ID = {a.id: a for a in (*APPS, BUFFER)}
CORE: dict[str, Provider] = {a.id: a.id for a in APPS if a.how == "core"}  # type: ignore[misc]


# ---- Apps that take a token ----

BASES = {"slack": "https://slack.com/api", "hubspot": "https://api.hubapi.com", "brex": "https://platform.brexapis.com"}


async def _get(app: str, token: str, path: str, params: dict[str, Any] | None = None) -> Any:
    name = BY_ID[app].name
    if not token.isascii() or not token.isprintable() or " " in token:
        raise Rejected("That doesn't look like a token. Copy it again.")
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            resp = await client.get(BASES[app] + path, params=params, headers={"Authorization": f"Bearer {token}"})
        data = resp.json() if resp.content else {}
    except (httpx.HTTPError, ValueError):
        raise unreachable(name) from None
    if resp.status_code == 401:
        raise Rejected(f"{name} doesn't accept this token. Copy it again, or make a new one.")
    if resp.status_code == 403:
        raise Rejected(f"{name} knows this token, but it isn't allowed to read this. {BY_ID[app].key_hint}")
    if resp.status_code >= 400:
        raise ProviderError(f"{name} isn't answering right now ({resp.status_code}).")
    if app == "slack" and not data.get("ok"):  # Slack says no with a 200
        why = data.get("error") or ""
        if why in ("invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired"):
            raise Rejected("Slack doesn't accept this token. Copy it again, or make a new one.")
        if why == "missing_scope":
            raise Rejected(f"This Slack token can't read enough. {BY_ID[app].key_hint}")
        raise ProviderError(f"Slack couldn't do that ({why[:60]}).")
    return data


CHECKS: dict[str, tuple[str, dict[str, Any]]] = {
    "slack": ("/conversations.list", {"limit": 1}),
    "hubspot": ("/crm/v3/objects/deals", {"limit": 1}),
    "brex": ("/v2/accounts/cash", {}),
}


async def check(app: str, token: str) -> None:
    path, params = CHECKS[app]
    await _get(app, token, path, params)


async def _slack_channels(token: str, _: dict[str, Any]) -> Any:
    data = await _get("slack", token, "/conversations.list", {"limit": 200, "exclude_archived": "true"})
    return [{"id": c["id"], "name": c.get("name"), "can_read": c.get("is_member"), "topic": (c.get("topic") or {}).get("value")} for c in data.get("channels") or []]


async def _slack_messages(token: str, args: dict[str, Any]) -> Any:
    data = await _get("slack", token, "/conversations.history", {"channel": str(args.get("channel_id") or ""), "limit": 40})
    return [{"at": m.get("ts"), "user": m.get("user"), "text": (m.get("text") or "")[:1000]} for m in data.get("messages") or []]


async def _hubspot_deals(token: str, _: dict[str, Any]) -> Any:
    data = await _get("hubspot", token, "/crm/v3/objects/deals", {"limit": 100, "properties": "dealname,amount,dealstage,closedate,pipeline"})
    return [d.get("properties") for d in data.get("results") or []]


async def _hubspot_contacts(token: str, _: dict[str, Any]) -> Any:
    data = await _get("hubspot", token, "/crm/v3/objects/contacts", {"limit": 100, "properties": "firstname,lastname,email,company,lifecyclestage,createdate"})
    return [c.get("properties") for c in data.get("results") or []]


async def _brex_accounts(token: str, _: dict[str, Any]) -> Any:
    data = await _get("brex", token, "/v2/accounts/cash")
    return data.get("items") or data


NOTHING: dict[str, Any] = {"type": "object", "properties": {}}
KEY_TOOLS: dict[str, list[tuple[str, str, dict[str, Any], Callable[[str, dict[str, Any]], Awaitable[Any]]]]] = {
    "slack": [
        ("slack_channels", "Slack channels, and whether FundaOS can read each one.", NOTHING, _slack_channels),
        (
            "slack_messages", "The latest messages in one Slack channel, by channel id.",
            {"type": "object", "properties": {"channel_id": {"type": "string"}}, "required": ["channel_id"]}, _slack_messages,
        ),
    ],
    "hubspot": [
        ("hubspot_deals", "Deals in HubSpot: name, amount, stage and close date.", NOTHING, _hubspot_deals),
        ("hubspot_contacts", "Contacts in HubSpot with company and lifecycle stage.", NOTHING, _hubspot_contacts),
    ],
    "brex": [("brex_accounts", "Brex cash accounts and balances. Amounts are in cents.", NOTHING, _brex_accounts)],
}


def key_tools(app: str, token: str) -> list[AgentTool]:
    def tool(name: str, description: str, schema: dict[str, Any], work: Callable[[str, dict[str, Any]], Awaitable[Any]]) -> AgentTool:
        async def call(args: dict[str, Any]) -> str:
            try:
                return json.dumps(await work(token, args), default=str)[:30_000]
            except ProviderError as exc:
                return json.dumps({"error": str(exc)[:500]})
            except (KeyError, TypeError, AttributeError):
                return json.dumps({"error": f"{BY_ID[app].name} answered in a way FundaOS doesn't understand."})

        return AgentTool(name, description, schema, call, BY_ID[app].name)

    return [tool(*spec) for spec in KEY_TOOLS[app]]
