"""A reply, a follow-up or an investor update on its way to Gmail, and what can be said about it at each moment.

    moment                              the row's `sending`     state         what the app may say
    nothing is on its way               as before the try       None          it wasn't sent, "Send now"
    Gmail has been given it             when, and what          "sending"     it is being sent
    Gmail turned it down                as before the try       None          it wasn't sent, and why
    no answer came, or the server died  when, and what          "unknown"     it may have gone out, look in Sent. "It went out" or "Send again"
    Gmail took it, saving it failed     when, and what          "went_out"    it went out, and isn't written down. "Write it down"
    saved                               empty, and marked sent  None          it was sent

`sending` is saved before Gmail hears of the email, and emptied in the same commit that marks it as sent. So a server that
died in between finds the mark when it is back, and never takes "not marked as sent" for "not sent". A mark that is left
over blocks nothing: the founder says what became of it, or sends again. Gmail looks in Sent first, so the same text
doesn't go out twice (integrations/gmail.py). The app reads this in app/src/lib/whatWent.ts.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Literal

from sqlalchemy import inspect
from sqlalchemy.ext.asyncio import AsyncSession

from ..integrations.client import MayHaveGone, NotConnected, ProviderError
from ..integrations.gmail_imap import UNKNOWN
from ..models import Email, InvestorUpdate, Promise

log = logging.getLogger("uvicorn.error")

Row = Email | Promise | InvestorUpdate
State = Literal["sending", "unknown", "went_out"]
Key = tuple[str, Any]

SAVE_AGAIN = (0, 1, 3)  # seconds to wait before each try to write down what went out

_on_its_way: set[Key] = set()
_went_out: set[Key] = set()


class AlreadySent(RuntimeError):
    pass


class NotSaved(RuntimeError):
    """It went out, and only writing that down failed."""

    def __init__(self) -> None:
        super().__init__("It went out, but FundaOS couldn't write that down.")


def _key(row: Row) -> Key:
    """Not from `row.id`: a failed save has emptied the row, and reading it would ask the database."""
    return row.__tablename__, inspect(row).identity[0]


def _is_sent(row: Row) -> bool:
    return row.told_at is not None if isinstance(row, Promise) else row.status == "sent"


def state(row: Row) -> State | None:
    key = _key(row)
    if key in _on_its_way:
        return "sending"
    if not row.sending or _is_sent(row):
        return None
    return "went_out" if key in _went_out else "unknown"


def out(row: Row) -> dict[str, Any] | None:
    """What the app is told. None means for sure that nothing is on its way and that nothing may have gone out."""
    now, mark = state(row), row.sending or {}
    return {"state": now, "at": mark.get("at"), "body": mark.get("body")} if now else None


@contextmanager
def only(*rows: Row, busy: str) -> Iterator[None]:
    """One try at a time."""
    keys = {_key(r) for r in rows}
    if keys & _on_its_way:
        raise AlreadySent(busy)
    _on_its_way.update(keys)
    try:
        yield
    finally:
        _on_its_way.difference_update(keys)


def may_go(row: Row, again: bool | None) -> None:
    """Stops a try that doesn't know about an earlier one. An app from before this was kept leaves `again` out, and has no
    way to answer, so it isn't stopped."""
    if _key(row) in _went_out and row.sending:
        raise AlreadySent("It already went out")
    if row.sending and again is False:
        raise AlreadySent("It may have gone out already. Look in Sent in Gmail before you send it again.")


async def through(db: AsyncSession, row: Row, what: dict[str, Any], deliver: Callable[[], Awaitable[Any]], save: Callable[[datetime], Awaitable[None]], fresh: Callable[[], Awaitable[None]]) -> None:
    """Hand it to Gmail, then `save` that it went out. `fresh` reads the rows again after a save that failed."""
    before, now = row.sending, datetime.now(timezone.utc)
    row.sending = {"at": now.isoformat(), **what}
    await db.commit()  # when this fails nothing has started, and that is what the app is told
    try:
        await deliver()
    except MayHaveGone:
        raise
    except (ProviderError, NotConnected):
        await _put_back(db, row, before)
        raise
    except Exception as exc:
        log.exception("sending failed in a way nobody planned for")
        raise MayHaveGone(UNKNOWN) from exc
    for wait in SAVE_AGAIN:
        await asyncio.sleep(wait)
        try:
            if wait:
                await fresh()
            await save(now)
            _went_out.discard(_key(row))
            return
        except Exception as exc:
            log.error("an email went out and couldn't be saved: %s", exc.__class__.__name__)
            await _roll_back(db)
    _went_out.add(_key(row))
    raise NotSaved


async def _roll_back(db: AsyncSession) -> None:
    try:
        await db.rollback()
    except Exception as exc:
        log.error("rolling back failed: %s", exc.__class__.__name__)


async def _put_back(db: AsyncSession, row: Row, before: dict[str, Any] | None) -> None:
    """Gmail said no to this try. One before it may still have gone out. When this can't be saved, the mark says that nobody
    knows, which is less than is known and not wrong."""
    try:
        row.sending = before
        await db.commit()
    except Exception as exc:
        log.error("a try to send that failed couldn't be taken off: %s", exc.__class__.__name__)
        await _roll_back(db)


async def settle(row: Row, save: Callable[[dict[str, Any], datetime], Awaitable[None]]) -> None:
    """The founder says that it went out. What is written down is what Gmail was given then, not what was typed since."""
    if _is_sent(row):
        return
    if not (mark := row.sending):
        raise ValueError("Nothing was on its way")
    await save(mark, datetime.fromisoformat(mark["at"]))
    _went_out.discard(_key(row))
