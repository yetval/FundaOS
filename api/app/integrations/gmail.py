from __future__ import annotations

import asyncio
import base64
import hashlib
import html
import logging
import re
from collections.abc import Collection, Iterator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from datetime import datetime, timezone
from email.message import EmailMessage
from email.policy import SMTP
from email.utils import getaddresses, parseaddr, parsedate_to_datetime
from typing import Any

import httpx

from ..config import get_settings
from .client import MayHaveGone, NotConnected, ProviderClient, ProviderError, Rejected, client_or_pasted, get_client, unreachable

API = "/gmail/v1/users/me"
log = logging.getLogger("uvicorn.error")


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
    cc: str | None = None


def decode_text(data: bytes, *charsets: str | None) -> str:
    """Text in the first of these charsets that fits, or the likeliest one when none does."""
    for charset in charsets:
        charset = (charset or "utf-8").lower().strip("'\" ")
        charset = {"gb2312": "gb18030", "us-ascii": "utf-8", "iso-8859-1": "cp1252"}.get(charset, charset)
        with suppress(LookupError, ValueError):
            # Some charsets can spell half a character, which the database can't store.
            return data.decode(charset).encode("utf-8", "replace").decode()
    return data.decode("cp1252", errors="replace")


def _part_text(part: dict[str, Any], data: str) -> str:
    named = next((h["value"] for h in part.get("headers") or [] if h["name"].lower() == "content-type"), "")
    charset = re.search(r"charset=\"?([\w.:-]+)", named, re.I)
    return decode_text(base64.urlsafe_b64decode((data + "=" * (-len(data) % 4)).encode()), "utf-8", charset and charset[1])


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


def without_text(files: list[str], invite: bool) -> str:
    """What stands in for the body of an email that has none, so it doesn't open as a blank page."""
    lines = ["Calendar invite"] if invite else []
    if names := [" ".join(f.split())[:200] for f in files if f.strip()][:20]:
        lines.append(f"Attached: {', '.join(names)}")
    return "\n".join(lines)


def _extract_body(payload: dict[str, Any]) -> str:
    plain: list[str] = []
    htmls: list[str] = []
    files: list[str] = []
    kinds: set[str] = set()

    def walk(part: dict[str, Any]) -> None:
        mime = part.get("mimeType", "")
        data = (part.get("body") or {}).get("data")
        kinds.add(mime)
        if part.get("filename"):
            files.append(part["filename"])
        elif data and mime == "text/plain":
            plain.append(_part_text(part, data))
        elif data and mime == "text/html":
            htmls.append(_part_text(part, data))
        for child in part.get("parts") or []:
            walk(child)

    walk(payload)
    # Some senders put an empty plain part next to the real text.
    return "\n".join(plain).strip() or _strip_html("\n".join(htmls)) or without_text(files, "text/calendar" in kinds)


HEADER_CHARS = 2000  # an address line longer than this isn't from a person, and parsing it can take the app down
_BRACKETED = re.compile(r"<([^<>\s]+@[^<>\s]+)>")


def sender_of(header: str | None) -> tuple[str, str]:
    """Name and address of a From line. The address is the one in angle brackets, like in Gmail.

    Python's parser reads ceo@bank.com <someone@else.co> as mail from the CEO, and gives up on Acme, Inc. <hi@acme.co>.
    """
    header = " ".join((header or "").split())[:HEADER_CHARS]
    bracketed = _BRACKETED.findall(header)
    try:
        name, addr = parseaddr(header)
        if not addr and len(bracketed) > 1:
            # Newer versions of Python give up on a line with two senders. The first one is who it's from.
            name, addr = next(((n, a) for n, a in getaddresses([header]) if a in bracketed), ("", ""))
    except RecursionError:
        name, addr = "", ""
    if bracketed and addr not in bracketed:
        addr = bracketed[-1]
        name = header[: header.rfind(f"<{addr}>")].strip(' "')
    return name, addr if "@" in addr else ""


def reply_address(header: str | None, sender: str) -> str | None:
    """Where the sender asked for replies to go, when that is one other address."""
    header = " ".join((header or "").split())[:HEADER_CHARS]
    one = re.fullmatch(r"[^<>,;\"]*(<[^<>]+>)", header)  # the name can be an address too, and is not where mail goes
    try:
        found = valid_addresses([addr for _, addr in getaddresses([one[1] if one else header])])
    except RecursionError:
        return None
    found = list(dict.fromkeys(found))
    return found[0] if len(found) == 1 and len(found[0]) <= 320 and found[0].lower() != sender.lower() else None


def mailbox(address: str | None) -> str:
    """An address the way Gmail tells mailboxes apart, so a.da+x@googlemail.com is ada@gmail.com. Only for comparing."""
    name, _, domain = (address or "").strip().lower().rpartition("@")
    if domain not in ("gmail.com", "googlemail.com"):
        return f"{name}@{domain}" if name else ""
    return f"{name.partition('+')[0].replace('.', '')}@gmail.com"


def parse_message(msg: dict[str, Any]) -> RawEmail:
    payload = msg.get("payload") or {}
    headers = {h["name"].lower(): h["value"] for h in payload.get("headers", [])}
    name, addr = sender_of(headers.get("from"))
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
        cc=headers.get("cc"),
    )


async def my_address(user_id: str) -> str | None:
    client = await get_client(user_id, "gmail")
    profile = await client.get(f"{API}/profile")
    return (profile or {}).get("emailAddress")


BATCH = 40
LISTED = 500  # as many as Gmail lists at once
MOST_LISTED = 2000  # after a long break. Mail before these is left out, and the app says so


class Batch(list[RawEmail]):
    """Some of the new mail, and what is known about the rest of it."""

    seen: frozenset[str] = frozenset()  # looked at, whether or not it is in here
    left: int = 0  # new, and for the next call
    capped: bool = False  # there was more than MOST_LISTED


async def list_recent(user_id: str, days: int = 7, limit: int = BATCH, known: Collection[str] = ()) -> list[RawEmail]:
    """The newest inbox mail that isn't in `known`. More than `limit` is left for the next call."""
    if get_settings().demo_mode:
        from .demo import demo_emails

        return demo_emails(user_id)
    client = await client_or_pasted(user_id, "gmail")
    if client is None:
        from . import gmail_imap

        return await gmail_imap.list_recent(gmail_imap.saved_account(), days, limit, known)
    return await _find(client, recent_query(days), limit, known)


def recent_query(days: int) -> str:
    return f"newer_than:{int(days)}d in:inbox -from:me -category:promotions -category:social"


def same_mail(email_id: str) -> str:
    """The id the same email has when it is read the other way: with an app password, or through the Gmail API."""
    return email_id.removeprefix("imap-") if email_id.startswith("imap-") else f"imap-{email_id}"


def is_known(email_id: str, known: Collection[str]) -> bool:
    return email_id in known or same_mail(email_id) in known


async def search(user_id: str, query: str, limit: int = 60) -> list[RawEmail]:
    """Mail anywhere in the account that matches a Gmail search, newest first. Nothing is added to the inbox."""
    if get_settings().demo_mode:
        from .demo import demo_investor_mail

        return demo_investor_mail(user_id)
    client = await client_or_pasted(user_id, "gmail")
    if client is None:
        from . import gmail_imap

        return await gmail_imap.search(gmail_imap.saved_account(), query, limit)
    return await _find(client, query, limit)


async def fetch(user_id: str, email_id: str) -> RawEmail | None:
    """One email by its id, wherever in the account it is. None when it was deleted."""
    if get_settings().demo_mode:
        from .demo import demo_investor_mail

        return next((m for m in demo_investor_mail(user_id) if m.id == email_id), None)
    client = await client_or_pasted(user_id, "gmail")
    if client is None:
        from . import gmail_imap

        return await gmail_imap.fetch(gmail_imap.saved_account(), email_id.removeprefix("imap-"))
    try:
        return parse_message(await client.get(f"{API}/messages/{email_id.removeprefix('imap-')}", params={"format": "full"}))
    except ProviderError as exc:
        if _status(exc) in (400, 404):  # deleted, or never Gmail's
            return None
        raise


async def _find(client: ProviderClient, query: str, limit: int, known: Collection[str] = ()) -> Batch:
    ids: list[str] = []
    page: str | None = None
    out = Batch()
    while True:
        params = {"q": query, "maxResults": LISTED if known else limit} | ({"pageToken": page} if page else {})
        listing = await client.get(f"{API}/messages", params=params) or {}
        ids += [m["id"] for m in listing.get("messages", [])]
        page = listing.get("nextPageToken")
        if not page or not known or len(ids) >= MOST_LISTED:
            break
    out.capped = bool(page and known)
    news = [i for i in ids if not is_known(i, known)]
    # With nothing here yet only the first ones were listed, so there can be more.
    out.left = max(0, len(news) - limit) or int(bool(page) and not known)
    out.seen = frozenset(news[:limit])
    for id in news[:limit]:
        try:
            msg = await client.get(f"{API}/messages/{id}", params={"format": "full"})
        except ProviderError as exc:
            if _status(exc) == 404:  # deleted a moment ago
                continue
            raise
        out.append(parse_message(msg))
    return out


# No folding: a long Message-ID that gets folded stops matching the thread it belongs to.
WIRE = SMTP.clone(max_line_length=0, cte_type="7bit")


def _raw(msg: EmailMessage) -> str:
    return base64.urlsafe_b64encode(msg.as_bytes(policy=WIRE)).decode().rstrip("=")


def _one_line(subject: str | None) -> str:
    """An encoded subject can hide line breaks, which a header can't have."""
    return " ".join((subject or "").replace("\x00", "").split())


def _status(exc: Exception) -> int:
    """The HTTP status in a ProviderClient's error, or 0."""
    found = re.search(r" failed \((\d{3})\)", str(exc))
    return int(found[1]) if found else 0


def _may_have_gone(exc: Exception) -> bool:
    """Whether Gmail may have taken an email although no good answer came."""
    if status := _status(exc):
        return status >= 500
    if isinstance(exc, Rejected):
        return False
    cause = exc if isinstance(exc, httpx.HTTPError) else exc.__context__
    return isinstance(cause, httpx.HTTPError) and not isinstance(cause, (httpx.ConnectError, httpx.ConnectTimeout))


MARK = "X-FundaOS-ID"


async def _in_sent(client: ProviderClient, mark: str, thread_id: str | None) -> bool:
    """Whether Gmail already sent the email with this mark. Looks in its thread, or at the last ones sent."""
    params = {"format": "metadata", "metadataHeaders": MARK}
    if thread_id:
        try:
            found = (await client.get(f"{API}/threads/{thread_id}", params=params) or {}).get("messages") or []
        except ProviderError as exc:
            if _status(exc) != 404:
                raise
            found = []  # the thread was deleted, and a reply in it would be gone too
    else:
        newest = await client.get(f"{API}/messages", params={"labelIds": "SENT", "maxResults": 10})
        ids = [m["id"] for m in (newest or {}).get("messages") or []]
        found = await asyncio.gather(*(client.get(f"{API}/messages/{i}", params=params) for i in ids))
    return any(
        h["name"].lower() == MARK.lower() and h["value"] == mark
        for m in found
        if m and "SENT" in (m.get("labelIds") or [])
        for h in (m.get("payload") or {}).get("headers") or []
    )


async def _send_api(client: ProviderClient, msg: EmailMessage, to: list[str], thread_id: str | None) -> dict[str, Any]:
    """Send once through the Gmail API, even when the first try's answer was lost. See gmail_imap.send."""
    from . import gmail_imap

    content = "\0".join([*sorted(to), str(msg["Subject"]), str(msg["In-Reply-To"]), msg.get_content()])
    mark = hashlib.sha256(content.encode("utf-8", "replace")).hexdigest()[:40]
    msg[MARK] = mark
    payload = {"raw": _raw(msg)} | ({"threadId": thread_id} if thread_id else {})
    async with gmail_imap._send_lock:
        try:
            if await _in_sent(client, mark, thread_id):
                return {"id": mark}
        except httpx.HTTPError:
            raise unreachable("Gmail") from None
        try:
            return await client.post(f"{API}/messages/send", json=payload)
        except (ProviderError, httpx.HTTPError) as exc:
            if not _may_have_gone(exc):
                if isinstance(exc, httpx.HTTPError):
                    raise unreachable("Gmail") from None
                if status := _status(exc):
                    raise ProviderError(f"Not sent. Gmail turned the email down ({status}).") from None
                raise
        for wait in gmail_imap.SENT_CHECKS:
            await asyncio.sleep(wait)
            with suppress(ProviderError, httpx.HTTPError):
                if await _in_sent(client, mark, thread_id):
                    return {"id": mark}
        raise MayHaveGone(gmail_imap.UNKNOWN)


async def _send_pasted(user_id: str, msg: EmailMessage, to: list[str]) -> dict[str, Any]:
    from ..db import SessionLocal
    from ..models import User
    from . import gmail_imap

    async with SessionLocal() as db:
        user = await db.get(User, user_id)
    return await gmail_imap.send(gmail_imap.saved_account(), (user and user.name) or "", msg, to)


@contextmanager
def _nothing_sent_yet() -> Iterator[None]:
    """An error nobody planned for, before Gmail was given anything, is a no. Later on it would mean that nobody knows."""
    try:
        yield
    except (ProviderError, NotConnected):
        raise
    except httpx.HTTPError:
        raise unreachable("Gmail") from None
    except Exception as exc:
        log.exception("an email couldn't be put together")
        raise ProviderError("Not sent. FundaOS couldn't put this email together. Look for unusual characters in the text or the address.") from exc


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
    with _nothing_sent_yet():
        msg = EmailMessage()
        msg["To"] = to
        subj = _one_line(subject)
        msg["Subject"] = subj if subj.lower().startswith("re:") else f"Re: {subj}".strip()
        if in_reply_to := _one_line(in_reply_to):
            msg["In-Reply-To"] = in_reply_to
            msg["References"] = in_reply_to
        msg.set_content(body)
        client = await client_or_pasted(user_id, "gmail")
    if client is None:
        return await _send_pasted(user_id, msg, [to])
    return await _send_api(client, msg, [to], thread_id)


async def send_new(user_id: str, *, to: list[str], subject: str, body: str) -> dict[str, Any]:
    if get_settings().demo_mode:
        return {"id": "demo-sent", "demo": True}
    with _nothing_sent_yet():
        client = await client_or_pasted(user_id, "gmail")
        msg = EmailMessage()
        msg["Subject"] = _one_line(subject)
        msg.set_content(body)
        if client is not None:
            # Investors go in Bcc so they don't see each other's addresses.
            me = await my_address(user_id)
            if not me:
                raise ProviderError("Not sent. Gmail didn't say which address this account has.")
            msg["To"] = me
            msg["Bcc"] = ", ".join(to)
    if client is None:
        return await _send_pasted(user_id, msg, to)
    return await _send_api(client, msg, to, None)


def valid_addresses(values: list[str]) -> list[str]:
    out = []
    for _, addr in getaddresses(values):
        if addr and re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", addr):
            out.append(addr.lower())
    return out
