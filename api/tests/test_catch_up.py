"""Mail after a break: all of it arrives, however long the app was closed, and what doesn't is said."""

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, func, select

from app import worker
from app.agent import llm
from app.config import get_settings
from app.db import SessionLocal
from app.integrations import gmail, gmail_imap
from app.integrations.client import ProviderError
from app.models import Email, User
from app.services import inbox

from .conftest import AUTH
from .fakes import Mail
from .test_google import cert, google, mail  # noqa: F401  (fixtures)

NOW = datetime.now(timezone.utc)


def ago(**kw) -> datetime:
    return NOW - timedelta(**kw)


def letter(n: int, body: bytes = b"Can you help?", **kw) -> Mail:
    return Mail(mail(body), 0xF000 + n, thread=0xF000 + n, when=ago(**kw).strftime("%d-%b-%Y %H:%M:%S +0000"))


@pytest.fixture
async def mailbox(client, google, monkeypatch):  # noqa: F811
    """Gmail with dates that count, and a founder who had everything at `since`."""
    client.get("/me", headers=AUTH)
    google.by_date = True

    async def newest(db, _):  # the other tests leave mail behind
        return (await db.execute(select(func.max(Email.received_at)).where(Email.id.startswith("imap-f")))).scalar()

    monkeypatch.setattr(inbox, "_newest", newest)

    async def opened(since=None, stored=()):
        async with SessionLocal() as db:
            user = await db.get(User, "founder")
            user.mail_synced_at, user.mail_gap = since, None
            await db.execute(delete(Email).where(Email.id.startswith("imap-f")))
            db.add_all(Email(id=f"imap-{0xf000 + n:x}", user_id="founder", received_at=at, status="archived", draft_sources=[]) for n, at in stored)
            await db.commit()

    yield google, opened
    async with SessionLocal() as db:
        await db.execute(delete(Email).where(Email.id.startswith("imap-f")))
        user = await db.get(User, "founder")
        user.mail_synced_at = user.mail_gap = None
        await db.commit()


async def here() -> dict[str, Email]:
    async with SessionLocal() as db:
        return {e.id: e for e in (await db.execute(select(Email).where(Email.id.startswith("imap-f")))).scalars()}


async def test_mail_from_a_long_break_arrives(client, mailbox):
    google, opened = mailbox  # noqa: F811
    await opened(ago(days=12), [(99, ago(days=12, hours=1))])
    google.inbox = [letter(99, days=12, hours=1), *(letter(n, days=11 - n, hours=1) for n in range(11))]
    assert client.post("/inbox/sync", headers=AUTH).json() == {"added": 11, "gap": None}
    # The next one is back to a week.
    google.log.clear()
    assert client.post("/inbox/sync", headers=AUTH).json()["added"] == 0
    assert any("newer_than:7d" in c for c in google.log)


async def test_before_the_last_sync_was_kept_the_newest_email_says_how_long_it_was(client, mailbox):
    google, opened = mailbox  # noqa: F811
    await opened(None, [(99, ago(days=12))])
    google.inbox = [letter(n, days=11 - n, hours=1) for n in range(11)]
    assert client.post("/inbox/sync", headers=AUTH).json()["added"] == 11


async def test_a_long_break_with_a_lot_of_mail_goes_on_where_it_stopped(client, mailbox, monkeypatch):
    google, opened = mailbox  # noqa: F811
    await opened(None, [(999, ago(days=30))])
    google.inbox = [letter(n, days=29 - n // 10, hours=1) for n in range(290)]
    monkeypatch.setattr(inbox, "CATCH_UP_SECONDS", -1)  # one batch each time
    counts = [client.post("/inbox/sync", headers=AUTH).json()["added"] for _ in range(9)]
    assert counts == [40] * 7 + [10, 0] and len(await here()) == 291


async def test_a_sync_that_fails_halfway_leaves_nothing_behind(client, mailbox, monkeypatch):
    google, opened = mailbox  # noqa: F811
    await opened(ago(days=20))
    google.inbox = [letter(n, days=19 - n // 5, hours=1) for n in range(95)]
    real, calls = gmail_imap.list_recent, []

    async def drops(*a, **kw):
        calls.append(1)
        if len(calls) == 2:
            raise ProviderError("Couldn't reach Gmail.")
        return await real(*a, **kw)

    monkeypatch.setattr(gmail_imap, "list_recent", drops)
    assert client.post("/inbox/sync", headers=AUTH).status_code == 502
    assert client.post("/inbox/sync", headers=AUTH).json() == {"added": 55, "gap": None}


async def test_what_is_left_out_is_said_for_two_days(client, mailbox, monkeypatch):
    google, opened = mailbox  # noqa: F811
    await opened(ago(days=100))
    google.inbox = [letter(0, days=80), letter(1, days=50)]
    out = client.post("/inbox/sync", headers=AUTH).json()
    assert out["added"] == 1 and out["gap"]["from"] == ago(days=100).isoformat()
    assert abs(datetime.fromisoformat(out["gap"]["to"]) - ago(days=60)) < timedelta(minutes=5)
    assert client.post("/inbox/sync", headers=AUTH).json()["gap"] == out["gap"]
    async with SessionLocal() as db:
        user = await db.get(User, "founder")
        user.mail_gap = {**user.mail_gap, "at": ago(days=3).isoformat()}
        assert inbox.mail_gap(user) is None

    # Too much mail for one break: the oldest is left out.
    await opened(ago(days=20), [(98, ago(minutes=1))])
    monkeypatch.setattr(gmail_imap, "MOST_LISTED", 5)
    google.inbox = [letter(n, days=19 - n) for n in range(19)]
    out = client.post("/inbox/sync", headers=AUTH).json()
    assert out["added"] == 5 and abs(datetime.fromisoformat(out["gap"]["to"]) - ago(days=5)) < timedelta(minutes=5)


async def test_weeks_old_mail_is_not_todays_emergency_and_costs_nothing(client, mailbox, monkeypatch):
    google, opened = mailbox  # noqa: F811
    await opened(ago(days=20))
    google.inbox = [letter(0, b"Checkout is down", days=15), letter(1, b"Checkout is down", hours=1), letter(2, b"To unsubscribe, click here", days=15)]
    asked: list[str] = []

    async def parse(_, prompt, *__, **___):
        asked.append(prompt)
        raise llm.NoAnswer("x")

    drafted = []

    async def draft(db, user, e, fix=None):
        drafted.append(e.id)

    monkeypatch.setattr(llm, "available", lambda: True)
    monkeypatch.setattr(llm, "parse", parse)
    monkeypatch.setattr(inbox, "draft", draft)
    client.post("/inbox/sync", headers=AUTH)
    mine = await here()
    assert (mine["imap-f000"].lane, mine["imap-f000"].reason) == ("reply", 'Says "is down", 15 days ago')
    assert mine["imap-f001"].lane == "urgent" and mine["imap-f002"].lane == "fyi"
    assert len(asked) == 1 and "imap-f001" in asked[0] and "imap-f000" not in asked[0]
    async with SessionLocal() as db:
        old = await db.get(Email, "imap-f000")
        old.lane = "urgent"  # the founder can say so, and it still isn't drafted by itself
        await db.commit()
        await worker._predraft_urgent(db, await db.get(User, "founder"), limit=50)
    assert "imap-f001" in drafted and "imap-f000" not in drafted


async def test_the_gmail_api_is_read_page_by_page(monkeypatch):
    monkeypatch.setattr(gmail, "LISTED", 3)

    class Client:
        async def get(self, path, params=None):
            if not path.endswith("/messages"):
                return {"id": path.rsplit("/", 1)[1], "payload": {}}
            at = int(params.get("pageToken") or 0)
            ids = [str(i) for i in range(10)][at : at + params["maxResults"]]
            return {"messages": [{"id": i} for i in ids]} | ({"nextPageToken": str(at + len(ids))} if at + len(ids) < 10 else {})

    out = await gmail._find(Client(), "q", 4, known={"0", "1"})
    assert [e.id for e in out] == ["2", "3", "4", "5"] and out.left == 4 and not out.capped
    first = await gmail._find(Client(), "q", 4)
    assert len(first) == 4 and first.left
    monkeypatch.setattr(gmail, "MOST_LISTED", 6)
    out = await gmail._find(Client(), "q", 40, known={"0"})
    assert out.capped and not out.left and len(out) == 5


def test_the_sample_company_has_no_gap(client):
    assert get_settings().demo_mode
    assert client.post("/inbox/sync", headers=AUTH).json()["gap"] is None
