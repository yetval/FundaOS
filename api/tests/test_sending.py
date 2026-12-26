"""What is known about an email on its way to Gmail, at each moment in the table of services/sending.py. Replies, follow-ups
and investor updates go the same way, so each test runs for all three."""

import asyncio
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError

from app.config import get_settings
from app.db import SessionLocal
from app.integrations import gmail
from app.integrations.client import MayHaveGone, ProviderError
from app.integrations.gmail_imap import UNKNOWN
from app.models import Email, InvestorUpdate, Promise
from app.services import inbox, promises, sending, updates
from tests.conftest import AUTH

TABLE = {"reply": "emails", "follow-up": "promises", "update": "investor_updates"}


def database() -> str:
    return make_url(get_settings().database_url).database


class Mail:
    """One email to send, whichever kind it is."""

    def __init__(self, client, kind):
        self.c, self.kind, self.id, self.email_id = client, kind, None, None
        user_id = client.get("/me", headers=AUTH).json()["id"]

        async def make():
            async with SessionLocal() as db:
                e = Email(id=f"s-{uuid4().hex}", user_id=user_id, from_name="Priya Raman", from_email="priya@b.io", subject="Export", body="It fails", lane="urgent", status="new", received_at=datetime.now(timezone.utc), draft_sources=[])
                db.add(e)
                row = e
                if kind == "follow-up":
                    row = Promise(user_id=user_id, email_id=e.id, bug=True, shipped_at=datetime.now(timezone.utc))
                elif kind == "update":
                    row = InvestorUpdate(user_id=user_id, period="May 2026", subject="May", body="First", recipients=["x@vc.com"], metrics={})
                db.add(row)
                await db.commit()
                self.id, self.email_id = row.id, e.id

        asyncio.run(make())

    def post(self, path, **body):
        base = {"reply": f"/inbox/{self.id}", "follow-up": f"/promises/{self.id}", "update": f"/updates/{self.id}"}[self.kind]
        return self.c.post(f"{base}/{path}", headers=AUTH, json=body)

    def send(self, text="First", **more):
        if self.kind == "update":
            self.c.patch(f"/updates/{self.id}", headers=AUTH, json={"body": text})
            return self.post("send", **more)
        return self.post("tell", email_id=self.email_id, body=text, **more) if self.kind == "follow-up" else self.post("send", body=text, **more)

    def read(self):
        """Whether it counts as sent, with which text, and what the app is told about a try."""
        if self.kind == "update":
            u = next(u for u in self.c.get("/updates", headers=AUTH).json()["updates"] if u["id"] == self.id)
            return SimpleNamespace(sent=u["status"] == "sent", text=u["body"], send=u["send"])
        e = self.c.get(f"/inbox/{self.email_id}", headers=AUTH).json()
        send = e["send"] if self.kind == "reply" else (e["promise"] or {}).get("send")
        return SimpleNamespace(sent=e["status"] == "sent", text=e["draft"], send=send)

    def on_disk(self):
        """What a server that starts now would find."""
        with closing(sqlite3.connect(database())) as db:
            found = db.execute(f"SELECT sending FROM {TABLE[self.kind]} WHERE id = ?", (self.id,)).fetchone()[0]
        return found and json.loads(found)


@pytest.fixture(params=["reply", "follow-up", "update"])
def mail(client, request, monkeypatch):
    monkeypatch.setattr(sending, "SAVE_AGAIN", (0, 0.01, 0.01))
    yield Mail(client, request.param)

    async def clean():
        async with SessionLocal() as db:
            await db.execute(delete(Promise))
            await db.execute(delete(InvestorUpdate))
            await db.execute(delete(Email).where(Email.id.like("s-%")))
            await db.commit()

    asyncio.run(clean())


@pytest.fixture
def gmail_does(monkeypatch):
    """Gmail does this with the next email. Returns what it was given."""
    given = []

    def set_up(then=lambda: None):
        async def take(_, **mail):
            given.append(mail["body"])
            await asyncio.to_thread(then)  # the server goes on meanwhile, so it can be asked

        monkeypatch.setattr(gmail, "send_reply", take)
        monkeypatch.setattr(gmail, "send_new", take)
        return given

    return set_up


def failing(exc):
    def fail():
        raise exc

    return fail


@pytest.fixture
def save_fails(monkeypatch):
    """The database can't take the next `times` saves of what went out."""

    def set_up(times):
        left = [times]
        for module, name in ((inbox, "_save_sent"), (promises, "_save_told"), (updates, "_save_sent")):
            real = getattr(module, name)

            async def save(db, *args, real=real):
                if left[0]:
                    left[0] -= 1
                    raise OperationalError("UPDATE", {}, Exception("database is locked"))
                await real(db, *args)

            monkeypatch.setattr(module, name, save)

    return set_up


def the_server_dies():
    sending._on_its_way.clear()
    sending._went_out.clear()


def test_the_mark_is_there_before_gmail_hears_of_it_and_gone_once_it_is_saved(mail, gmail_does):
    seen = []
    gmail_does(lambda: seen.append((mail.on_disk(), mail.read().send)))
    assert mail.read().send is None and mail.on_disk() is None
    assert mail.send().status_code == 200
    [(disk, told)] = seen
    assert disk["body"] == "First" and told["state"] == "sending"
    now = mail.read()
    assert (now.sent, now.text, now.send, mail.on_disk()) == (True, "First", None, None)


def test_when_gmail_says_no_nothing_is_left_of_it(mail, gmail_does):
    gmail_does(failing(ProviderError("Not sent. Gmail turned the email down (550).")))
    assert mail.send().json()["code"] == "provider_error"
    now = mail.read()
    assert (now.sent, now.send, mail.on_disk()) == (False, None, None)


@pytest.mark.parametrize("problem", [MayHaveGone(UNKNOWN), ValueError("Gmail's answer made no sense")])
def test_without_an_answer_nobody_knows_until_the_founder_says(mail, gmail_does, problem):
    given = gmail_does(failing(problem))
    answer = mail.send()
    assert answer.status_code == 502 and "may or may not have gone out" in answer.json()["detail"]
    assert not mail.read().sent and mail.read().send["state"] == "unknown"
    # One that doesn't know of it is stopped, one that does isn't.
    gmail_does()
    assert mail.send("Second", again=False).status_code == 409 and given == ["First"]
    assert mail.send("Second", again=True).status_code == 200 and given == ["First", "Second"]
    assert (mail.read().sent, mail.read().text, mail.read().send) == (True, "Second", None)


def test_a_server_that_died_while_sending_never_says_that_it_wasnt_sent(mail, gmail_does):
    disk = []
    gmail_does(lambda: disk.append(mail.on_disk()))
    mail.send()

    async def as_it_was():
        async with SessionLocal() as db:
            row = await db.get({"reply": Email, "follow-up": Promise, "update": InvestorUpdate}[mail.kind], mail.id)
            e = await db.get(Email, mail.email_id)
            e.status = "new"
            if mail.kind == "follow-up":
                row.told_at = row.told_email_id = None
            else:
                row.status = "new" if mail.kind == "reply" else "draft"
            row.sending = disk[0]
            await db.commit()

    asyncio.run(as_it_was())
    the_server_dies()
    assert mail.read().send["state"] == "unknown"
    # They found it in Sent. What was typed since isn't what the customer has.
    if mail.kind == "update":
        mail.c.patch(f"/updates/{mail.id}", headers=AUTH, json={"body": "Typed since"})
    elif mail.kind == "reply":
        mail.c.patch(f"/inbox/{mail.id}", headers=AUTH, json={"draft": "Typed since"})
    assert mail.post("went-out").status_code == 200
    assert (mail.read().sent, mail.read().text, mail.read().send, mail.on_disk()) == (True, "First", None, None)
    assert mail.post("went-out").status_code == 200  # pressed twice


def test_an_old_mark_blocks_no_app_that_cant_answer(mail, gmail_does):
    gmail_does(failing(MayHaveGone(UNKNOWN)))
    mail.send()
    gmail_does()
    assert mail.send().status_code == 200 and mail.read().sent


def test_a_no_to_the_second_try_says_nothing_about_the_first(mail, gmail_does):
    gmail_does(failing(MayHaveGone(UNKNOWN)))
    mail.send()
    gmail_does(failing(ProviderError("Not sent.")))
    mail.send("Second", again=True)
    now = mail.read()
    assert now.send["state"] == "unknown" and mail.on_disk()["body"] == "First"


def test_a_save_that_fails_once_is_tried_again(mail, gmail_does, save_fails):
    given = gmail_does()
    save_fails(2)
    assert mail.send().status_code == 200
    assert mail.read().sent and given == ["First"]


def test_what_went_out_and_couldnt_be_saved_is_never_called_not_sent(mail, gmail_does, save_fails):
    given = gmail_does()
    save_fails(4)
    answer = mail.send()
    assert answer.status_code == 500 and answer.json() == {"detail": "It went out, but FundaOS couldn't write that down.", "code": "sent_not_saved"}
    assert not mail.read().sent and mail.read().send["state"] == "went_out"
    assert mail.send("Second", again=True).status_code == 409 and given == ["First"]
    if mail.kind == "update":  # it is out, so it can't be changed or thrown away any more
        assert mail.c.delete(f"/updates/{mail.id}", headers=AUTH).status_code == 409 and mail.read().text == "First"
    assert mail.post("went-out").status_code == 500  # the database is still away
    assert mail.read().send["state"] == "went_out"
    assert mail.post("went-out").status_code == 200
    assert (mail.read().sent, mail.read().text, mail.read().send) == (True, "First", None)


def test_nothing_starts_when_the_mark_cant_be_saved(mail, gmail_does, monkeypatch):
    given = gmail_does()
    from sqlalchemy.ext.asyncio import AsyncSession

    async def commit(self):
        raise OperationalError("UPDATE", {}, Exception("disk is full"))

    with monkeypatch.context() as m:
        m.setattr(AsyncSession, "commit", commit)
        assert mail.send(**({} if mail.kind == "update" else {"text": "First"})).status_code == 500
    assert given == [] and mail.read().send is None


def test_an_email_that_cant_be_put_together_is_a_clear_no(mail, monkeypatch):
    from email.message import EmailMessage

    def fail(*_, **__):
        raise ValueError("no such header")

    async def never(*_, **__):
        raise AssertionError("handed to Gmail")

    monkeypatch.setattr(get_settings(), "demo_mode", False)
    async def linked(*_):
        return None  # with an app password

    monkeypatch.setattr(gmail, "client_or_pasted", linked)
    monkeypatch.setattr(EmailMessage, "set_content", fail)
    monkeypatch.setattr(gmail, "_send_api", never)
    monkeypatch.setattr(gmail, "_send_pasted", never)
    answer = mail.send()
    assert answer.json()["code"] == "provider_error" and answer.json()["detail"].startswith("Not sent."), answer.json()
    assert (mail.read().sent, mail.read().send, mail.on_disk()) == (False, None, None)


def test_it_cant_be_said_of_something_that_was_never_on_its_way(mail):
    assert mail.post("went-out").status_code == 409 and not mail.read().sent


def test_a_customer_who_may_have_been_told_isnt_said_to_be_waiting(client, gmail_does):
    mail = Mail(client, "follow-up")

    async def line():
        async with SessionLocal() as db:
            from app.models import User

            return await promises.waiting_line(db, await db.get(User, client.get("/me", headers=AUTH).json()["id"]))

    assert asyncio.run(line()) == "Priya Raman hasn't heard that it's fixed."
    gmail_does(failing(MayHaveGone(UNKNOWN)))
    mail.send()
    assert asyncio.run(line()) == "Priya Raman may not have heard that it's fixed."
    client.patch(f"/promises/{mail.id}", headers=AUTH, json={"dropped": True})
