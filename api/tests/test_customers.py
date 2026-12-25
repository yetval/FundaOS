"""What the people waiting in the inbox pay."""

from datetime import datetime, timezone

import pytest

from app.config import get_settings
from app.db import SessionLocal
from app.integrations import stripe
from app.integrations.client import NotConnected, ProviderError
from app.models import Email, User
from app.services import customers
from tests.conftest import AUTH


def test_the_demo_says_who_pays_without_a_meeting(client):
    client.get("/inbox", headers=AUTH)
    client.post("/inbox/sync", headers=AUTH)
    said = client.get("/customers/waiting", headers=AUTH).json()
    assert said["checked"] and {"priya@brightpath.io": 799} == {c["email"]: c["mrr"] for c in said["customers"] if c["email"].startswith("priya")}


@pytest.fixture
async def founder(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    customers._kept.clear()
    async with SessionLocal() as db:
        user = User(id="cara", email="cara@example.com", investor_emails=["Dana@fund.vc"])
        db.add(user)
        await db.flush()
        mail = lambda n, sender, lane="reply", status="new": Email(id=f"cara-{n}", user_id="cara", from_email=sender, lane=lane, status=status, received_at=datetime.now(timezone.utc), draft_sources=[])  # noqa: E731
        db.add_all([mail(1, "Ana@shop.com", "urgent"), mail(2, "ana@shop.com"), mail(3, "dana@fund.vc"), mail(4, "news@list.com", "fyi"), mail(5, "old@shop.com", status="sent"), mail(6, "ben@new.com")])
        await db.flush()
        yield db, user
        await db.rollback()
    customers._kept.clear()


async def test_each_waiting_person_is_asked_about_once(founder, monkeypatch):
    asked = []

    async def find(user_id, email):
        asked.append(email)
        return {"name": "Shop", "email": "billing@shop.com", "mrr": 40, "plans": ["Pro"], "currency": "usd"} if email.startswith("ana") else None

    monkeypatch.setattr(stripe, "customer_by_email", find)
    said = await customers.waiting(*founder)
    assert said["checked"] and [(c["email"], c["mrr"]) for c in said["customers"]] == [("ana@shop.com", 40)]
    assert sorted(asked) == ["ana@shop.com", "ben@new.com"]  # not investors, newsletters, or answered mail
    assert await customers.waiting(*founder) == said and len(asked) == 2


async def test_it_says_when_stripe_did_not_answer(founder, monkeypatch):
    async def find(user_id, email):
        if email.startswith("ben"):
            raise ProviderError("stripe", 500, "down")
        return {"name": "Shop", "mrr": 40}

    monkeypatch.setattr(stripe, "customer_by_email", find)
    said = await customers.waiting(*founder)
    assert not said["checked"] and len(said["customers"]) == 1

    async def off(user_id, email):
        raise NotConnected("stripe")

    customers._kept.clear()
    monkeypatch.setattr(stripe, "customer_by_email", off)
    assert await customers.waiting(*founder) == {"customers": [], "checked": True}


async def test_unlinking_stripe_forgets_what_it_said(founder, monkeypatch):
    async def find(user_id, email):
        return {"name": "Shop", "mrr": 40}

    monkeypatch.setattr(stripe, "customer_by_email", find)
    assert (await customers.waiting(*founder))["customers"]
    customers._kept[("someone-else", "x@y.co")] = (float("inf"), None)
    customers.forget("cara")
    assert list(customers._kept) == [("someone-else", "x@y.co")]
