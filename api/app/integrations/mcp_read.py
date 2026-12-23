"""Stripe and Mercury for a founder who signed in instead of pasting a key: read through the MCP servers they run.

What comes back feeds the same panels as their APIs do. Money is never guessed: an answer that isn't in the shape the
API has is an error, and not a zero.
"""

from __future__ import annotations

import json
from typing import Any

from mcp import Client
from mcp.client.oauth import AuthorizationRequiredError

from . import app_oauth
from .apps import BY_ID, App
from .client import ProviderError, Rejected

OPERATIONS = {"/v1/subscriptions": "GetSubscriptions", "/v1/customers": "GetCustomers"}
_accounts: dict[str, str] = {}  # the Stripe account of each founder, for as long as the server runs


def causes(exc: BaseException) -> list[BaseException]:
    return [c for e in exc.exceptions for c in causes(e)] if isinstance(exc, BaseExceptionGroup) else [exc]


def _data(app: App, result: Any) -> Any:
    text = "\n".join(c.text for c in result.content if getattr(c, "type", "") == "text")
    if getattr(result, "is_error", False):
        raise ProviderError(f"{app.name} couldn't answer that.")
    try:
        found = json.loads(text)
    except ValueError:
        found = getattr(result, "structured_content", None)
    if not isinstance(found, (dict, list)):
        raise ProviderError(f"{app.name} answered in a way FundaOS can't read. Use a read-only key instead, in Settings.")
    return found


async def get(user_id: str, provider: str, path: str, params: dict[str, Any] | None) -> Any:
    """Answers like the provider's own API would."""
    app = BY_ID[provider]
    try:
        async with Client(app.mcp, auth=app_oauth.oauth_app().auth(app.mcp, user_id=user_id), read_timeout_seconds=30) as client:
            return await (_stripe if provider == "stripe" else _mercury)(client, app, user_id, path, params or {})
    except Exception as exc:
        found = causes(exc)
        for known in found:
            if isinstance(known, ProviderError):
                raise known from None
        if any(isinstance(c, AuthorizationRequiredError) for c in found):
            raise Rejected(f"Your {app.name} sign-in has ended. Sign in again in Settings.") from None
        print(f"[apps] {app.id} {path} failed: {found[0].__class__.__name__}")
        raise ProviderError(f"{app.name} isn't answering right now.") from None


# ---- Stripe ----


def nested(params: dict[str, Any]) -> dict[str, Any]:
    """created[gte]=1 and expand[]=x, the way they are written in an address, as {"created": {"gte": 1}, "expand": ["x"]}."""
    out: dict[str, Any] = {}
    for name, value in params.items():
        outer, _, inner = name.partition("[")
        if not inner:
            out[name] = value
        elif inner == "]":
            out.setdefault(outer, []).append(value)
        else:
            out.setdefault(outer, {})[inner.rstrip("]")] = value
    return out


def _account_ids(node: Any) -> list[str]:
    if isinstance(node, str):
        return [node] if node.startswith("acct_") else []
    parts = node.values() if isinstance(node, dict) else node if isinstance(node, list) else ()
    return list(dict.fromkeys(i for part in parts for i in _account_ids(part)))


async def _stripe(client: Any, app: App, user_id: str, path: str, params: dict[str, Any]) -> Any:
    if user_id not in _accounts:
        ids = _account_ids(_data(app, await client.call_tool("list_available_accounts_or_orgs", {})))
        if len(ids) != 1:  # adding up another company's revenue would be worse than none
            raise ProviderError("Your Stripe sign-in covers several accounts, or none. Sign in again and pick one, or use a key." if ids else "Stripe didn't say which account to read. Use a key instead, in Settings.")
        _accounts[user_id] = ids[0]
    page = _data(
        app,
        await client.call_tool(
            "stripe_api_read",
            {"stripe_api_operation_id": OPERATIONS[path], "parameters": nested(params), "stripe_context": _accounts[user_id], "livemode": True},
        ),
    )
    if not isinstance(page, dict) or not isinstance(page.get("data"), list):
        raise ProviderError("Stripe answered in a way FundaOS can't read. Use a read-only key instead, in Settings.")
    return page


# ---- Mercury ----


async def _mercury(client: Any, app: App, user_id: str, path: str, params: dict[str, Any]) -> Any:
    kind, name = ("accounts", "getAccounts") if path.endswith("/accounts") else ("transactions", "listTransactions")
    tool = next((t for t in (await client.list_tools()).tools if t.name == name), None)
    takes = set(((tool.input_schema if tool else None) or {}).get("properties") or {})
    if not tool or (kind == "transactions" and not {"start", "end"} <= takes):  # without dates, the sum would be over the wrong months
        raise ProviderError("Mercury's sign-in can't give FundaOS what runway needs. Use a read-only token instead, in Settings.")
    page = _data(app, await client.call_tool(name, {k: v for k, v in params.items() if k in takes}))
    page = page if isinstance(page, dict) else {kind: page}
    rows, needed = page.get(kind), {"currentBalance", "status"} if kind == "accounts" else {"amount", "status"}
    if not isinstance(rows, list) or any(not isinstance(r, dict) or not needed <= set(r) for r in rows):
        raise ProviderError("Mercury answered in a way FundaOS can't read. Use a read-only token instead, in Settings.")
    return page


def forget(user_id: str) -> None:
    _accounts.pop(user_id, None)
