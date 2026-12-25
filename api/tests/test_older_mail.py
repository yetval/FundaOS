"""An investor's email opens from the raise page, however old it is, and never turns up as new mail."""

import asyncio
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
        return gmail.RawEmail(email_id, "t", "<m@x>", "Grace", "grace@angel.co", None, "In", "", "Count me in", at, []) if found else None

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
