"""Who is fixing which bug, so two people, or two agents, don't fix the same one.

A claim is taken before a coding agent starts, for everything the bug is known by at once: the conversation it was
reported in, and the GitHub issue the founder said it is. One database statement decides who gets each of them, so two
who press Start at the same moment can't both win.

A claim lapses when its computer hasn't been heard from for a while, by this server's clock. One with changes that wait
for an answer doesn't. Anyone can take over, by naming the claim they replace.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Email, FixClaim, Promise, User

LAPSES_AFTER = timedelta(minutes=10)
REPO = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}")


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Taken(RuntimeError):
    """Someone else holds it. `claim` is None when the one that was asked about is gone."""

    def __init__(self, claim: FixClaim | None):
        super().__init__("Someone else is fixing this")
        self.claim = claim


def mail_key(e: Email) -> str:
    return f"mail:{e.thread_id or e.id}"


def issue_key(repo: str, number: int) -> str:
    return f"issue:{repo.lower()}#{number}"


def id_of(holder: str, email_id: str) -> str:
    """The same each time one computer fixes one email, so starting again goes on with the same claim."""
    return str(uuid5(NAMESPACE_URL, f"{holder}|{email_id}"))


async def holding(db: AsyncSession, user_id: str, keys: Iterable[str]) -> dict[str, FixClaim]:
    rows = await db.execute(select(FixClaim).where(FixClaim.user_id == user_id, FixClaim.key.in_(list(keys))).execution_options(populate_existing=True))
    return {c.key: c for c in rows.scalars()}


async def _put(db: AsyncSession, row: dict[str, Any], now: datetime) -> bool:
    """Insert the row, or replace one that lapsed or is this computer's own for the same email. False when someone holds it.

    One statement, so the database decides and there is no moment between looking and writing.
    """
    insert = (postgresql if db.get_bind().dialect.name == "postgresql" else sqlite).insert(FixClaim).values(**row)
    mine = and_(FixClaim.holder == row["holder"], FixClaim.email_id == row["email_id"])
    changed = {k: v for k, v in row.items() if k not in ("user_id", "key")}
    put = insert.on_conflict_do_update(index_elements=["user_id", "key"], set_=changed, where=or_(mine, FixClaim.until < now)).returning(FixClaim.key)
    return (await db.execute(put)).first() is not None


async def take(db: AsyncSession, user: User, e: Email, holder: str, who: str, issue: str | None = None, instead_of: str | None = None) -> FixClaim:
    """All the keys or none. `instead_of` is the claim to take over: when that one is gone already, nothing special happens."""
    now, user_id, email_id = _now(), user.id, e.id
    keys = sorted({mail_key(e), *([issue] if issue else [])})  # in one order, so two of these can't wait for each other
    # A claim goes as a whole, or a computer that comes back would find a part of its own and carry on.
    lapsed = select(FixClaim.claim_id).where(FixClaim.user_id == user_id, FixClaim.key.in_(keys), FixClaim.until < now)
    old = or_(and_(FixClaim.claim_id.in_(lapsed), FixClaim.until < now), FixClaim.claim_id == (instead_of or ""))
    gone = await db.execute(delete(FixClaim).where(FixClaim.user_id == user_id, old).returning(FixClaim.holder, FixClaim.email_id).execution_options(synchronize_session=False))
    replaced = {email for whose, email in gone if whose != holder}
    row = {"user_id": user_id, "claim_id": id_of(holder, email_id), "holder": holder, "who": who, "email_id": email_id, "state": "fixing", "started_at": now, "seen_at": now, "until": now + LAPSES_AFTER}
    for key in keys:
        if not await _put(db, {**row, "key": key}, now):
            await db.rollback()
            raise Taken((await holding(db, user_id, [key])).get(key))
    if replaced:
        # What the other computer changed isn't here, so it says nothing about this fix.
        there = update(Promise).where(Promise.user_id == user_id, Promise.fix_email_id.in_(replaced), Promise.told_at.is_(None), Promise.shipped_at.is_(None))
        await db.execute(there.values(fix_started_at=None, ready_at=None, fixed_at=None, commits=None, files=None, pr=None).execution_options(synchronize_session=False))
    await db.commit()
    return (await holding(db, user_id, keys))[keys[0]]


async def beat(db: AsyncSession, user_id: str, claim_id: str, holder: str) -> None:
    """The computer is still at it. Raises Taken when the claim isn't its own any more."""
    now = _now()
    mine = [FixClaim.user_id == user_id, FixClaim.claim_id == claim_id, FixClaim.holder == holder]
    if (await db.execute(update(FixClaim).where(*mine).values(seen_at=now).execution_options(synchronize_session=False))).rowcount:
        await db.execute(update(FixClaim).where(*mine, FixClaim.state == "fixing").values(until=now + LAPSES_AFTER).execution_options(synchronize_session=False))
        return await db.commit()
    await db.rollback()
    raise Taken(None)


async def release(db: AsyncSession, user_id: str, claim_id: str, holder: str) -> None:
    await db.execute(delete(FixClaim).where(FixClaim.user_id == user_id, FixClaim.claim_id == claim_id, FixClaim.holder == holder))
    await db.commit()


async def may_tell(db: AsyncSession, e: Email, holder: str | None, state: str | None) -> bool:
    """Whether this computer's news about a fix counts, which is only while it holds the claim. The caller commits.

    Writing to the claim first keeps it locked until then, so a take-over can't slip in between. An app from before
    claims doesn't name itself, and counts while nobody holds one.
    """
    if holder is None:
        return not await holding(db, e.user_id, [mail_key(e)])
    now = _now()
    values: dict[str, Any] = {"seen_at": now}
    if state:
        values |= {"state": state, "until": None if state == "changed" else now + LAPSES_AFTER}
    mine = update(FixClaim).where(FixClaim.user_id == e.user_id, FixClaim.claim_id == id_of(holder, e.id), FixClaim.holder == holder)
    return bool((await db.execute(mine.values(**values).execution_options(synchronize_session=False))).rowcount)


async def settle(db: AsyncSession, p: Promise) -> None:
    """The bug is over, or nobody looks after it here any more. One that an agent still works on, or that another customer
    waits for, stays claimed. The caller commits."""
    waits = select(Promise.id).where(
        Promise.user_id == p.user_id, Promise.fix_email_id == p.fix_email_id, Promise.id != p.id, Promise.shipped_at.is_(None), Promise.told_at.is_(None), Promise.dropped_at.is_(None)
    )
    if p.fix_email_id and (await db.execute(waits.limit(1))).first() is None:
        done = delete(FixClaim).where(FixClaim.user_id == p.user_id, FixClaim.email_id == p.fix_email_id, FixClaim.state == "changed")
        await db.execute(done.execution_options(synchronize_session=False))


async def add_customer(db: AsyncSession, user: User, claim_id: str, holder: str, e: Email) -> FixClaim:
    """Someone else reported the same bug, and this computer is on it already."""
    first = (await db.execute(select(FixClaim).where(FixClaim.user_id == user.id, FixClaim.claim_id == claim_id, FixClaim.holder == holder).limit(1))).scalar_one_or_none()
    if first is None:
        raise Taken(None)
    row, user_id, key = {c.name: getattr(first, c.name) for c in FixClaim.__table__.columns}, user.id, mail_key(e)
    if not await _put(db, {**row, "key": key}, _now()):
        await db.rollback()
        raise Taken((await holding(db, user_id, [key])).get(key))
    return first


async def others(db: AsyncSession, user_id: str, e: Email) -> list[tuple[FixClaim, Email]]:
    """The fixes under way for other conversations, each with the email it was started from."""
    rows = await db.execute(select(FixClaim, Email).join(Email, Email.id == FixClaim.email_id).where(FixClaim.user_id == user_id, or_(FixClaim.until.is_(None), FixClaim.until >= _now())))
    found = {c.claim_id: (c, about) for c, about in rows if about.id != e.id and mail_key(about) != mail_key(e)}
    return list(found.values())


def out(c: FixClaim, e: Email | None, holder: str | None, fixed: bool = False) -> dict[str, Any]:
    return {
        "id": c.claim_id,
        "who": c.who,
        "mine": holder is not None and c.holder == holder,
        "state": c.state,
        "fixed": fixed,
        "started_at": c.started_at.isoformat(),
        "seen_at": c.seen_at.isoformat(),
        "lapsed": c.until is not None and c.until < _now(),
        "email_id": c.email_id,
        "name": (e.from_name or e.from_email or "someone") if e else "someone",
        "subject": e.subject if e else None,
    }


async def described(db: AsyncSession, c: FixClaim, holder: str | None) -> dict[str, Any]:
    q = select(Promise.id).where(Promise.user_id == c.user_id, Promise.fix_email_id == c.email_id, Promise.fixed_at.is_not(None), Promise.told_at.is_(None)).limit(1)
    return out(c, await db.get(Email, c.email_id), holder, fixed=(await db.execute(q)).first() is not None)
