"""Thin client for a self-hosted Nango server.

Nango holds the OAuth tokens for each founder's Gmail, Stripe and GitHub. We never
store provider tokens ourselves: every provider call goes through Nango's proxy.
"""

from __future__ import annotations

import time
from typing import Any

import httpx

from ..config import get_settings

_CONN_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_CONN_TTL = 30.0


class NangoError(RuntimeError):
    pass


def _base() -> str:
    settings = get_settings()
    if not settings.nango_enabled:
        raise NangoError("Nango is not configured")
    return str(settings.nango_host).rstrip("/")


def _headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {get_settings().nango_secret_key}"}


async def create_connect_session(user_id: str, email: str | None, integration: str) -> dict[str, Any]:
    tags = {"end_user_id": user_id}
    if email:
        tags["end_user_email"] = email
    payload = {"tags": tags, "allowed_integrations": [integration]}
    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.post(f"{_base()}/connect/sessions", json=payload, headers=_headers())
    if resp.status_code >= 400:
        raise NangoError(f"Nango connect session failed ({resp.status_code}): {resp.text[:300]}")
    _CONN_CACHE.pop(user_id, None)
    return resp.json().get("data", {})


def _belongs_to(conn: dict[str, Any], user_id: str) -> bool:
    tags = conn.get("tags") or {}
    if tags.get("end_user_id") == user_id:
        return True
    end_user = conn.get("end_user") or {}
    return end_user.get("id") == user_id


async def list_connections(user_id: str, *, fresh: bool = False) -> list[dict[str, Any]]:
    cached = _CONN_CACHE.get(user_id)
    if cached and not fresh and cached[0] > time.monotonic():
        return cached[1]
    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.get(f"{_base()}/connection", headers=_headers())
    if resp.status_code >= 400:
        raise NangoError(f"Nango list connections failed ({resp.status_code})")
    conns = [c for c in resp.json().get("connections", []) if _belongs_to(c, user_id)]
    _CONN_CACHE[user_id] = (time.monotonic() + _CONN_TTL, conns)
    return conns


async def find_connection(user_id: str, integration: str) -> dict[str, Any] | None:
    for conn in await list_connections(user_id):
        if conn.get("provider_config_key") == integration:
            return conn
    return None


async def proxy(
    method: str,
    path: str,
    *,
    connection_id: str,
    integration: str,
    params: Any = None,
    json: Any = None,
    data: Any = None,
) -> httpx.Response:
    headers = {
        **_headers(),
        "Connection-Id": connection_id,
        "Provider-Config-Key": integration,
    }
    async with httpx.AsyncClient(timeout=30) as client:
        return await client.request(
            method,
            f"{_base()}/proxy{path}",
            params=params,
            json=json,
            data=data,
            headers=headers,
        )
