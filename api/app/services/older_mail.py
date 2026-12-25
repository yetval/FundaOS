"""Opening an email the inbox never had. The raise reads half a year of mail, and the inbox starts a few days back."""

from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from ..integrations import gmail
from ..models import Email, User
from . import inbox

_locks: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)  # a screen asks for the same email twice at once
# Mail this new may still be on its way to the inbox, where it has to be sorted like any other.
RECENT = timedelta(days=30)


def _letters(user: User) -> dict[str, str | None]:
    """The emails the raise page links to, and when each came. No other id is ever looked up."""
    found = (user.fundraise or {}).get("found") or {}
    return {last["id"]: last.get("at") for i in found.get("investors") or [] if (last := i.get("last")) and last.get("id")}


def _is_recent(at: str | None) -> bool:
    return not at or datetime.now(timezone.utc) - datetime.fromisoformat(at) < RECENT


async def find(db: AsyncSession, user: User, email_id: str) -> Email | None:
    """The stored email, or one of an investor's from the mailbox, kept with the mail that is done. FYI and done, it is
    in no lane, and in none of the counts of leads, bugs and mail that waits."""
    if e := await inbox.stored(db, user, email_id):
        return e
    letters = _letters(user)
    if email_id not in letters:
        return None
    async with _locks[user.id]:
        if not (e := await inbox.stored(db, user, email_id)) and _is_recent(letters[email_id]):
            await inbox.sync(db, user)
            e = await inbox.stored(db, user, email_id)
        if e:
            return e
        r = await gmail.fetch(user.id, email_id)
        if r is None:
            return None
        taken = await db.get(Email, email_id)  # another founder reads the same mailbox
        e = Email(
            id=inbox.own_id(user, email_id) if taken else email_id, user_id=user.id, thread_id=r.thread_id, message_id_header=r.message_id_header, from_name=r.from_name, from_email=r.from_email, to=r.to, reply_to=r.reply_to,
            subject=r.subject, snippet=r.snippet, body=r.body, received_at=r.received_at, status="archived", lane="fyi", draft_sources=[],
        )
        db.add(e)
        await db.commit()
        return e
