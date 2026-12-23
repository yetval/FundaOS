"""Buffer: the founder's social accounts, what is planned on them, and posting.

One sign-in stands in for a dozen: Instagram, TikTok, LinkedIn and the others only let companies they reviewed post, and
Buffer is one. It has an MCP server where FundaOS signs in like it does for Linear.

Reading happens when the Media page opens, at most every few minutes, because Buffer counts requests by the day. Posting
only happens in `post`, which is only called from the Post button. Agents never get Buffer's tools.
"""

from __future__ import annotations

import json
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from urllib.parse import urlsplit

import httpx
from mcp import Client
from mcp.client.oauth import AuthorizationRequiredError

from . import app_oauth
from .apps import BUFFER
from .client import ProviderError, Rejected
from .mcp_read import causes

FRESH_SECONDS = 900
UPLOADS = "uploads.buffer.com"  # the only place a picture is ever sent to
NETWORKS = {"twitter": "x", "googlebusiness": "google", "google_business": "google"}  # Buffer's names that aren't ours

_kept: dict[str, tuple[float, dict[str, Any]]] = {}  # by founder


class Refused(ProviderError):
    """Buffer's own reason, which says what to change in the post."""


@asynccontextmanager
async def _open(user_id: str) -> AsyncIterator[Any]:
    try:
        async with Client(BUFFER.mcp, auth=app_oauth.oauth_app().auth(BUFFER.mcp, user_id=user_id), read_timeout_seconds=45) as client:
            yield client
    except Exception as exc:
        found = causes(exc)
        for known in found:
            if isinstance(known, ProviderError):
                raise known from None
        if any(isinstance(c, AuthorizationRequiredError) for c in found):
            raise Rejected("Your Buffer sign-in has ended. Sign in again.") from None
        print(f"[media] Buffer failed: {found[0].__class__.__name__}")
        raise ProviderError("Buffer isn't answering right now.") from None


async def _call(client: Any, tool: str, args: dict[str, Any]) -> Any:
    result = await client.call_tool(tool, args)
    text = "\n".join(c.text for c in result.content if getattr(c, "type", "") == "text")
    if getattr(result, "is_error", False):
        raise Refused(" ".join(text.split())[:300] or "Buffer couldn't do that.")
    found = getattr(result, "structured_content", None)
    if not isinstance(found, (dict, list)):
        try:
            found = json.loads(text)
        except ValueError:
            raise ProviderError("Buffer answered in a way FundaOS can't read.") from None
    return found


def _rows(data: Any, name: str) -> list[dict[str, Any]]:
    """The list in an answer, whether it is the answer, a field of it, or pages of nodes."""
    if isinstance(data, dict):
        inner = next((data[k] for k in (name, "items", "nodes", "edges", "data", "result") if data.get(k) is not None), None)
        if inner is None:
            raise ProviderError("Buffer answered in a way FundaOS can't read.")
        return _rows(inner, name)
    return [r.get("node") or r for r in data if isinstance(r, dict)] if isinstance(data, list) else []


def _network(service: Any) -> str:
    name = str(service or "").lower()
    return NETWORKS.get(name, name)


async def state(user_id: str) -> str:
    now = (await app_oauth.oauth_app().auth(BUFFER.mcp, user_id=user_id).status()).state
    return {"authorized": "linked", "expired": "expired"}.get(now, "off")


def _post(p: dict[str, Any], channels: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    inner = p.get("channel") if isinstance(p.get("channel"), dict) else {}
    channel = channels.get(str(p.get("channelId") or inner.get("id") or ""))
    network = channel["network"] if channel else _network(p.get("channelService") or inner.get("service"))
    if not p.get("id") or not network:
        return None
    wrong = p.get("error")
    # Buffer only gives numbers to some accounts. Without them there is nothing to show, which isn't the same as zero.
    metrics = [
        {"name": str(m.get("name") or m.get("type")), "value": m["value"], "unit": m.get("unit") or "count"}
        for m in p.get("metrics") or []
        if isinstance(m, dict) and isinstance(m.get("value"), (int, float))
    ]
    return {
        "id": str(p["id"]), "network": network, "channel": channel["name"] if channel else None, "text": str(p.get("text") or ""),
        "status": str(p.get("status") or ""), "at": p.get("sentAt") or p.get("dueAt"),
        "link": next((v for v in (p.get("externalLink"), p.get("url")) if isinstance(v, str) and v.startswith("https://")), None),
        "error": (wrong.get("message") if isinstance(wrong, dict) else wrong) or None, "metrics": metrics,
    }


async def overview(user_id: str, fresh: bool = False) -> dict[str, Any]:
    """The accounts, what is planned and what went out."""
    kept = _kept.get(user_id)
    if kept and not fresh and kept[0] > time.monotonic():
        return kept[1]
    async with _open(user_id) as client:
        account = await _call(client, "get_account", {})
        account = account.get("account") or account if isinstance(account, dict) else {}
        organizations = _rows(account, "organizations")
        if not organizations:
            raise ProviderError("There is no organization in this Buffer account yet. Make one at buffer.com.")
        organization = str(organizations[0]["id"])
        channels = [
            {"id": str(c["id"]), "network": _network(c.get("service")), "name": str(c.get("displayName") or c.get("name") or ""), "ok": not (c.get("isDisconnected") or c.get("isLocked"))}
            for c in _rows(await _call(client, "list_channels", {"organizationId": organization}), "channels")
            if c.get("id")
        ]
        by_id = {c["id"]: c for c in channels}

        async def posts(status: list[str], direction: str, **more: Any) -> list[dict[str, Any]]:
            args = {"organizationId": organization, "status": status, "sort": [{"field": "dueAt", "direction": direction}], "first": 20}
            return [p for p in (_post(r, by_id) for r in _rows(await _call(client, "list_posts", args | more), "posts")) if p]

        planned = await posts(["scheduled", "sending", "needs_approval", "error"], "asc")
        try:
            sent = await posts(["sent"], "desc", includeMetrics=True)
        except Refused:  # the numbers need more access than a sign-in has
            sent = await posts(["sent"], "desc")
    out = {"organization": organization, "organizations": len(organizations), "channels": channels, "planned": planned, "sent": sent}
    _kept[user_id] = (time.monotonic() + FRESH_SECONDS, out)
    return out


def forget(user_id: str) -> None:
    _kept.pop(user_id, None)


# ---- Posting ----


@dataclass
class Picture:
    name: str
    type: str
    data: bytes


def _strings(node: Any) -> list[str]:
    if isinstance(node, str):
        return [node]
    return [s for part in (node.values() if isinstance(node, dict) else node if isinstance(node, list) else ()) for s in _strings(part)]


async def _upload(client: Any, organization: str, picture: Picture) -> str:
    made = await _call(client, "upload_asset", {"organizationId": organization, "file": {"name": picture.name, "size": len(picture.data)}})
    asset = (made.get("asset") or made) if isinstance(made, dict) else {}
    where = next((s for s in _strings(made) if urlsplit(s).scheme == "https" and urlsplit(s).hostname == UPLOADS), None)
    if not where or not isinstance(asset, dict) or not asset.get("id"):
        raise ProviderError("Buffer didn't say where to put the picture. Nothing was posted.")
    async with httpx.AsyncClient(timeout=60) as web:
        resp = await web.put(where, content=picture.data, headers={"Content-Type": picture.type})
    if resp.status_code >= 400:
        raise ProviderError("Buffer didn't take the picture. Nothing was posted.")
    return str(asset["id"])


def _settings(network: str) -> dict[str, Any]:
    return {"instagram": {"instagram": {"type": "post", "shouldShareToFeed": True}}, "facebook": {"facebook": {"type": "post"}}}.get(network, {})


async def post(user_id: str, posts: list[tuple[str, str]], when: datetime | None, queue: bool, picture: Picture | None) -> list[dict[str, Any]]:
    """Posts each (channel, text). Says for each whether it worked: one network that refuses doesn't stop the others."""
    now = await overview(user_id)
    channels = {c["id"]: c for c in now["channels"]}
    if any(channel not in channels for channel, _ in posts):
        raise ProviderError("One of these accounts isn't in Buffer any more. Reload the page.")
    timing: dict[str, Any] = {"mode": "addToQueue"} if queue else {"mode": "customScheduled", "dueAt": when.isoformat()} if when else {"mode": "shareNow"}
    out = []
    try:
        async with _open(user_id) as client:
            asset = await _upload(client, now["organization"], picture) if picture else None
            for channel, text in posts:
                network = channels[channel]["network"]
                args: dict[str, Any] = {"channelId": channel, "schedulingType": "automatic", "text": text, **timing}
                if asset:
                    args["assets"] = [{"image": {"id": asset}}]
                if settings := _settings(network):
                    args["metadata"] = settings
                try:
                    await _call(client, "create_post", args)
                    out.append({"channel": channel, "ok": True, "error": None})
                except Refused as exc:
                    out.append({"channel": channel, "ok": False, "error": str(exc)})
    except ProviderError as exc:
        # The line may have dropped after a post went out. Don't say it failed, or it gets posted twice.
        if not out and picture and "Nothing was posted" in str(exc):
            raise
        done = {o["channel"] for o in out}
        out += [{"channel": c, "ok": False, "error": f"{exc} Look in Buffer before you post it again."} for c, _ in posts if c not in done]
    finally:
        forget(user_id)
    return out
