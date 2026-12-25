"""Gmail with an address and an app password: IMAP to read, SMTP to send. No Google app review, no extra server.

Mail is opened read-only (EXAMINE and BODY.PEEK), so nothing is ever marked as read. The app password never
goes into an error or a log.
"""

from __future__ import annotations

import asyncio
import email
import email.header
import hashlib
import imaplib
import re
import smtplib
import time
from collections import OrderedDict
from collections.abc import Callable, Collection
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage, Message
from email.utils import format_datetime, formataddr
from typing import Any, TypeVar

import httpx

from ..config import get_settings
from .client import MayHaveGone, ProviderError, Rejected, Unreachable, unreachable
from .gmail import MOST_LISTED, WIRE, Batch, RawEmail, _strip_html, decode_text, is_known, recent_query, reply_address, sender_of, without_text

IMAP = ("imap.gmail.com", 993)
SMTP = ("smtp.gmail.com", 465)
SOCKET_TIMEOUT = 20
READ_TIMEOUT = 90
SEND_TIMEOUT = 90
# The text comes before the attachments, so the start of a message is enough.
MAX_MESSAGE_BYTES = 256 * 1024
MAX_RECIPIENTS = 100  # Google's limit for one message over SMTP
SENT_CHECKS = (0, 2, 4)  # seconds to wait before each look in Sent
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()

ADDRESS = re.compile(r"[!-?A-~]+@[A-Za-z0-9.-]+\.[A-Za-z0-9-]+")

T = TypeVar("T")

UNKNOWN = "The connection dropped while sending, so this email may or may not have gone out. Look in Sent in Gmail before you send it again."


@dataclass(frozen=True)
class Account:
    address: str
    password: str = field(repr=False)


def account(address: str, password: str) -> Account:
    """Check what the founder pasted before any of it leaves the computer."""
    address = address.strip()
    password = re.sub(r"\s", "", password)  # Google shows it in groups of four
    if not ADDRESS.fullmatch(address):
        raise Rejected("That isn't an email address.")
    if not re.fullmatch(r"[A-Za-z0-9]{16}", password):
        raise Rejected("That isn't an app password. It has 16 letters, and is not your Google password.")
    return Account(address.lower(), password)


def saved_account() -> Account:
    s = get_settings()
    return account(s.gmail_address or "", s.gmail_app_password or "")


def _why_refused(answer: str) -> ProviderError:
    answer = answer.lower()
    if "disabled" in answer or "not enabled" in answer:
        return Rejected("IMAP is off for this Google account. For a work account, ask your Google Workspace admin to turn it on.")
    if "web" in answer and "browser" in answer or "web login" in answer:
        return Rejected("Google wants to check it's you. Sign in to Gmail in your browser, then try again.")
    if "invalid credentials" in answer or "authenticationfailed" in answer or "not accepted" in answer or "application-specific" in answer:
        return Rejected("Google didn't accept this address and app password. Check the address, or make a new app password. Changing your Google password cancels the old ones.")
    return Unreachable("Gmail is turning down sign-ins right now. Try again in a few minutes.")


class _Imap:
    """One read-only session. `close` can be called from another thread to stop a session that hangs."""

    def __init__(self, acct: Account):
        self.acct = acct
        self.conn: imaplib.IMAP4_SSL | None = None

    def __enter__(self) -> imaplib.IMAP4_SSL:
        self.conn = conn = imaplib.IMAP4_SSL(*IMAP, ssl_context=httpx.create_ssl_context(), timeout=SOCKET_TIMEOUT)
        try:
            conn.login(self.acct.address, self.acct.password)
        except imaplib.IMAP4.abort:
            raise
        except imaplib.IMAP4.error as exc:
            raise _why_refused(str(exc)) from None
        return conn

    def __exit__(self, *_: Any) -> None:
        if self.conn:
            with suppress(Exception):
                self.conn.logout()

    def close(self) -> None:
        if self.conn:
            with suppress(Exception):
                self.conn.shutdown()


async def _session(acct: Account, work: Callable[[imaplib.IMAP4_SSL], T]) -> T:
    """Run blocking IMAP work in a thread, for at most READ_TIMEOUT seconds."""
    session = _Imap(acct)

    def run() -> T:
        with session as conn:
            return work(conn)

    try:
        return await asyncio.wait_for(asyncio.to_thread(run), READ_TIMEOUT)
    except (imaplib.IMAP4.error, OSError, TimeoutError):
        raise unreachable("Gmail") from None
    finally:
        session.close()


def _ok(answer: tuple[str, list[Any]]) -> list[Any]:
    status, data = answer
    if status != "OK":
        raise imaplib.IMAP4.error("refused")
    return data


# ---- Reading ----


def _decode(data: bytes, charset: str | None) -> str:
    """Text in whatever charset it claims, or the likeliest one when the claim is wrong."""
    return decode_text(data, charset, "utf-8")


def _words(value: str) -> str:
    """Decode =?utf-8?...?= words."""
    try:
        parts = email.header.decode_header(value)
    except (email.header.HeaderParseError, ValueError):
        return value
    text = "".join(p if isinstance(p, str) else _decode(p, c) for p, c in parts)
    return " ".join(text.replace("\x00", "").split())  # an encoded word can hide line breaks


def _headers(msg: Message) -> dict[str, str]:
    out: dict[str, str] = {}
    for name, value in msg.raw_items():
        text = str(value).encode("utf-8", "surrogateescape").decode("utf-8", "replace")
        out.setdefault(name.lower(), re.sub(r"\s*[\r\n]+\s*", " ", text).strip())
    return out


def _body(msg: Message) -> str:
    plain: list[str] = []
    htmls: list[str] = []
    files: list[str] = []
    kinds: set[str] = set()

    def walk(part: Message) -> None:
        kind = part.get_content_type()
        kinds.add(kind)
        if kind == "message/rfc822":
            files.append(_words(part.get_filename() or "another email"))
        elif part.is_multipart():
            for child in part.get_payload():
                walk(child)  # type: ignore[arg-type]
        elif part.get_content_disposition() == "attachment" or kind not in ("text/plain", "text/html"):
            files.append(_words(part.get_filename() or ""))
        else:
            data = part.get_payload(decode=True)
            if isinstance(data, bytes):
                (plain if kind == "text/plain" else htmls).append(_decode(data, part.get_content_charset()))

    with suppress(RecursionError):
        walk(msg)
    text = "\n".join(plain).strip()
    text = text or _strip_html("\n".join(htmls)) or without_text(files, "text/calendar" in kinds)
    return text.replace("\r\n", "\n").replace("\x00", "")


def parse(raw: bytes, message_id: int, thread_id: int | None, received: datetime | None) -> RawEmail:
    try:
        msg = email.message_from_bytes(raw)
        body = _body(msg)
    except RecursionError:  # thousands of parts inside each other. One email like that must not stop all the others
        msg = email.message_from_bytes(re.split(rb"\r?\n\r?\n", raw, maxsplit=1)[0])
        body = "FundaOS can't read this email. Open it in Gmail."
    headers = _headers(msg)
    name, addr = sender_of(headers.get("from"))
    return RawEmail(
        id=f"imap-{message_id:x}",  # the Gmail API uses the bare number, so the two never mix
        thread_id=f"{thread_id:x}" if thread_id is not None else None,
        message_id_header=headers.get("message-id", "")[:512] or None,
        from_name=_words(name)[:320] or None,
        from_email=addr.lower()[:320] or None,
        to=_words(headers.get("to", "")) or None,
        subject=_words(headers.get("subject", "")) or None,
        snippet=" ".join(body[:2000].split())[:200],
        body=body[:20000],
        received_at=received,
        labels=["INBOX"],
        reply_to=reply_address(headers.get("reply-to"), addr),
        cc=_words(headers.get("cc", "")) or None,
    )


# Mail doesn't change, so each one is downloaded once.
_CACHE: OrderedDict[tuple[str, int], RawEmail] = OrderedDict()
_CACHE_SIZE = 200


def _fetch_mail(
    conn: imaplib.IMAP4_SSL, acct: Account, query: str, limit: int, folder: str = "INBOX", known: Collection[str] = (), one: int | None = None
) -> Batch:
    """Mail that matches a Gmail search, or the `one` with Gmail's own number."""
    _ok(conn.select(folder, readonly=True))
    quoted = '"' + re.sub(r'(["\\])', r"\\\1", " ".join(query.split())) + '"'
    every = ((_ok(conn.uid("SEARCH", *(("X-GM-MSGID", str(one)) if one else ("X-GM-RAW", quoted))))[0]) or b"").split()
    uids = every[-(MOST_LISTED if known else limit) :]
    if not uids:
        return Batch()
    gm_ids: dict[bytes, int] = {}
    listed = [line for n in range(0, len(uids), 500) for line in _ok(conn.uid("FETCH", b",".join(uids[n : n + 500]).decode(), "(X-GM-MSGID)"))]
    for line in listed:
        text = line if isinstance(line, bytes) else b"".join(line or ())
        uid, gm = re.search(rb"UID (\d+)", text), re.search(rb"X-GM-MSGID (\d+)", text)
        if uid and gm:
            gm_ids[uid[1]] = int(gm[1])
    deadline = time.monotonic() + READ_TIMEOUT - 10
    out: list[RawEmail] = []
    seen: set[str] = set()
    news = [u for u in reversed(uids) if u in gm_ids and not is_known(f"imap-{gm_ids[u]:x}", known)]
    for uid in news[:limit]:
        gm_id = gm_ids[uid]
        key = (acct.address, gm_id)
        mail = _CACHE.get(key)  # another session can clear out the cache meanwhile
        if mail is None:
            if time.monotonic() > deadline:  # keep what arrived; the next sync gets the rest
                break
            data = _ok(conn.uid("FETCH", uid.decode(), f"(X-GM-THRID INTERNALDATE BODY.PEEK[]<0.{MAX_MESSAGE_BYTES}>)"))
            found = next((d for d in data if isinstance(d, tuple)), None)
            seen.add(f"imap-{gm_id:x}")
            if not found:  # moved or deleted a moment ago
                continue
            about = b" ".join(d if isinstance(d, bytes) else d[0] for d in data if d)
            thread = re.search(rb"X-GM-THRID (\d+)", about)
            when = imaplib.Internaldate2tuple(about)
            received = datetime.fromtimestamp(time.mktime(when), tz=timezone.utc) if when else None
            mail = parse(found[1], gm_id, int(thread[1]) if thread else None, received)
        _CACHE.pop(key, None)
        _CACHE[key] = mail
        seen.add(mail.id)
        out.append(mail)
    while len(_CACHE) > _CACHE_SIZE:
        with suppress(KeyError):
            _CACHE.popitem(last=False)
    batch = Batch(e for e in out if e.from_email != acct.address)
    batch.seen, batch.capped = frozenset(seen), bool(known) and len(every) > len(uids)
    batch.left = len(news) - len(seen) + (0 if known else len(every) - len(uids))
    return batch


async def list_recent(acct: Account, days: int, limit: int, known: Collection[str] = ()) -> Batch:
    return await _session(acct, lambda conn: _fetch_mail(conn, acct, recent_query(days), limit, known=known))


async def search(acct: Account, query: str, limit: int) -> list[RawEmail]:
    """Mail in any folder that matches a Gmail search, except what the founder sent."""
    return await _session(acct, lambda conn: _fetch_mail(conn, acct, query, limit, _folders(conn).get("\\all") or "INBOX"))


async def fetch(acct: Account, gmail_id: str) -> RawEmail | None:
    """One email in any folder, by the id Gmail's API would have for it."""
    if not re.fullmatch(r"[0-9a-f]{1,16}", gmail_id):
        return None
    found = await _session(acct, lambda conn: _fetch_mail(conn, acct, "", 1, _folders(conn).get("\\all") or "INBOX", one=int(gmail_id, 16)))
    return found[0] if found else None


async def check(acct: Account) -> None:
    """Raises Rejected, with the reason, when Google doesn't accept the address and app password."""
    await _session(acct, lambda conn: _ok(conn.select("INBOX", readonly=True)))


# ---- Sending ----

_SENT: OrderedDict[str, None] = OrderedDict()  # Message-IDs Gmail took since the server started
_send_lock = asyncio.Lock()


def _folders(conn: imaplib.IMAP4_SSL) -> dict[str, str]:
    """Gmail's own folders by what they are for, whatever language their names are in."""
    folders: dict[str, str] = {}
    for line in _ok(conn.list()):
        found = isinstance(line, bytes) and re.match(rb'\((.*?)\) (?:"[^"]*"|NIL) (.+)$', line)
        if found:
            for flag in found[1].decode("ascii", "replace").split():
                folders[flag.lower()] = found[2].decode("ascii", "replace")
    return folders


def _sent_folder(conn: imaplib.IMAP4_SSL) -> str | None:
    folders = _folders(conn)
    return folders.get("\\sent") or folders.get("\\all")


def _in_sent(conn: imaplib.IMAP4_SSL, message_id: str) -> bool | None:
    """Whether Gmail has this message. None when the folder is hidden from IMAP."""
    folder = _sent_folder(conn)
    if not folder:
        return None
    _ok(conn.select(folder, readonly=True))
    since = datetime.now(timezone.utc) - timedelta(days=2)
    day = f"{since.day}-{MONTHS[since.month - 1]}-{since.year}"
    return bool((_ok(conn.uid("SEARCH", "SINCE", day, "HEADER", "Message-ID", f'"{message_id}"'))[0] or b"").split())


class _Unknown(Exception):
    """The email was handed over, but Gmail's answer never came."""


class _Smtp:
    def __init__(self) -> None:
        self.conn: smtplib.SMTP_SSL | None = None
        self.handed_over = False
        self.stopped = False

    def close(self) -> None:
        self.stopped = True
        if self.conn:
            with suppress(Exception):
                self.conn.close()

    def send(self, acct: Account, to: list[str], data: bytes) -> None:
        try:
            self.conn = conn = smtplib.SMTP_SSL(*SMTP, context=httpx.create_ssl_context(), timeout=SOCKET_TIMEOUT)
            try:
                conn.login(acct.address, acct.password)
            except smtplib.SMTPAuthenticationError as exc:
                raise _why_refused(_text(exc.smtp_error)) from None
            self._expect(conn.mail(acct.address))
            for address in to:
                self._expect(conn.rcpt(address), address)
            self.handed_over = True  # before looking at `stopped`, so a send given up on is never a surprise
            if self.stopped:
                return
            conn.sock.settimeout(SEND_TIMEOUT)
            try:
                self._expect(conn.data(data))
            except smtplib.SMTPDataError as exc:
                raise ProviderError(f"Not sent. Gmail turned the email down ({exc.smtp_code}).") from None
        except (OSError, smtplib.SMTPException):
            if self.handed_over:
                raise _Unknown from None
            raise unreachable("Gmail") from None
        finally:
            self.close()

    @staticmethod
    def _expect(answer: tuple[int, bytes], address: str | None = None) -> None:
        code, text = answer
        if 200 <= code < 300:
            return
        why = _text(text)
        if "5.4.5" in why or "sending limit" in why.lower():
            raise ProviderError("Not sent. This Google account reached its sending limit for today.")
        if address:
            raise ProviderError(f"Not sent to anyone. Gmail doesn't accept the address {address}.")
        raise ProviderError(f"Not sent. Gmail turned the email down ({code}).")


def _text(value: bytes | str) -> str:
    return value.decode("utf-8", "replace") if isinstance(value, bytes) else str(value)


async def send(acct: Account, name: str, msg: EmailMessage, to: list[str]) -> dict[str, Any]:
    """Send once, even when the first try's answer was lost.

    The Message-ID comes from the content, so pressing Send again looks for the same email in Sent first.
    """
    if not to or len(to) > MAX_RECIPIENTS:
        raise ProviderError(f"Not sent. Gmail allows up to {MAX_RECIPIENTS} people on one email.")
    if not all(re.fullmatch(r"[!-;=?-~]+@[!-;=?-~]+", a) for a in to):
        raise ProviderError("Not sent. One of the addresses has a character Gmail can't send to.")
    content = "\0".join([acct.address, *sorted(to), str(msg["Subject"]), str(msg["In-Reply-To"]), msg.get_content()])
    message_id = f"<fundaos-{hashlib.sha256(content.encode('utf-8', 'replace')).hexdigest()[:40]}@{acct.address.rsplit('@', 1)[1]}>"
    msg["From"] = formataddr((" ".join(name.split()), acct.address))
    if "To" not in msg:
        msg["To"] = acct.address  # recipients are only told to the server, so they don't see each other
    msg["Date"] = format_datetime(datetime.now(timezone.utc))
    msg["Message-ID"] = message_id
    data = msg.as_bytes(policy=WIRE)

    async with _send_lock:
        if message_id in _SENT or await _session(acct, lambda conn: _in_sent(conn, message_id)):
            return {"id": message_id}
        smtp = _Smtp()
        try:
            await asyncio.wait_for(asyncio.to_thread(smtp.send, acct, to, data), SEND_TIMEOUT)
        except (_Unknown, TimeoutError):
            smtp.close()
            if not smtp.handed_over:
                raise unreachable("Gmail") from None
            if not await _arrived(acct, message_id):
                raise MayHaveGone(UNKNOWN) from None
        finally:
            smtp.close()
        _SENT[message_id] = None
        while len(_SENT) > 500:
            _SENT.popitem(last=False)
    return {"id": message_id}


async def _arrived(acct: Account, message_id: str) -> bool:
    for wait in SENT_CHECKS:
        await asyncio.sleep(wait)
        with suppress(ProviderError):
            if await _session(acct, lambda conn: _in_sent(conn, message_id)):
                return True
    return False
