"""Gmail and Google Calendar from pasted values, against stand-in servers. Never the real Google."""

import asyncio
import base64
import json
import logging
import time
from datetime import datetime, timedelta, timezone
from email import message_from_bytes, policy

import httpx
import pytest

from app.config import get_settings
from app.integrations import calendar, calendar_ics, gmail, gmail_imap, key_check
from app.integrations.client import NotConnected, ProviderClient, ProviderError, Rejected, Unreachable, connection_status
from tests import fakes
from tests.conftest import AUTH
from tests.fakes import ADDRESS, PASSWORD, Google, Mail


@pytest.fixture(scope="session")
def cert(tmp_path_factory):
    return fakes.certificate(tmp_path_factory.mktemp("cert"))


@pytest.fixture
def google(client, cert, monkeypatch):
    account = Google()
    servers = fakes.start(cert, account)
    monkeypatch.setenv("SSL_CERT_FILE", str(cert))
    monkeypatch.setattr(gmail_imap, "IMAP", ("localhost", servers["imap"].port))
    monkeypatch.setattr(gmail_imap, "SMTP", ("localhost", servers["smtp"].port))
    monkeypatch.setattr(gmail_imap, "SENT_CHECKS", (0, 0))
    monkeypatch.setattr(calendar_ics, "HOST", f"localhost:{servers['calendar'].port}")
    for cache in (gmail_imap._CACHE, gmail_imap._SENT, calendar_ics._cache):
        cache.clear()
    account.url = f"https://localhost:{servers['calendar'].port}/calendar/ical/ada%40lumenlabs.dev/private-s3cret/basic.ics"
    settings = get_settings()
    monkeypatch.setattr(settings, "demo_mode", False)
    monkeypatch.setattr(settings, "gmail_address", ADDRESS)
    monkeypatch.setattr(settings, "gmail_app_password", "abcd efgh ijkl mnop")
    monkeypatch.setattr(settings, "calendar_ics_url", account.url)
    yield account
    for server in servers.values():
        server.shutdown()
        server.server_close()


def mail(body: bytes, **headers: str) -> bytes:
    named = {"From": "Priya <priya@x.io>", "To": ADDRESS, "Subject": "Hi", "Message-ID": "<m1@x.io>"} | {k.replace("_", "-"): v for k, v in headers.items()}
    return "".join(f"{k}: {v}\r\n" for k, v in named.items()).encode() + b"\r\n" + body


# ---- Reading mail ----


async def test_reads_mail_without_changing_it(google):
    google.inbox = [
        Mail(mail(b"Old one"), 5),
        Mail(mail(b"It broke.\r\nHelp", From="=?utf-8?q?Priya_R=C3=A1man?= <Priya@X.io>", Subject="=?utf-8?b?RXhwb3J0IOKAkyBkb3du?=\r\n again"), 0x18F0A, 0x18F00),
    ]
    first, second = await gmail.list_recent("founder")
    assert first.id == "imap-18f0a" and first.thread_id == "18f00" and first.message_id_header == "<m1@x.io>"
    assert (first.from_name, first.from_email) == ("Priya Ráman", "priya@x.io")
    assert first.subject == "Export – down again"
    assert first.body == "It broke.\nHelp" and first.snippet == "It broke. Help"
    assert first.received_at == datetime(2026, 12, 21, 9, 30, tzinfo=timezone.utc)
    assert second.id == "imap-5"
    asked = " ".join(google.log)
    assert "EXAMINE INBOX" in asked and "SELECT" not in asked and "STORE" not in asked and "BODY[" not in asked

    before = len([c for c in google.log if "BODY.PEEK" in c])
    await gmail.list_recent("founder")
    assert len([c for c in google.log if "BODY.PEEK" in c]) == before  # downloaded once


HTML = b"<html><head><title>T</title><style>p{color:red}</style></head><body><!-- hidden > --><p>Caf\xe9 &amp; co</p><script>x()</script></body></html>"


@pytest.mark.parametrize(
    ("raw", "body"),
    [
        (mail(HTML, Content_Type="text/html; charset=iso-8859-1"), "Café & co"),
        (mail("Привет".encode("koi8-r"), Content_Type="text/plain; charset=koi8-r"), "Привет"),
        (mail("你好".encode("gb18030"), Content_Type="text/plain; charset=gb2312"), "你好"),
        (mail("naïve".encode(), Content_Type="text/plain; charset=made-up"), "naïve"),
        (mail(b"\x93quoted\x94", Content_Type="text/plain; charset=us-ascii"), "“quoted”"),
        (mail(b"bytes", Content_Type="text/plain; charset=hex"), "bytes"),
        (mail(b"SGVsbG8gd29ybGQgdGhpcyBpcyBjdX", Content_Type="text/plain", Content_Transfer_Encoding="base64"), None),
        (mail(b"--b\r\nContent-Type: text/plain\r\n\r\nReal\r\n--b\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename=a.txt\r\n\r\nAttached\r\n--b--", Content_Type="multipart/mixed; boundary=b"), "Real"),
        (mail(b"--b\r\nContent-Type: text/plain\r\n\r\n \r\n--b\r\nContent-Type: text/html\r\n\r\n<b>Only html</b>\r\n--b--", Content_Type="multipart/alternative; boundary=b"), "Only html"),
        (b"\xff\xfe garbage \x00 with no headers", None),
        (b"", ""),
    ],
)
def test_odd_mail(raw, body):
    parsed = gmail_imap.parse(raw, 1, None, None)
    assert body is None or parsed.body == body


def test_hostile_html_is_quick():
    started = time.monotonic()
    for piece in ("<script", "<style>", "<!--", "<", "</p", "<br ", "\n ", "&"):
        gmail._strip_html(piece * (256 * 1024 // len(piece)))
    assert time.monotonic() - started < 3


async def test_big_mail_is_cut(google):
    google.inbox = [Mail(mail(b"x" * 5_000_000), 9)]
    (only,) = await gmail.list_recent("founder")
    assert len(only.body) == 20000


async def test_mail_i_sent_myself_is_left_out(google):
    google.inbox = [Mail(mail(b"update", From=ADDRESS), 3)]
    assert await gmail.list_recent("founder") == []


@pytest.mark.parametrize(
    ("answer", "kind", "words"),
    [
        (None, Rejected, "didn't accept this address"),
        ("[ALERT] IMAP access is disabled for your domain. Please contact your domain administrator", Rejected, "Workspace admin"),
        ("[ALERT] Please log in via your web browser: https://support.google.com", Rejected, "browser"),
        ("[UNAVAILABLE] Temporary System Error", Unreachable, "few minutes"),
    ],
)
async def test_refused_sign_in_says_why(google, answer, kind, words):
    google.refuse_login = answer
    with pytest.raises(kind, match=words) as caught:
        await gmail_imap.check(gmail_imap.account(ADDRESS, PASSWORD if answer else "wrongwrongwrongw"))
    assert "wrongwrong" not in str(caught.value)


async def test_certificate_is_checked(google, monkeypatch):
    monkeypatch.delenv("SSL_CERT_FILE")
    with pytest.raises(Unreachable):
        await gmail.list_recent("founder")
    with pytest.raises(Unreachable):
        await gmail.send_new("founder", to=["a@vc.com"], subject="s", body="b")
    with pytest.raises(Unreachable):
        await calendar_ics.load(google.url)
    assert not google.log and not google.sent and not google.downloads


async def test_a_server_that_hangs_does_not_hold_up_the_app(google, monkeypatch):
    silent = await asyncio.start_server(lambda r, w: asyncio.sleep(30), "127.0.0.1", 0)
    monkeypatch.setattr(gmail_imap, "IMAP", silent.sockets[0].getsockname()[:2])
    monkeypatch.setattr(gmail_imap, "READ_TIMEOUT", 0.3)
    monkeypatch.setattr(gmail_imap, "SOCKET_TIMEOUT", 1)
    reading = asyncio.create_task(gmail.list_recent("founder"))
    started = time.monotonic()
    await asyncio.sleep(0.01)
    assert time.monotonic() - started < 0.2  # the event loop kept going
    with pytest.raises(Unreachable):
        await reading
    silent.close()


# ---- Sending ----

LONG_ID = f"<{'x' * 180}@mail.example.com>"


async def reply(body="Fixed – see you\n.\nAda"):
    return await gmail.send_reply("founder", to="priya@x.io", subject="Export – down", body=body, thread_id="18f00", in_reply_to=LONG_ID)


async def test_reply_lands_in_the_thread(client, google):
    client.patch("/me", headers=AUTH, json={"name": "Ada Lovelace"})
    await reply()
    (raw,) = google.sent
    assert f"In-Reply-To: {LONG_ID}\r\n".encode() in raw and f"References: {LONG_ID}\r\n".encode() in raw
    msg = message_from_bytes(raw, policy=policy.default)
    assert msg["Subject"] == "Re: Export – down" and msg["To"] == "priya@x.io"
    assert msg["From"].addresses[0].addr_spec == ADDRESS and msg["From"].addresses[0].display_name
    assert msg["Date"] and raw.isascii()
    assert msg.get_content().replace("\r\n", "\n").strip() == "Fixed – see you\n.\nAda"


async def test_investors_do_not_see_each_other(google):
    await gmail.send_new("founder", to=["a@vc.com", "b@vc.com"], subject="Update", body="Hi")
    assert google.envelopes[0][1] == ["a@vc.com", "b@vc.com"]
    assert b"vc.com" not in google.sent[0]


async def test_lost_answer_is_found_in_sent(google):
    google.lose = "answer"
    await reply()
    assert len(google.sent) == 1


async def test_lost_answer_is_never_silently_sent_twice(google):
    google.lose, google.refuse_login = "answer", None
    real = gmail_imap._in_sent
    looks = iter([False, None, None])
    gmail_imap._in_sent = lambda conn, message_id: next(looks)
    try:
        with pytest.raises(ProviderError, match="may or may not have gone out"):
            await reply()
    finally:
        gmail_imap._in_sent = real
    google.lose = None
    await reply()  # pressing Send again finds the first one
    assert len(google.sent) == 1


async def test_email_that_never_arrived_can_be_sent_again(google):
    google.lose = "email"
    with pytest.raises(ProviderError, match="may or may not"):
        await reply()
    google.lose = None
    await reply()
    assert len(google.sent) == 1


async def test_two_sends_at_once_send_one(google):
    await asyncio.gather(reply(), reply(), reply())
    assert len(google.sent) == 1
    await reply("Something else")
    assert len(google.sent) == 2


async def test_one_bad_investor_address_sends_to_nobody(google):
    google.refuse_address = "b@vc.com"
    with pytest.raises(ProviderError, match="Not sent to anyone.*b@vc.com"):
        await gmail.send_new("founder", to=["a@vc.com", "b@vc.com"], subject="Update", body="Hi")
    assert not google.sent


async def test_inbox_to_sent_through_the_api(client, google):
    google.inbox = [Mail(mail(b"Can you call me today? It is urgent"), 0xABC)]
    assert client.post("/inbox/sync", headers=AUTH).json()["added"] == 1
    assert client.post("/inbox/sync", headers=AUTH).json()["added"] == 0
    assert client.get("/inbox/imap-abc", headers=AUTH).json()["lane"] == "urgent"
    assert client.post("/inbox/imap-abc/send", headers=AUTH, json={"body": "Yes"}).json()["status"] == "sent"
    assert b"In-Reply-To: <m1@x.io>" in google.sent[0]


# ---- Which way is used ----


async def test_a_nango_connection_comes_first(google, monkeypatch):
    async def through_nango(user_id, provider):
        return ProviderClient(provider, "nango", connection_id="c")

    asked = []

    async def request(self, method, path, **kwargs):
        asked.append(path)
        return {}

    monkeypatch.setattr("app.integrations.client.get_client", through_nango)
    monkeypatch.setattr(ProviderClient, "request", request)
    await gmail.list_recent("founder")
    await calendar.today("founder")
    assert len(asked) == 2 and not google.log and not google.downloads


async def test_connected_from_pasted_values(google, monkeypatch):
    status = await connection_status("founder")
    assert status["gmail"] == {"connected": True, "via": "app password"}
    assert status["calendar"] == {"connected": True, "via": "iCal address"}
    monkeypatch.setattr(get_settings(), "auth_mode", "firebase")
    status = await connection_status("founder")  # a server with many founders never shares one inbox
    assert not status["gmail"]["connected"] and not status["calendar"]["connected"]
    with pytest.raises(NotConnected):
        await gmail.list_recent("founder")


# ---- Calendar ----

NEW_YORK = """BEGIN:VTIMEZONE
TZID:America/New_York
BEGIN:STANDARD
DTSTART:19701101T020000
TZOFFSETFROM:-0400
TZOFFSETTO:-0500
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700308T020000
TZOFFSETFROM:-0500
TZOFFSETTO:-0400
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
END:DAYLIGHT
END:VTIMEZONE"""


def ics(*events: str, zone: str = "America/New_York") -> bytes:
    blocks = "\n".join(f"BEGIN:VEVENT\n{e.strip()}\nEND:VEVENT" for e in events)
    text = f"BEGIN:VCALENDAR\nVERSION:2.0\nX-WR-CALNAME:{ADDRESS}\nX-WR-TIMEZONE:{zone}\n{NEW_YORK}\n{blocks}\nEND:VCALENDAR\n"
    return text.replace("\n", "\r\n").encode()


def day(events: bytes, *when: int, days: int = 1):
    start = datetime(*when, 5, tzinfo=timezone.utc)
    cal = calendar_ics.parse(events)
    cal.owner = ADDRESS
    return [e for e in map(calendar.parse_event, calendar_ics.between(cal, start, start + timedelta(days=days))) if e]


def test_one_meeting_looks_like_the_api_one():
    folded = """
UID:abc123@google.com
DTSTART:20261222T150000Z
DTEND:20261222T153000Z
SUMMARY:Renewal\\, with Priya
LOCATION:Room 4\\nFloor 2
X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij
ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN="Raman, Pr
 iya";X-NUM-GUESTS=0:mailto:Priya@X.io
ATTENDEE;CUTYPE=INDIVIDUAL;CN=ada@lumenlabs.dev;X-NUM-GUESTS=0:mailto:ada@lumenlabs.dev
ATTENDEE;CUTYPE=RESOURCE;CN=Room 4:mailto:c_1@resource.calendar.google.com
ATTENDEE;CN=sam@x.io:mailto:sam@x.io
BEGIN:VALARM
SUMMARY:not this
DTSTART:20200101T000000Z
END:VALARM"""
    assert day(ics(folded), 2026, 12, 22) == [
        {
            "id": "abc123",
            "title": "Renewal, with Priya",
            "start": "2026-12-22T10:00:00-05:00",
            "end": "2026-12-22T10:30:00-05:00",
            "location": "Room 4\nFloor 2",
            "attendees": [{"email": "priya@x.io", "name": "Raman, Priya"}, {"email": "sam@x.io", "name": None}],
            "link": "https://meet.google.com/abc-defg-hij",
        }
    ]


def test_letters_cut_by_line_folding():
    raw = ics("UID:a\nDTSTART:20261222T150000Z\nSUMMARY:Café").replace("é".encode(), "é".encode()[:1] + b"\r\n " + "é".encode()[1:])
    assert day(raw, 2026, 12, 22)[0]["title"] == "Café"


WEEKLY = """
UID:week@google.com
DTSTART;TZID=America/New_York:20261005T090000
DTEND;TZID=America/New_York:20261005T093000
RRULE:FREQ=WEEKLY;BYDAY=MO
EXDATE;TZID=America/New_York:20261116T090000
SUMMARY:Standup"""


def test_repeats_keep_their_hour_when_clocks_change():
    starts = [e["start"] for e in day(ics(WEEKLY), 2026, 10, 26, days=14)]
    assert starts == ["2026-10-26T09:00:00-04:00", "2026-11-02T09:00:00-05:00"]
    assert day(ics(WEEKLY), 2026, 10, 26)[0]["id"] == "week_20261026T130000Z"


def test_skipped_moved_and_cancelled_repeats():
    moved = "UID:week@google.com\nRECURRENCE-ID;TZID=America/New_York:20261123T090000\nDTSTART;TZID=America/New_York:20261124T140000\nDTEND;TZID=America/New_York:20261124T143000\nSUMMARY:Standup (moved)"
    cancelled = "UID:week@google.com\nRECURRENCE-ID:20261130T140000Z\nDTSTART:20261130T140000Z\nSTATUS:CANCELLED\nSUMMARY:Standup"
    events = ics(moved, WEEKLY, cancelled)
    assert day(events, 2026, 11, 16) == []  # skipped
    assert day(events, 2026, 11, 23) == []  # moved away
    assert [(e["title"], e["start"]) for e in day(events, 2026, 11, 24)] == [("Standup (moved)", "2026-11-24T14:00:00-05:00")]
    assert day(events, 2026, 11, 30) == []  # cancelled
    assert len(day(events, 2026, 12, 7)) == 1


@pytest.mark.parametrize(
    ("rule", "shows"),
    [
        ("FREQ=DAILY;COUNT=3", False),
        ("FREQ=DAILY;UNTIL=20261221T140000Z", False),
        ("FREQ=DAILY;UNTIL=20261222T140000Z", True),
        ("FREQ=DAILY;UNTIL=20261222", True),
        ("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH", False),
        ("FREQ=MONTHLY;BYDAY=4TU", True),
        ("FREQ=SECONDLY", False),
        ("nonsense", False),
    ],
)
def test_rules(rule, shows):
    event = f"UID:r\nDTSTART;TZID=America/New_York:20261215T090000\nDURATION:PT45M\nSUMMARY:R\nRRULE:{rule}"
    assert bool(day(ics(event), 2026, 12, 22)) is shows


def test_all_day_and_broken_entries_are_left_out():
    whole = "UID:d\nDTSTART;VALUE=DATE:20261222\nDTEND;VALUE=DATE:20261223\nSUMMARY:Holiday"
    broken = "UID:x\nDTSTART:whenever\nSUMMARY:Broken"
    overnight = "UID:o\nDTSTART:20261222T040000Z\nDTEND:20261222T060000Z\nSUMMARY:Overnight"
    assert [e["title"] for e in day(ics(whole, broken, overnight), 2026, 12, 22)] == ["Overnight"]


def test_a_zone_the_file_describes_itself():
    event = "UID:z\nDTSTART;TZID=Eastern Standard Time:20260701T090000\nSUMMARY:Outlook"
    raw = ics(event, zone="Europe/London").replace(b"TZID:America/New_York", b"TZID:Eastern Standard Time")
    assert day(raw, 2026, 7, 1)[0]["start"] == "2026-07-01T14:00:00+01:00"


def test_ids_are_safe_in_an_address():
    (event,) = day(ics("UID:04000/008 200?E#0\nDTSTART:20261222T150000Z"), 2026, 12, 22)
    assert event["id"].isalnum() and event["title"] == "(no title)"


async def test_calendar_today(google):
    now = datetime.now(timezone.utc)
    google.calendar = ics(f"UID:n\nDTSTART:{now:%Y%m%dT%H%M%SZ}\nDURATION:PT1H\nSUMMARY:Now")
    assert [e["title"] for e in await calendar.today("founder")] == ["Now"]
    await calendar.today("founder")
    assert google.downloads == 1


@pytest.mark.parametrize("status", [302, 404])
async def test_calendar_address_that_stopped_working(google, status):
    google.calendar_status = status
    with pytest.raises(Rejected) as caught:
        await calendar_ics.load(google.url)
    assert "s3cret" not in str(caught.value) and google.downloads == 1


async def test_calendar_that_is_not_one_or_is_too_big(google, monkeypatch):
    google.calendar = b"<html>"
    with pytest.raises(Rejected):
        await calendar_ics.load(google.url)
    monkeypatch.setattr(calendar_ics, "MAX_BYTES", 1000)
    google.calendar = b"x" * 5000
    with pytest.raises(ProviderError, match="too big"):
        await calendar_ics.load(google.url)


@pytest.mark.parametrize(
    "url",
    [
        "http://calendar.google.com/calendar/ical/a/private-1/basic.ics",
        "https://calendar.google.com.evil.io/calendar/ical/a/private-1/basic.ics",
        "https://me@calendar.google.com/calendar/ical/a/private-1/basic.ics",
        "https://calendar.google.com:444/calendar/ical/a/private-1/basic.ics",
        "https://127.0.0.1/calendar/ical/a/private-1/basic.ics",
        "https://calendar.google.com/calendar/u/0?cid=abc",
        "https://calendar.google.com/calendar/ical/a/public/basic.ics",
        "https://[",
        "",
    ],
)
def test_only_the_secret_google_address_is_accepted(url):
    with pytest.raises(Rejected):
        calendar_ics.check_address(url)


# ---- Checking what was pasted ----


def check(client, **values):
    answer = client.post("/connections/check", headers=AUTH, json={"values": values})
    assert answer.status_code == 200
    for value in values.values():
        assert not value or value not in answer.text
    return {k: v["status"] for k, v in answer.json()["results"].items()}


def test_check_before_saving(client, google, monkeypatch):
    google.calendar = ics()
    good = {"GMAIL_ADDRESS": ADDRESS, "GMAIL_APP_PASSWORD": "abcd efgh ijkl mnop", "CALENDAR_ICS_URL": google.url}
    assert check(client, **good) == {"GMAIL_APP_PASSWORD": "ok", "CALENDAR_ICS_URL": "ok"}
    assert check(client, GMAIL_ADDRESS="nope", GMAIL_APP_PASSWORD=PASSWORD) == {"GMAIL_ADDRESS": "rejected"}
    google.log.clear()
    assert check(client, GMAIL_APP_PASSWORD="my real password!") == {"GMAIL_APP_PASSWORD": "rejected"}
    assert not google.log  # an ordinary password never leaves the computer
    assert check(client, GMAIL_APP_PASSWORD="p" * 16) == {"GMAIL_APP_PASSWORD": "rejected"}
    monkeypatch.setattr(get_settings(), "gmail_address", None)
    monkeypatch.setattr(get_settings(), "gmail_app_password", None)
    assert check(client, GMAIL_APP_PASSWORD=PASSWORD) == {"GMAIL_ADDRESS": "rejected"}
    assert check(client, GMAIL_ADDRESS=ADDRESS) == {"GMAIL_APP_PASSWORD": "rejected"}
    assert client.post("/connections/check", headers=AUTH, json={"values": {"DATABASE_URL": "x"}}).status_code == 422


def test_offline_is_unchecked_not_wrong(client, google, monkeypatch):
    monkeypatch.setattr(gmail_imap, "IMAP", ("localhost", 1))
    monkeypatch.setitem(key_check.READS, "STRIPE_API_KEY", ("Stripe", "https://localhost:1/", ""))
    assert check(client, GMAIL_ADDRESS=ADDRESS, GMAIL_APP_PASSWORD=PASSWORD, STRIPE_API_KEY="rk_x") == {
        "GMAIL_APP_PASSWORD": "unchecked",
        "STRIPE_API_KEY": "unchecked",
    }


@pytest.mark.parametrize(("code", "status"), [(200, "ok"), (401, "rejected"), (403, "rejected"), (500, "unchecked")])
def test_other_keys_get_one_read(client, google, monkeypatch, code, status):
    google.calendar_status = code
    monkeypatch.setitem(key_check.READS, "STRIPE_API_KEY", ("Stripe", google.url, "More access."))
    assert check(client, STRIPE_API_KEY="rk_x") == {"STRIPE_API_KEY": status}
    assert google.downloads == 1


@pytest.mark.parametrize(
    ("name", "key", "scopes", "says"),
    [
        ("STRIPE_API_KEY", "sk_live_x", "", "move money"),
        ("STRIPE_API_KEY", "rk_live_x", "", ""),
        ("STRIPE_API_KEY", "sk_test_x", "", ""),
        ("GITHUB_TOKEN", "ghp_x", "read:org, repo, workflow", "(repo, workflow)"),
        ("GITHUB_TOKEN", "ghp_x", "read:org, read:user, user:email", ""),
        ("GITHUB_TOKEN", "github_pat_x", None, ""),
    ],
)
def test_a_key_that_can_do_more_than_read_says_so(client, google, monkeypatch, name, key, scopes, says):
    """With the same single read as before, and nothing written to find out."""
    seen = []

    class Client:
        def __init__(self, **_): ...
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_): ...
        async def get(self, url, headers):
            seen.append(url)
            return httpx.Response(200, headers={} if scopes is None else {"X-OAuth-Scopes": scopes})

    monkeypatch.setattr(key_check.httpx, "AsyncClient", Client)
    answer = client.post("/connections/check", headers=AUTH, json={"values": {name: key}})
    assert key not in answer.text and len(seen) == 1
    result = answer.json()["results"][name]
    assert result["status"] == "ok" and (says in result["warning"] if says else "warning" not in result)


def test_a_full_stripe_key_is_noticed_offline_too(client, google, monkeypatch):
    monkeypatch.setitem(key_check.READS, "STRIPE_API_KEY", ("Stripe", "https://localhost:1/", ""))
    result = client.post("/connections/check", headers=AUTH, json={"values": {"STRIPE_API_KEY": "sk_live_x"}}).json()["results"]["STRIPE_API_KEY"]
    assert result["status"] == "unchecked" and "move money" in result["warning"]


def test_the_sample_company_checks_nothing(client, google, monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_mode", True)
    assert check(client, GMAIL_ADDRESS=ADDRESS, GMAIL_APP_PASSWORD=PASSWORD) == {"GMAIL_ADDRESS": "unchecked", "GMAIL_APP_PASSWORD": "unchecked"}
    assert not google.log


async def test_the_calendar_address_is_never_logged(google, caplog):
    logging.getLogger("httpx").disabled = False
    with caplog.at_level(logging.INFO):
        google.calendar = ics()
        await calendar_ics.load(google.url)
    assert "s3cret" not in caplog.text
    assert PASSWORD not in repr(gmail_imap.account(ADDRESS, PASSWORD))


async def test_a_line_break_hidden_in_a_subject_can_be_replied_to(google):
    raw = b"From: Ann <ann@x.co>\r\nSubject: =?utf-8?q?Export=0ABcc=3A_x=40y=2Eco=00?=\r\n\r\nHi"
    subject = gmail_imap.parse(raw, 1, 2, None).subject
    assert subject == "Export Bcc: x@y.co"
    # Mail stored before that, or read through the Gmail API, still has it.
    await gmail.send_reply("founder", to="ann@x.co", subject="Export\nBcc: x@y.co", body="Fixed", thread_id=None, in_reply_to=None)
    sent = message_from_bytes(google.sent[-1], policy=policy.default)
    assert sent["Subject"] == "Re: Export Bcc: x@y.co" and sent["Bcc"] is None


def test_an_address_broken_over_two_lines_is_refused():
    with pytest.raises(Rejected):
        calendar_ics.check_address("https://calendar.google.com/calendar/ical/a%40b.co/private-abc\ndef/basic.ics")


@pytest.mark.parametrize(
    ("header", "goes_to"),
    [
        ("Support <help@acme.co>", "help@acme.co"),
        ("ADA@b.co", None),
        ("not an address", None),
        ("a@x.co, b@x.co", None),
        (None, None),
    ],
)
def test_reply_address(header, goes_to):
    assert gmail.reply_address(header, "ada@b.co") == goes_to


# ---- Mail that is broken on purpose, or by accident


@pytest.mark.parametrize(
    ("header", "name", "address"),
    [
        ("ceo@bank.com <someone@else.co>", "ceo@bank.com", "someone@else.co"),
        ("Acme, Inc. <hi@acme.co>", "Acme, Inc.", "hi@acme.co"),
        ("Bob [Sales] <bob@acme.co>", "Bob [Sales]", "bob@acme.co"),
        ('"x <ceo@bank.com>" <someone@else.co>', "x <ceo@bank.com>", "someone@else.co"),
        ("Ann <ann@x.co>, Bob <bob@x.co>", "Ann", "ann@x.co"),
        ("not an address", "", ""),
        ("(" * 100_000, "", ""),
        ("(" * 900 + "<a@x.co> <b@x.co>", "", "b@x.co"),
        (None, "", ""),
    ],
)
def test_the_sender_is_the_address_in_brackets(header, name, address):
    found = gmail.sender_of(header)
    assert found[1] == address and (not address or not name or found[0] == name)


def test_replies_go_to_the_address_in_brackets():
    assert gmail.reply_address("ann@x.co <bob@y.co>", "forms@z.co") == "bob@y.co"
    assert gmail.reply_address("bob@y.co, bob@y.co", "forms@z.co") == "bob@y.co"
    assert gmail.reply_address("a@x.co, Bob <b@x.co>", "forms@z.co") is None
    assert gmail.reply_address("(" * 100_000, "forms@z.co") is None


FROM = b"From: Eve <eve@x.co>\r\n"


@pytest.mark.parametrize(
    "broken",
    [
        FROM + b"".join(b"Content-Type: multipart/mixed; boundary=%d\r\n\r\n--%d\r\n" % (n, n) for n in range(3000)),
        FROM + b"Content-Type: message/rfc822\r\n\r\n" * 3000,
        FROM + b"Subject: =?utf-7?q?+2D0-?=\r\nContent-Type: text/plain; charset=utf-7\r\n\r\n+2D0-",
        FROM + b"Content-Type: text/plain; charset=unicode_escape\r\n\r\n\\ud83d hello",
        b"From: " + b"(" * 200_000 + b"\r\n\r\nHi",
    ],
    ids=["nested parts", "nested mails", "half an emoji", "escaped half an emoji", "nested comment"],
)
async def test_one_broken_email_never_stops_the_others(client, google, broken):
    google.inbox = [Mail(mail(b"It is urgent"), 0xD00, when=datetime.now(timezone.utc).strftime("%d-%b-%Y %H:%M:%S +0000")), Mail(broken, 0xD01)]
    try:
        assert client.post("/inbox/sync", headers=AUTH).json()["added"] == 2
        assert client.get("/inbox/imap-d01", headers=AUTH).status_code == 200
        assert client.get("/inbox/imap-d00", headers=AUTH).json()["lane"] == "urgent"
    finally:
        await forget("imap-d")


async def forget(prefix):
    from sqlalchemy import delete

    from app.db import SessionLocal
    from app.models import Email

    async with SessionLocal() as db:
        await db.execute(delete(Email).where(Email.id.startswith(prefix)))
        await db.commit()


@pytest.mark.parametrize(
    ("kind", "body"),
    [
        ("application/pdf\r\nContent-Disposition: attachment; filename=contract.pdf", "Attached: contract.pdf"),
        ("text/calendar; method=REQUEST", "Calendar invite"),
        ("message/rfc822", "Attached: another email"),
    ],
)
def test_an_email_without_text_says_what_it_holds(kind, body):
    assert gmail_imap.parse(FROM + f"Content-Type: {kind}\r\n\r\nX: y\r\n\r\nz".encode(), 1, None, None).body == body


async def test_a_busy_weekend_is_read_to_the_end(client, google):
    when = datetime.now(timezone.utc).strftime("%d-%b-%Y %H:%M:%S +0000")
    google.inbox = [Mail(mail(b"Checkout is down"), 0xE00, when=when)] + [Mail(mail(b"Hello"), 0xE00 + n, when=when) for n in range(1, 100)]
    try:
        assert client.post("/inbox/sync", headers=AUTH).json()["added"] == 100
        assert client.get("/inbox/imap-e00", headers=AUTH).json()["lane"] == "urgent"
        google.log.clear()
        assert client.post("/inbox/sync", headers=AUTH).json()["added"] == 0
        assert not [c for c in google.log if "BODY.PEEK" in c]
    finally:
        await forget("imap-e")


# ---- The Gmail API


def b64(text: bytes) -> str:
    return base64.urlsafe_b64encode(text).decode()


def part(kind, text=b"", **kw):
    return {"mimeType": kind, "body": {"data": b64(text)}, **kw}


@pytest.mark.parametrize(
    ("payload", "body"),
    [
        ({"mimeType": "multipart/alternative", "parts": [part("text/plain", b" \r\n"), part("text/html", b"<p>The site is down</p>")]}, "The site is down"),
        ({"mimeType": "multipart/mixed", "parts": [part("text/plain", b"See the log"), part("text/plain", b"LOG", filename="a.log")]}, "See the log"),
        ({"mimeType": "multipart/mixed", "parts": [{"mimeType": "application/pdf", "filename": "contract.pdf", "body": {"attachmentId": "x"}}]}, "Attached: contract.pdf"),
        (part("text/plain", "café".encode("latin-1"), headers=[{"name": "Content-Type", "value": 'text/plain; charset="iso-8859-1"'}]), "café"),
        (part("text/plain", "café".encode(), headers=[{"name": "Content-Type", "value": "text/plain; charset=iso-8859-1"}]), "café"),
    ],
)
def test_odd_mail_through_the_api(payload, body):
    assert gmail.parse_message({"id": "1", "payload": payload}).body == body


class GmailAPI:
    """Enough of the Gmail API to send with. `lose` drops the answer: "answer" after taking the email, "email" before."""

    def __init__(self):
        self.sent, self.lose, self.down, self.asked = [], None, False, []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.removeprefix("/gmail/v1/users/me")
        self.asked.append(path)
        if self.down:
            raise httpx.ConnectError("offline")
        if path == "/messages/send":
            sent = json.loads(request.content)
            if self.lose == "refuse":
                return httpx.Response(400, json={"error": "Invalid To header"})
            if self.lose != "email":
                raw = message_from_bytes(base64.urlsafe_b64decode(sent["raw"] + "=="), policy=policy.default)
                self.sent.append({"id": f"s{len(self.sent)}", "threadId": sent.get("threadId", "new"), "labelIds": ["SENT"], "raw": raw, "payload": {"headers": [{"name": k, "value": v} for k, v in raw.items()]}})
            if self.lose == "bad gateway":
                return httpx.Response(502)
            if self.lose:
                raise httpx.ReadTimeout("slow")
            return httpx.Response(200, json={"id": self.sent[-1]["id"]})
        rows = [{k: v for k, v in m.items() if k != "raw"} for m in self.sent]
        if path == "/profile":
            return httpx.Response(200, json={"emailAddress": ADDRESS})
        if path.startswith("/threads/"):
            rows = [m for m in rows if m["threadId"] == path.split("/")[2]]
            return httpx.Response(200, json={"messages": rows}) if rows else httpx.Response(404)
        if path == "/messages":
            return httpx.Response(200, json={"messages": rows})
        return httpx.Response(200, json=next(m for m in rows if m["id"] == path.split("/")[2]))


@pytest.fixture
def gmail_api(monkeypatch):
    api = GmailAPI()
    real = httpx.AsyncClient

    async def signed_in(user_id, provider):
        return ProviderClient(provider, "signin", token="t", user_id=user_id)

    monkeypatch.setattr("app.integrations.client.get_client", signed_in)
    monkeypatch.setattr(gmail, "get_client", signed_in)
    monkeypatch.setattr("app.integrations.client.httpx.AsyncClient", lambda **kw: real(**kw, transport=httpx.MockTransport(api)))
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    monkeypatch.setattr(gmail_imap, "SENT_CHECKS", (0, 0))
    return api


@pytest.mark.parametrize("lost", ["answer", "bad gateway"])
async def test_an_answer_lost_by_the_api_never_sends_twice(gmail_api, lost):
    gmail_api.lose = lost
    await reply()
    await gmail.send_new("founder", to=["a@vc.com", "b@vc.com"], subject="Update", body="Hi")
    gmail_api.lose = None
    await reply()
    await gmail.send_new("founder", to=["b@vc.com", "a@vc.com"], subject="Update", body="Hi")
    assert len(gmail_api.sent) == 2
    await reply("Something else")
    assert len(gmail_api.sent) == 3


async def test_the_api_says_when_an_email_may_have_gone(gmail_api):
    gmail_api.lose = "email"
    with pytest.raises(ProviderError, match="may or may not have gone out"):
        await reply()
    gmail_api.lose = "refuse"
    with pytest.raises(ProviderError, match=r"^Not sent\. Gmail turned the email down \(400\)\.$"):
        await reply()
    gmail_api.down = True
    with pytest.raises(Unreachable):
        await reply()
    assert not gmail_api.sent


async def test_investors_never_see_each_other_through_the_api(gmail_api):
    await gmail.send_new("founder", to=["a@vc.com", "b@vc.com"], subject="Update", body="Hi")
    assert gmail_api.sent[0]["raw"]["To"] == ADDRESS and gmail_api.sent[0]["raw"]["Bcc"] == "a@vc.com, b@vc.com"
    gmail_api.sent.clear()
    gmail_api.down = True
    with pytest.raises(ProviderError):
        await gmail.send_new("founder", to=["a@vc.com", "b@vc.com"], subject="Update", body="Hi")
    assert "/messages/send" not in gmail_api.asked[-1]


async def test_no_address_means_no_update_rather_than_a_shown_one(gmail_api, monkeypatch):
    async def nobody(_):
        return None

    monkeypatch.setattr(gmail, "my_address", nobody)
    with pytest.raises(ProviderError, match="Not sent"):
        await gmail.send_new("founder", to=["a@vc.com", "b@vc.com"], subject="Update", body="Hi")
    assert not gmail_api.sent


async def test_a_line_break_in_the_message_id_can_be_replied_to(gmail_api):
    await gmail.send_reply("founder", to="ann@x.co", subject="Hi", body="Hi", thread_id=None, in_reply_to="<a@x.co>\r\nBcc: x@y.co")
    assert gmail_api.sent[0]["raw"]["Bcc"] is None


async def test_one_email_is_found_by_its_id_whichever_way_it_was_read(google, monkeypatch):
    google.inbox = [Mail(mail(b"Old one"), 5), Mail(mail(b"Count me in", From="Grace <grace@angel.co>"), 0x18F0A)]
    for email_id in ("imap-18f0a", "18f0a"):
        assert (await gmail.fetch("founder", email_id)).body == "Count me in"
    assert await gmail.fetch("founder", "imap-ffff") is None
    assert await gmail.fetch("founder", 'imap-1" OR ALL') is None and "OR ALL" not in " ".join(google.log)

    async def signed_in(user_id, provider):
        return ProviderClient(provider, "signin", token="t", user_id=user_id)

    async def request(self, method, path, **_):
        if not path.endswith("/messages/18f0a"):
            raise ProviderError(f"gmail GET {path} failed (404): gone")
        return {"id": "18f0a", "payload": {"headers": [{"name": "From", "value": "Grace <grace@angel.co>"}, {"name": "Subject", "value": "In"}]}}

    monkeypatch.setattr("app.integrations.client.get_client", signed_in)
    monkeypatch.setattr(ProviderClient, "request", request)
    assert (await gmail.fetch("founder", "imap-18f0a")).from_email == "grace@angel.co"
    assert await gmail.fetch("founder", "gone") is None
