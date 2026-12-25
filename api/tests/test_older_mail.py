"""An investor's email opens from the raise page, however old it is, and never turns up as new mail."""

import asyncio
import dataclasses
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, select, update

from app.db import SessionLocal
from app.integrations import gmail
from app.models import Email, User
from app.services import inbox, older_mail
from tests.conftest import AUTH


@pytest.fixture
def scanned(client):
    client.post("/inbox/sync", headers=AUTH)
    yield client.post("/raise/scan", headers=AUTH).json()["investors"]

    async def clean():
        async with SessionLocal() as db:
            await db.execute(delete(Email).where(Email.id.like("demo-inv-%")))
            await db.execute(update(User).where(User.id == "founder").values(fundraise=None))
            await db.commit()

    asyncio.run(clean())


def test_every_investors_email_opens_and_no_lane_gets_it(client, scanned):
    lanes = client.get("/inbox", headers=AUTH).json()["emails"]
    waiting = client.get("/leads", headers=AUTH).json()
    assert len(scanned) == 5
    for i in scanned:
        opened = client.get(f"/inbox/{i['last']['id']}", headers=AUTH)
        assert opened.status_code == 200 and opened.json()["subject"] == i["last"]["subject"] and opened.json()["body"]
    assert client.get("/inbox", headers=AUTH).json()["emails"] == lanes
    assert client.get("/leads", headers=AUTH).json() == waiting
    done = {e["id"] for e in client.get("/inbox?view=done", headers=AUTH).json()["emails"]}
    assert {i["last"]["id"] for i in scanned} - {"demo-2"} <= done
    # Later syncs leave it where it is.
    client.post("/inbox/sync", headers=AUTH)
    assert client.get("/inbox", headers=AUTH).json()["emails"] == lanes


def test_an_id_that_isnt_an_investors_is_never_looked_up(client, scanned, monkeypatch):
    async def fetch(*_):
        raise AssertionError("asked Gmail")

    monkeypatch.setattr(gmail, "fetch", fetch)
    assert client.get("/inbox/demo-inv-99", headers=AUTH).status_code == 404


async def letter(at, monkeypatch, found=True):
    """A founder whose raise links to one email that isn't stored."""
    asked = []

    async def fetch(_, email_id):
        asked.append(email_id)
        await asyncio.sleep(0)
        return gmail.RawEmail(email_id, "t", "<m@x>", "Grace", "grace@angel.co", None, "In", "", "Count me in", at, [], reply_to="desk@angel.co", cc="Rob <rob@fund.vc>") if found else None

    async def sync(db, user):
        asked.append("sync")

    monkeypatch.setattr(gmail, "fetch", fetch)
    monkeypatch.setattr(inbox, "sync", sync)
    uid = f"raiser-{id(asked)}"
    async with SessionLocal() as db:
        last = {"id": f"old-{uid}", "at": at.isoformat()}
        db.add(User(id=uid, investor_emails=[], github_repos=[], fundraise={"found": {"investors": [{"email": "grace@angel.co", "last": last}, {"email": "by@hand.co", "last": None}]}}))
        await db.commit()
    return uid, last["id"], asked


async def test_asked_for_twice_at_once_its_stored_once(client, monkeypatch):
    uid, email_id, asked = await letter(datetime.now(timezone.utc) - timedelta(days=90), monkeypatch)

    async def ask():
        async with SessionLocal() as db:
            return await older_mail.find(db, await db.get(User, uid), email_id)

    both = await asyncio.gather(ask(), ask())
    assert [e.status for e in both] == ["archived", "archived"] and asked == [email_id]
    async with SessionLocal() as db:
        assert len((await db.execute(select(Email).where(Email.user_id == uid))).scalars().all()) == 1


async def test_everything_a_sync_would_keep_is_kept(client, monkeypatch):
    uid, email_id, _ = await letter(datetime.now(timezone.utc) - timedelta(days=90), monkeypatch)
    raw = await gmail.fetch(uid, email_id)
    async with SessionLocal() as db:
        e = await older_mail.find(db, await db.get(User, uid), email_id)
    kept = {f.name for f in dataclasses.fields(raw)} & {c.name for c in Email.__table__.columns}
    assert "cc" in kept and {name: getattr(e, name) for name in kept} == {name: getattr(raw, name) for name in kept}


async def test_a_new_one_gets_the_chance_to_arrive_in_the_inbox_first(client, monkeypatch):
    uid, email_id, asked = await letter(datetime.now(timezone.utc) - timedelta(hours=1), monkeypatch)
    async with SessionLocal() as db:
        await older_mail.find(db, await db.get(User, uid), email_id)
    assert asked == ["sync", email_id]


async def test_one_that_was_deleted_in_gmail_isnt_found(client, monkeypatch):
    uid, email_id, _ = await letter(datetime.now(timezone.utc) - timedelta(days=90), monkeypatch, found=False)
    async with SessionLocal() as db:
        assert await older_mail.find(db, await db.get(User, uid), email_id) is None
        assert await older_mail.find(db, User(id="someone-else"), email_id) is None


async def test_two_founders_of_one_mailbox_each_open_their_own_copy(client, monkeypatch):
    uid, email_id, asked = await letter(datetime.now(timezone.utc) - timedelta(days=90), monkeypatch)
    async with SessionLocal() as db:
        db.add_all([User(id=f"{uid}-other", investor_emails=[], github_repos=[]), Email(id=email_id, user_id=f"{uid}-other", subject="Theirs", draft_sources=[])])
        await db.commit()
        me = await db.get(User, uid)
        mine = await older_mail.find(db, me, email_id)
        assert mine.user_id == uid and mine.id == inbox.own_id(me, email_id) and mine.subject != "Theirs"
        # By Gmail's id and by its own, it is the same one, and Gmail isn't asked again.
        assert (await older_mail.find(db, me, email_id)).id == (await inbox.stored(db, me, mine.id)).id == mine.id and asked == [email_id]


async def test_catching_up_leaves_what_was_opened_alone_and_opening_leaves_what_was_sorted_alone(client, monkeypatch):
    at = datetime.now(timezone.utc) - timedelta(days=45)
    uid, email_id, asked = await letter(at, monkeypatch)
    raw = await gmail.fetch(uid, email_id)
    other = gmail.RawEmail(f"{email_id}-b", "t2", "<n@x>", "Omar", "omar@fund.vc", None, "Can we talk?", "", "Can we talk about the round this week?", at, [])

    async def list_recent(*_, known=(), **__):
        return gmail.Batch(r for r in (raw, other) if not gmail.is_known(r.id, known))

    monkeypatch.setattr(gmail, "list_recent", list_recent)
    async with SessionLocal() as db:
        me = await db.get(User, uid)
        assert (await older_mail.find(db, me, email_id)).status == "archived"
        assert await inbox._sync(db, me) == 1  # only the other one is new
        opened, late = await inbox.stored(db, me, email_id), await inbox.stored(db, me, other.id)
        assert (opened.status, opened.lane) == ("archived", "fyi")
        assert (late.status, late.lane) == ("new", "reply")
        me.fundraise = {"found": {"investors": [{"email": "omar@fund.vc", "last": {"id": other.id, "at": at.isoformat()}}]}}
        assert (await older_mail.find(db, me, other.id)).status == "new"
