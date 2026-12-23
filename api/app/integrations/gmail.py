from __future__ import annotations

import base64
import html
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from email.message import EmailMessage
from email.policy import SMTP
from email.utils import getaddresses, parseaddr, parsedate_to_datetime
from typing import Any

from ..config import get_settings
from .client import ProviderClient, client_or_pasted, get_client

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
    reply_to: str | None = None  # only when it isn't the sender


def _b64decode(data: str) -> str:
    padded = data + "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(padded.encode()).decode("utf-8", errors="replace")


_HIDDEN = re.compile(r"<(?:(script|style|title)\b|!--)", re.I)


def _drop_hidden(text: str) -> str:
    """Remove scripts, styles and comments. One pass, so a hostile email can't make it slow."""
    out, pos = [], 0
    while found := _HIDDEN.search(text, pos):
        out.append(text[pos : found.start()])
        end = re.compile(f"</{found[1]}[^<>]*>" if found[1] else "-->", re.I).search(text, found.end())
        if not end:
            return " ".join(out)
        pos = end.end()
    return " ".join([*out, text[pos:]])


def _strip_html(text: str) -> str:
    text = _drop_hidden(text)
    text = re.sub(r"(?i)<br\s*/?>|</p>|</div>", "\n", text)
    text = re.sub(r"<[^<>]+>", " ", text)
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


def reply_address(header: str | None, sender: str) -> str | None:
    """Where the sender asked for replies to go, when that is one other address."""
    found = valid_addresses([addr for _, addr in getaddresses([" ".join((header or "").split())])])
    return found[0] if len(found) == 1 and len(found[0]) <= 320 and found[0].lower() != sender.lower() else None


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
        reply_to=reply_address(headers.get("reply-to"), addr),
    )


async def my_address(user_id: str) -> str | None:
    client = await get_client(user_id, "gmail")
    profile = await client.get(f"{API}/profile")
    return (profile or {}).get("emailAddress")


async def list_recent(user_id: str, days: int = 7, limit: int = 40) -> list[RawEmail]:
    if get_settings().demo_mode:
        from .demo import demo_emails

        return demo_emails()
    client = await client_or_pasted(user_id, "gmail")
    if client is None:
        from . import gmail_imap

        return await gmail_imap.list_recent(gmail_imap.saved_account(), days, limit)
    return await _find(client, f"newer_than:{days}d in:inbox -category:promotions -category:social", limit)


async def search(user_id: str, query: str, limit: int = 60) -> list[RawEmail]:
    """Mail anywhere in the account that matches a Gmail search, newest first. Nothing is added to the inbox."""
    if get_settings().demo_mode:
        from .demo import demo_investor_mail

        return demo_investor_mail()
    client = await client_or_pasted(user_id, "gmail")
    if client is None:
        from . import gmail_imap

        return await gmail_imap.search(gmail_imap.saved_account(), query, limit)
    return await _find(client, query, limit)


async def _find(client: ProviderClient, query: str, limit: int) -> list[RawEmail]:
    listing = await client.get(f"{API}/messages", params={"q": query, "maxResults": limit})
    out: list[RawEmail] = []
    for item in (listing or {}).get("messages", []):
        msg = await client.get(f"{API}/messages/{item['id']}", params={"format": "full"})
        out.append(parse_message(msg))
    return out


# No folding: a long Message-ID that gets folded stops matching the thread it belongs to.
WIRE = SMTP.clone(max_line_length=0, cte_type="7bit")


def _raw(msg: EmailMessage) -> str:
    return base64.urlsafe_b64encode(msg.as_bytes(policy=WIRE)).decode().rstrip("=")


def _one_line(subject: str | None) -> str:
    """An encoded subject can hide line breaks, which a header can't have."""
    return " ".join((subject or "").replace("\x00", "").split())


async def _send_pasted(user_id: str, msg: EmailMessage, to: list[str]) -> dict[str, Any]:
    from ..db import SessionLocal
    from ..models import User
    from . import gmail_imap

    async with SessionLocal() as db:
        user = await db.get(User, user_id)
    return await gmail_imap.send(gmail_imap.saved_account(), (user and user.name) or "", msg, to)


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
    subj = _one_line(subject)
    msg["Subject"] = subj if subj.lower().startswith("re:") else f"Re: {subj}".strip()
    if in_reply_to:
        msg["In-Reply-To"] = in_reply_to
        msg["References"] = in_reply_to
    msg.set_content(body)
    client = await client_or_pasted(user_id, "gmail")
    if client is None:
        return await _send_pasted(user_id, msg, [to])
    payload: dict[str, Any] = {"raw": _raw(msg)}
    if thread_id:
        payload["threadId"] = thread_id
    return await client.post(f"{API}/messages/send", json=payload)


async def send_new(user_id: str, *, to: list[str], subject: str, body: str) -> dict[str, Any]:
    if get_settings().demo_mode:
        return {"id": "demo-sent", "demo": True}
    client = await client_or_pasted(user_id, "gmail")
    msg = EmailMessage()
    msg["Subject"] = _one_line(subject)
    msg.set_content(body)
    if client is None:
        return await _send_pasted(user_id, msg, to)
    # Investors go in Bcc so they don't see each other's addresses.
    me = None
    try:
        me = await my_address(user_id)
    except Exception:
        me = None
    msg["To"] = me or to[0]
    msg["Bcc"] = ", ".join(to)
    return await client.post(f"{API}/messages/send", json={"raw": _raw(msg)})


def valid_addresses(values: list[str]) -> list[str]:
    out = []
    for _, addr in getaddresses(values):
        if addr and re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", addr):
            out.append(addr.lower())
    return out
