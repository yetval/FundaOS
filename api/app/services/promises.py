"""Customers who reported a problem and haven't heard that it is over.

A promise starts when the founder answers a bug report or starts a fix for one, and ends when the customer was told or
the founder drops it. The stages are facts: when a fix started, when the repo changed, when the founder said it is
fixed, when they said it is live, when the customer was told. What isn't known stays open, and the app asks.
"""

from __future__ import annotations

import asyncio
import re
import time
from collections import defaultdict
from collections.abc import Collection
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..integrations import github
from ..integrations.client import NotConnected, ProviderError
from ..models import Email, FixClaim, Promise, User
from . import claims, inbox, sending
from .meetings import keywords

# Two windows can report the same start at once.
_locks: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)

OPEN = and_(Promise.told_at.is_(None), Promise.dropped_at.is_(None))


def _now() -> datetime:
    return datetime.now(timezone.utc)


def is_open(p: Promise) -> bool:
    return p.told_at is None and p.dropped_at is None


def _about(e: Email):
    """Promises about this email, or about an earlier one from the same conversation."""
    same = Promise.email_id == e.id
    return and_(Promise.user_id == e.user_id, or_(same, Promise.thread_id == e.thread_id) if e.thread_id else same)


async def mail_of(db: AsyncSession, p: Promise) -> list[Email]:
    """The report and what the same person wrote in that conversation since, newest first. Not what came before it, which
    can be a bug that was fixed already."""
    first = await db.get(Email, p.email_id)
    if first is None or first.user_id != p.user_id:
        return []
    if not first.thread_id or not first.from_email:
        return [first]
    q = select(Email).where(Email.user_id == p.user_id, Email.thread_id == first.thread_id, func.lower(Email.from_email) == first.from_email.lower())
    if first.received_at:
        q = q.where(or_(Email.id == first.id, Email.received_at >= first.received_at))
    return sorted((await db.execute(q)).scalars(), key=lambda e: (e.received_at is not None, e.received_at, e.id), reverse=True)


async def open_for(db: AsyncSession, e: Email) -> Promise | None:
    """The open promise that this email is part of."""
    rows = (await db.execute(select(Promise).where(_about(e), OPEN).order_by(Promise.id.desc()))).scalars()
    for p in rows:
        if p.email_id == e.id or any(m.id == e.id for m in await mail_of(db, p)):
            return p
    return None


async def _start(db: AsyncSession, user: User, e: Email) -> Promise:
    p = Promise(user_id=user.id, email_id=e.id, thread_id=e.thread_id)
    db.add(p)
    return p


async def replied(db: AsyncSession, user: User, e: Email, bug: bool) -> None:
    """A reply went out. The caller commits, so the two are saved together or not at all."""
    if not bug:
        return
    p = await open_for(db, e)
    if p is None:
        # Dropped means it isn't a bug, or the founder looks after it somewhere else.
        if (await db.execute(select(Promise.id).where(_about(e), Promise.dropped_at.is_not(None)).limit(1))).first():
            return
        p = await _start(db, user, e)
    p.bug = True


async def fix_news(db: AsyncSession, user: User, e: Email, news: str, commits: list[str], files: int, holder: str | None = None) -> None:
    """What the founder's computer knows about the fix: it started, the repo changed, the change is gone again, or it was
    closed with nothing changed. Raises claims.Taken when another computer has the fix by now."""
    async with _locks[user.id]:
        changed = news == "ready" and bool(commits or files)
        user_id, key = user.id, claims.mail_key(e)
        if not await claims.may_tell(db, e, holder, {"started": "fixing", "undone": "fixing"}.get(news, "changed" if changed else None)):
            await db.rollback()
            raise claims.Taken((await claims.holding(db, user_id, [key])).get(key))
        p = await open_for(db, e)
        mine = delete(FixClaim).where(FixClaim.user_id == user_id, FixClaim.claim_id == claims.id_of(holder or "", e.id))
        if news in ("started", "ready"):
            if p is None:
                if news == "ready" and (await db.execute(select(Promise.id).where(_about(e)).limit(1))).first():
                    await db.execute(mine)  # dropped, or told in another window, so nobody waits for it
                    return await db.commit()
                p = await _start(db, user, e)
            p.fix_email_id = e.id
            p.fix_started_at = p.fix_started_at or _now()
            if news == "started" and not p.shipped_at:
                p.fixed_at = None  # they are at it again, so it isn't
                p.pr = p.pr and {**p.pr, "no": True}
        # Others who reported the same bug wait for the same fix.
        same = select(Promise).where(Promise.user_id == user.id, OPEN, Promise.fix_email_id == e.id)
        for each in {x.id or 0: x for x in [*(await db.execute(same)).scalars(), *([p] if p else [])]}.values():
            await _hear(db, each, news, commits, files)
        if news == "stopped" and not (p and p.commits):
            await db.execute(mine)
        elif news == "ready" and p and p.shipped_at:
            await claims.settle(db, p)
        await db.commit()


async def _hear(db: AsyncSession, p: Promise, news: str, commits: list[str], files: int) -> None:
    if p.shipped_at:
        return
    if news == "ready" and (commits or files):
        seen = {c["subject"]: c["seen"] for c in p.commits or []}
        # On another branch the commits are out of sight, and still there.
        p.commits = [{"subject": c, "seen": seen.get(c) or _now().isoformat()} for c in dict.fromkeys(commits)] or p.commits
        p.files = files
        p.ready_at = p.ready_at or _now()
    elif news in ("undone", "stopped") and not p.commits:
        p.ready_at = p.fixed_at = p.files = None
        if news == "stopped":
            p.fix_started_at = p.fix_email_id = None
            if not p.bug:  # all it stood on was the fix
                await db.delete(p)


async def join_fix(db: AsyncSession, user: User, claim_id: str, holder: str, e: Email) -> None:
    """Another customer waits for a fix that is under way."""
    async with _locks[user.id]:
        claim = await claims.add_customer(db, user, claim_id, holder, e)
        p = await open_for(db, e) or await _start(db, user, e)
        first = (await db.execute(select(Promise).where(Promise.user_id == user.id, OPEN, Promise.fix_email_id == claim.email_id).limit(1))).scalar_one_or_none()
        p.bug = True  # they told us about it, whatever becomes of this fix
        p.fix_email_id, p.fix_started_at = claim.email_id, claim.started_at
        if first:
            p.ready_at, p.commits, p.files = first.ready_at, first.commits, first.files
        await db.commit()


async def change(db: AsyncSession, p: Promise, changes: dict[str, Any]) -> None:
    now = _now()
    if changes.get("seen") and p.told_at:
        p.seen_at = p.seen_at or now
    if "dropped" in changes and not p.told_at:
        if changes["dropped"]:
            p.dropped_at = p.dropped_at or now
            await claims.settle(db, p)
        elif p.dropped_at and not ((e := await db.get(Email, p.email_id)) and await open_for(db, e)):
            p.dropped_at = None  # unless a new one took its place
    if is_open(p):
        if "fixed" in changes:
            p.fixed_at = (p.fixed_at or now) if changes["fixed"] else None
            if changes["fixed"] and (changes.get("commits") or changes.get("files")):  # the ones the founder picked, and no others
                seen = {c["subject"]: c["seen"] for c in p.commits or []}
                p.commits = [{"subject": c, "seen": seen.get(c) or now.isoformat()} for c in dict.fromkeys(changes.get("commits") or [])] or None
                p.files, p.ready_at = changes.get("files") or p.files, p.ready_at or now
        if "shipped" in changes:
            p.shipped_at = (p.shipped_at or now) if changes["shipped"] else None
            if changes["shipped"]:
                await claims.settle(db, p)
        if "draft" in changes:
            p.draft, p.draft_sources = changes["draft"], changes.get("draft_sources") or []
    await db.commit()


async def write(db: AsyncSession, user: User, p: Promise, e: Email, fix: inbox.Fix | None) -> None:
    """Draft the follow-up from what changed."""
    before = p.draft
    if fix is None and p.commits:
        fix = inbox.Fix(commits=[c["subject"] for c in p.commits][:20])
    text, sources = await inbox.compose(user, e, fix, shipped=True)
    await db.refresh(p)
    if is_open(p) and p.draft == before:  # typed in, or sent, while the AI was writing
        p.draft, p.draft_sources = text, sources
        await db.commit()


def _same(a: str | None, b: str) -> bool:
    return " ".join((a or "").split()) == " ".join(b.split())


async def tell(db: AsyncSession, user: User, p: Promise, e: Email, body: str, again: bool | None = None) -> None:
    """Send the follow-up, in the same conversation. The first reply stays as it was. `again` as in inbox.send."""
    if not e.from_email:
        raise ValueError("This email has no sender address to reply to")

    async def fresh() -> None:
        for row in (user, p, e):
            await db.refresh(row)

    with sending.only(p, e, busy="This reply is already being sent"):
        await db.refresh(p)
        await db.refresh(e)
        if p.told_at:
            raise sending.AlreadySent("Already sent")
        if p.dropped_at or not p.shipped_at:
            raise ValueError("This was changed in another window. Open the email again.")
        sending.may_go(p, again)
        # Gmail tells two emails apart by what they say, so this one would pass for the first and never go out.
        if e.status == "sent" and any(_same(text, body) for text in [e.draft, *(f["body"] for f in await follow_ups(db, e))]):
            raise ValueError("Not sent. It says the same as the reply you already sent.")
        await sending.through(db, p, {"body": body, "email_id": e.id}, lambda: inbox.deliver(user, e, body), lambda at: _save_told(db, p, e, body, at), fresh)


async def _save_told(db: AsyncSession, p: Promise, e: Email, body: str, at: datetime) -> None:
    await db.refresh(p)
    await db.refresh(e)
    p.told_at, p.told_email_id, p.sending = at, e.id, None
    await claims.settle(db, p)
    if e.status == "sent":
        p.draft = body
    else:
        inbox.mark_sent(e, body, at)
        p.draft = None
    await db.commit()


async def went_out(db: AsyncSession, p: Promise) -> None:
    """The founder found the follow-up in Sent, or knows from us that it went out."""
    with sending.only(p, busy="This reply is still being sent"):
        await db.refresh(p)
        e = await db.get(Email, (p.sending or {}).get("email_id") or p.email_id)
        if e is None:
            raise ValueError("The email it answers is gone")
        await sending.settle(p, lambda mark, at: _save_told(db, p, e, mark["body"], at))


async def follow_ups(db: AsyncSession, e: Email) -> list[dict[str, Any]]:
    """What was sent after the first reply, oldest first."""
    q = select(Promise).where(Promise.user_id == e.user_id, Promise.told_email_id == e.id, Promise.draft.is_not(None)).order_by(Promise.told_at)
    return [{"body": p.draft, "sent_at": p.told_at.isoformat()} for p in (await db.execute(q)).scalars()]


async def on_home(db: AsyncSession, user: User) -> list[tuple[Promise, list[Email]]]:
    """What Home shows, oldest first: every open promise, and the told ones it hasn't said so about yet."""
    q = select(Promise).where(Promise.user_id == user.id, Promise.dropped_at.is_(None), or_(Promise.told_at.is_(None), Promise.seen_at.is_(None)))
    rows = [(p, await mail_of(db, p)) for p in (await db.execute(q.order_by(Promise.id))).scalars()]
    return [(p, mail) for p, mail in rows if mail]


async def waiting_line(db: AsyncSession, user: User) -> str | None:
    """The brief's first line when nothing else is urgent, or None when nobody waits."""
    left = [(p, mail[0]) for p, mail in await on_home(db, user) if is_open(p)]
    if not left:
        return None
    people = {(e.from_email or e.id).lower(): e.from_name or e.from_email or "Someone" for _, e in left}
    if len(people) > 1:
        return f"{len(people)} customers are still waiting on a fix."
    name = next(iter(people.values()))
    if all(p.shipped_at for p, _ in left):
        if any(sending.state(p) for p, _ in left):
            return f"{name} may not have heard that it's fixed."
        return f"{name} hasn't heard that it's fixed."
    return f"{name} is still waiting on {'a fix' if len(left) == 1 else f'{len(left)} fixes'}."


# ---- Merged pull requests ----

CHECK_SECONDS = 120
MAX_DAYS = 30
_checked: dict[str, float] = {}


def _title(text: str) -> str:
    """A title without the number GitHub adds when it squashes."""
    return " ".join(re.sub(r"\s*\(#\d+\)\s*$", "", text).lower().split())


def shipped_by(p: Promise, subjects: Collection[str | None], merged: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The merged pull request that clearly holds this fix, or None. Merged isn't live: the founder says when it is.

    Clearly means: the fix is one commit, made on the founder's computer before the merge, the pull request carries
    exactly its title, no other one does, and that title shares a word with what the customer wrote about. Commits that
    arrive with a pull, and a title that is only alike, are not enough.
    """
    found = []
    for pr in merged:
        at = datetime.fromisoformat(pr["merged_at"])
        mine = [c["subject"] for c in p.commits or [] if datetime.fromisoformat(c["seen"]) < at]
        if len(mine) != 1 or not p.fix_started_at or at <= p.fix_started_at or _title(mine[0]) != _title(pr["title"]):
            continue
        words = {w.lower() for s in subjects for w in keywords(s).split()}
        if words & set(re.findall(r"[a-z]{3,}", _title(pr["title"]))):
            found.append(pr)
    return found[0] if len(found) == 1 else None


async def look_for_merges(db: AsyncSession, user: User) -> None:
    """Note which merged pull request holds a fix. Asks GitHub every couple of minutes at most."""
    waiting = [(p, mail) for p, mail in await on_home(db, user) if is_open(p) and p.ready_at and p.commits and not p.shipped_at and not p.pr]
    if not waiting or time.monotonic() - _checked.get(user.id, -CHECK_SECONDS) < CHECK_SECONDS:
        return
    _checked[user.id] = time.monotonic()
    since = min(p.fix_started_at or p.ready_at for p, _ in waiting)
    days = min(MAX_DAYS, (_now() - since) // timedelta(days=1) + 1)
    try:
        activity = await github.recent_activity(user.id, list(user.github_repos or []), days=days)
    except (NotConnected, ProviderError, httpx.HTTPError):
        return
    merged = [pr for r in activity["repos"] for pr in r["merged_pull_requests"]]
    for p, mail in waiting:
        if not (pr := shipped_by(p, [e.subject for e in mail], merged)):
            continue
        await db.refresh(p)
        if is_open(p) and not p.shipped_at and not p.pr:
            p.pr = {"number": pr["number"], "title": pr["title"], "url": pr["url"]}
    await db.commit()
