"""What is stored about a founder, and deleting it for that founder only."""

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select

from app.config import get_settings
from app.db import SessionLocal
from app.integrations import app_oauth
from app.models import AiUsage, Brief, Check, Credential, Email, Incident, InvestorUpdate, Monitor, OAuthValue, User
from app.services import secrets, stored

from .conftest import AUTH

TABLES = (Email, Brief, InvestorUpdate, Monitor, Incident, AiUsage, Credential)


async def fill(db, uid: str) -> User:
    """A founder with something in every table."""
    now = datetime.now(timezone.utc)
    found = {"investors": [{"email": "dana@vc.co", "last": {"snippet": "secret words"}}]}
    user = User(id=uid, email=f"{uid}@b.co", investor_emails=[], github_repos=[], fundraise={"found": found, "scanned_at": now.isoformat(), "own": {"target": 5}})
    db.add(user)
    await db.flush()
    site = Monitor(user_id=uid, name="Site", url="https://x.co")
    db.add(site)
    await db.flush()
    line = {"title": "Reply to Dana", "detail": "secret words", "kind": "email", "priority": "high", "ref_id": f"{uid}-1"}
    db.add_all(
        [
            Email(id=f"{uid}-1", user_id=uid, body="secret words", draft_sources=[]),
            Email(id=f"{uid}-2", user_id=uid, status="sent", draft_sources=[]),
            Brief(user_id=uid, headline="", items=[line], created_at=now),
            Brief(user_id=uid, headline="", items=[line, {"title": "Revenue", "kind": "metric"}], created_at=now - timedelta(days=3)),
            InvestorUpdate(user_id=uid, period="December", subject="s", body="b", metrics={}, recipients=[]),
            Incident(user_id=uid, monitor_id=site.id, log=[]),
            Check(monitor_id=site.id, ok=True),
            AiUsage(user_id=uid, tier="agent", provider="openai", model="m"),
            OAuthValue(key=f"{app_oauth.StoreKey.user_prefix(uid)}registration/x", value="secret words"),
        ]
    )
    await db.commit()
    await secrets.save(db, uid, "app:hubspot", "pat-secret")
    await secrets.save(db, uid, "ai:openai", "sk-secret")
    return user


async def rows(db, uid: str) -> dict[str, int]:
    async def count(q):
        return (await db.execute(q)).scalar_one()

    out = {t.__tablename__: await count(select(func.count()).select_from(t).where(t.user_id == uid)) for t in TABLES}
    out["users"] = await count(select(func.count()).select_from(User).where(User.id == uid))
    out["oauth"] = await count(select(func.count()).select_from(OAuthValue).where(OAuthValue.key.startswith(app_oauth.StoreKey.user_prefix(uid))))
    return out


@pytest.fixture
async def two(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    async with SessionLocal() as db:
        ids = [f"s-{datetime.now().timestamp()}-{n}" for n in ("mine", "theirs")]
        yield db, [await fill(db, i) for i in ids]
        for i in ids:
            if user := await db.get(User, i, populate_existing=True):
                await stored.forget_everything(db, user)


async def test_the_overview_counts_only_this_account_and_never_shows_a_key(two):
    db, (mine, _) = two
    seen = await stored.overview(db, mine)
    assert (seen["emails"], seen["briefs"], seen["updates"], seen["sites"]) == (2, 2, 1, 1)
    assert seen["access"] == ["HubSpot", "OpenAI"] and "secret" not in str(seen)


async def test_a_shared_server_does_not_say_where_its_database_is(two, monkeypatch):
    db, (mine, _) = two
    assert (await stored.overview(db, mine))["file"].endswith(".db")
    monkeypatch.setattr(get_settings(), "auth_mode", "firebase")
    assert (await stored.overview(db, mine))["file"] is None


async def test_deleting_the_mail_takes_its_copies_too_and_nothing_else(two):
    db, (mine, theirs) = two
    other = await rows(db, theirs.id)
    assert await stored.forget_mail(db, mine) == 2
    left = await rows(db, mine.id)
    assert left == {**other, "emails": 0, "briefs": 1}  # keys, updates and sites stay
    old = (await db.execute(select(Brief).where(Brief.user_id == mine.id))).scalar_one()
    assert [i["title"] for i in old.items] == ["Revenue"]
    assert mine.fundraise == {"own": {"target": 5}}
    assert await rows(db, theirs.id) == other


async def test_deleting_everything_leaves_the_other_account_alone(two):
    db, (mine, theirs) = two
    other, checks = await rows(db, theirs.id), select(func.count()).select_from(Check)
    before = (await db.execute(checks)).scalar_one()
    await stored.forget_everything(db, mine)
    assert set((await rows(db, mine.id)).values()) == {0}
    assert (await db.execute(checks)).scalar_one() == before - 1
    assert await rows(db, theirs.id) == other


def test_the_keys_are_only_deleted_by_a_request_that_says_so(client):
    before = client.get("/me/data", headers=AUTH).json()
    for body in (None, {}, {"keys_too": False}):
        assert client.request("DELETE", "/me", headers=AUTH, json=body).status_code == 422
    assert client.get("/me/data", headers=AUTH).json() == before
    assert client.request("DELETE", "/me", json={"keys_too": True}).status_code == 401


def test_the_sample_company_starts_over(client):
    client.patch("/me", headers=AUTH, json={"company_name": "Changed"})
    assert client.request("DELETE", "/me", headers=AUTH, json={"keys_too": True}).json() == {"ok": True}
    assert client.get("/me", headers=AUTH).json()["company_name"] == "Lumen Labs"
