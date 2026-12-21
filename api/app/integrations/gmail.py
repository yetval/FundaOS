from __future__ import annotations

import base64
import html
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import getaddresses, parseaddr, parsedate_to_datetime
from typing import Any

from ..config import get_settings
from .client import get_client

API = "/gmail/v1/users/me"


@dataclass
class RawEmail:
    id: str
    thread_id: str | None
    message_id_header: str | None
    from_name: str | None
    from_email: str | None
    to: str | None
    subject: str | None
    snippet: str | None
    body: str
    received_at: datetime | None
    labels: list[str]


def _b64decode(data: str) -> str:
    padded = data + "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(padded.encode()).decode("utf-8", errors="replace")


def _strip_html(text: str) -> str:
    text = re.sub(r"(?is)<(script|style).*?</\1>", " ", text)
    text = re.sub(r"(?i)<br\s*/?>|</p>|</div>", "\n", text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    return re.sub(r"[ \t]+", " ", re.sub(r"\n\s*\n+", "\n\n", text)).strip()


def _extract_body(payload: dict[str, Any]) -> str:
    plain: list[str] = []
    htmls: list[str] = []

    def walk(part: dict[str, Any]) -> None:
        mime = part.get("mimeType", "")
        data = (part.get("body") or {}).get("data")
        if data and mime == "text/plain":
            plain.append(_b64decode(data))
        elif data and mime == "text/html":
            htmls.append(_b64decode(data))
        for child in part.get("parts") or []:
            walk(child)

    walk(payload)
    if plain:
        return "\n".join(plain).strip()
    if htmls:
        return _strip_html("\n".join(htmls))
    return ""


def parse_message(msg: dict[str, Any]) -> RawEmail:
    payload = msg.get("payload") or {}
    headers = {h["name"].lower(): h["value"] for h in payload.get("headers", [])}
    name, addr = parseaddr(headers.get("from", ""))
    received: datetime | None = None
    if msg.get("internalDate"):
        received = datetime.fromtimestamp(int(msg["internalDate"]) / 1000, tz=timezone.utc)
    elif headers.get("date"):
        try:
            received = parsedate_to_datetime(headers["date"])
        except (TypeError, ValueError):
            received = None
    body = _extract_body(payload)
    return RawEmail(
        id=msg["id"],
        thread_id=msg.get("threadId"),
        message_id_header=headers.get("message-id"),
        from_name=name or None,
        from_email=addr.lower() or None,
        to=headers.get("to"),
        subject=headers.get("subject"),
        snippet=html.unescape(msg.get("snippet") or ""),
        body=body[:20000],
        received_at=received,
        labels=msg.get("labelIds") or [],
    )


async def my_address(user_id: str) -> str | None:
    client = await get_client(user_id, "gmail")
    profile = await client.get(f"{API}/profile")
    return (profile or {}).get("emailAddress")


async def list_recent(user_id: str, days: int = 7, limit: int = 40) -> list[RawEmail]:
    if get_settings().demo_mode:
        from .demo import demo_emails

        return demo_emails()
    client = await get_client(user_id, "gmail")
    listing = await client.get(
        f"{API}/messages",
        params={"q": f"newer_than:{days}d in:inbox -category:promotions -category:social", "maxResults": limit},
    )
    out: list[RawEmail] = []
    for item in (listing or {}).get("messages", []):
        msg = await client.get(f"{API}/messages/{item['id']}", params={"format": "full"})
        out.append(parse_message(msg))
    return out


def _raw(msg: EmailMessage) -> str:
    return base64.urlsafe_b64encode(msg.as_bytes()).decode().rstrip("=")


async def send_reply(
    user_id: str,
    *,
    to: str,
    subject: str | None,
    body: str,
    thread_id: str | None,
    in_reply_to: str | None,
) -> dict[str, Any]:
    if get_settings().demo_mode:
        return {"id": "demo-sent", "demo": True}
    msg = EmailMessage()
    msg["To"] = to
    subj = subject or ""
    msg["Subject"] = subj if subj.lower().startswith("re:") else f"Re: {subj}".strip()
    if in_reply_to:
        msg["In-Reply-To"] = in_reply_to
        msg["References"] = in_reply_to
    msg.set_content(body)
    payload: dict[str, Any] = {"raw": _raw(msg)}
    if thread_id:
        payload["threadId"] = thread_id
    client = await get_client(user_id, "gmail")
    return await client.post(f"{API}/messages/send", json=payload)


async def send_new(user_id: str, *, to: list[str], subject: str, body: str) -> dict[str, Any]:
    if get_settings().demo_mode:
        return {"id": "demo-sent", "demo": True}
    msg = EmailMessage()
    # Investors go in Bcc so they don't see each other's addresses.
    me = None
    try:
        me = await my_address(user_id)
    except Exception:
        me = None
    msg["To"] = me or to[0]
    msg["Bcc"] = ", ".join(to)
    msg["Subject"] = subject
    msg.set_content(body)
    client = await get_client(user_id, "gmail")
    return await client.post(f"{API}/messages/send", json={"raw": _raw(msg)})


def valid_addresses(values: list[str]) -> list[str]:
    out = []
    for _, addr in getaddresses(values):
        if addr and re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", addr):
            out.append(addr.lower())
    return out
