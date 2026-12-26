"""An investor's email opens from the raise page, however old it is, and never turns up as new mail."""

import asyncio
import dataclasses
from datetime import datetime, timedelta, timezone
from uuid import uuid4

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
    uid = f"raiser-{uuid4().hex}"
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


@pytest.fixture
def catching_up(monkeypatch):
    """A founder whose raise links to an email from 45 days ago, which the next sync still has to get to."""

    async def make():
        at = datetime.now(timezone.utc) - timedelta(days=45)
        uid, email_id, _ = await letter(at, monkeypatch)
        raw = await gmail.fetch(uid, email_id)
        other = gmail.RawEmail(f"{email_id}-b", "t2", "<n@x>", "Omar", "omar@fund.vc", None, "Can we talk?", "", "Can we talk about the round this week?", at, [])
        listed = []

        async def list_recent(*_, known=(), **__):
            listed.append(gmail.Batch(r for r in (raw, other) if not gmail.is_known(r.id, known)))
            return listed[-1]

        monkeypatch.setattr(gmail, "list_recent", list_recent)
        return uid, email_id, other.id, listed

    return make


async def opened_and_then(uid, email_id, do=None, times=1):
    """The founder opens the email, does something, and the sync gets to it."""
    async with SessionLocal() as db:
        me = await db.get(User, uid)
        e = await older_mail.find(db, me, email_id)
        assert (e.status, e.lane) == ("archived", "fyi")
        if do:
            await do(db, me, e)
        added = [await inbox._sync(db, me) for _ in range(times)]
        await db.refresh(e)
        return e, added


async def test_opening_an_email_never_hides_it_from_the_sync(client, catching_up):
    uid, email_id, other, listed = await catching_up()
    e, added = await opened_and_then(uid, email_id, times=2)
    assert (e.status, e.lane, e.reason) == ("new", "reply", "A person wrote to you")
    async with SessionLocal() as db:
        me = await db.get(User, uid)
        late = await inbox.stored(db, me, other)
        assert (late.status, late.lane) == ("new", "reply")  # just like the one that wasn't opened
        me.fundraise = {"found": {"investors": [{"email": "omar@fund.vc", "last": {"id": other, "at": late.received_at.isoformat()}}]}}
        assert (await older_mail.find(db, me, other)).status == "new"
    # It was here already, so it isn't counted as new, and it's fetched once.
    assert added == [1, 0] and [len(b) for b in listed] == [2, 0]


async def test_a_reply_that_was_started_comes_along(client, catching_up):
    uid, email_id, *_ = await catching_up()

    async def write(db, me, e):
        e.draft = "Thanks Grace"
        await db.commit()

    e, _ = await opened_and_then(uid, email_id, write)
    assert (e.status, e.lane, e.draft) == ("drafted", "reply", "Thanks Grace")


async def test_what_the_founder_settled_stays_settled(client, catching_up, monkeypatch):
    async def by_hand(db, me, e):  # back to the inbox, and then done
        e.done_at = datetime.now(timezone.utc)
        await db.commit()

    async def answer(db, me, e):
        await inbox.send(db, me, e, "Thanks Grace")

    async def answer_the_next(db, me, e):
        later = Email(id=f"{e.id}-next", user_id=me.id, thread_id=e.thread_id, from_email=e.from_email, received_at=e.received_at + timedelta(days=1), status="new", lane="reply", draft_sources=[])
        db.add(later)
        await db.commit()
        await inbox.send(db, me, later, "Thanks Grace")

    async def answered_before(db, me, e):
        db.add(Email(id=f"{e.id}-next", user_id=me.id, thread_id=e.thread_id, from_email=e.from_email, received_at=e.received_at + timedelta(days=1), status="sent", draft="Hi", lane="reply", draft_sources=[]))
        await db.commit()

    for do, status in ((by_hand, "archived"), (answer, "sent"), (answer_the_next, "archived"), (answered_before, "archived")):
        uid, email_id, *_ = await catching_up()
        e, _ = await opened_and_then(uid, email_id, do, times=2)
        assert e.status == status, do.__name__


async def test_moved_to_the_inbox_by_hand_it_gets_its_lane_right_away(client, catching_up):
    from app.routes.inbox import EmailPatch, patch_email

    uid, email_id, *_ = await catching_up()

    async def move(db, me, e):
        answer = await patch_email(e.id, EmailPatch(status="new"), me, db)
        assert (answer["status"], answer["lane"], answer["reason"]) == ("new", "reply", "A person wrote to you")

    e, _ = await opened_and_then(uid, email_id, move, times=2)
    assert (e.status, e.lane) == ("new", "reply")

    # One that was sorted before and marked done goes back where it was.
    async with SessionLocal() as db:
        me = await db.get(User, uid)
        e = await db.get(Email, e.id)
        e.lane, e.reason = "fyi", "A newsletter"
        await patch_email(e.id, EmailPatch(status="archived"), me, db)
        assert (await patch_email(e.id, EmailPatch(status="new"), me, db))["lane"] == "fyi"


async def test_a_sync_that_brings_it_while_it_is_opened_leaves_one(client, monkeypatch):
    at = datetime.now(timezone.utc) - timedelta(days=90)
    uid, email_id, _ = await letter(at, monkeypatch)
    real = gmail.fetch

    async def slow(user_id, i):
        async with SessionLocal() as db:
            db.add(Email(id=i, user_id=uid, received_at=at, status="new", lane="reply", draft_sources=[]))
            await db.commit()
        return await real(user_id, i)

    monkeypatch.setattr(gmail, "fetch", slow)
    async with SessionLocal() as db:
        assert (await older_mail.find(db, await db.get(User, uid), email_id)).status == "new"
        assert len((await db.execute(select(Email).where(Email.user_id == uid))).scalars().all()) == 1
