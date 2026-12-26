"""The background jobs: one that fails, or a founder whose mail doesn't answer, never stops the rest."""

import asyncio
from contextlib import suppress

import pytest

from app import worker
from app.models import User
from app.services import brief, inbox, raising, uptime

from .conftest import AUTH


@pytest.fixture
def rounds(client, monkeypatch):
    """Runs a loop for a few rounds, without the waiting in between."""
    client.get("/me", headers=AUTH)
    real, waits = asyncio.sleep, []

    async def run(loop, times: int):
        async def sleep(seconds):
            if seconds < 15:  # not the loop's own pause
                return await real(seconds)
            waits.append(seconds)
            if len(waits) >= times:
                raise asyncio.CancelledError
            await real(0)

        monkeypatch.setattr(worker.asyncio, "sleep", sleep)
        with suppress(asyncio.CancelledError):
            await loop()
        return waits

    return run


async def test_the_uptime_loop_goes_on_after_an_error(rounds, monkeypatch):
    done = []

    async def checks(_):
        done.append(1)
        if len(done) == 1:
            raise RuntimeError("the disk is full")

    monkeypatch.setattr(uptime, "run_all_checks", checks)
    assert await rounds(worker._uptime_loop, 3) == [60, 60, 60] and len(done) == 3


async def test_mail_that_fails_doesnt_cost_the_brief(rounds, monkeypatch):
    seen = {"copies": 0, "synced": [], "briefs": []}

    async def linked(_):
        return {"gmail": {"connected": True}}

    async def sync(_, user):
        seen["synced"].append(user.id)
        raise RuntimeError("Gmail said something odd")

    async def today(_, user, offset):
        seen["briefs"].append(user.id)
        raise RuntimeError("and so did the AI")

    async def never(*_):
        raise AssertionError("nothing was synced, so there is nothing to read")

    monkeypatch.setattr(worker, "connection_status", linked)
    monkeypatch.setattr(worker, "_brief_is_due", lambda *_: True)
    monkeypatch.setattr(worker.backup, "make", lambda: seen.update(copies=seen["copies"] + 1))
    monkeypatch.setattr(inbox, "sync", sync)
    monkeypatch.setattr(raising, "scan", never)
    monkeypatch.setattr(brief, "today", today)
    assert await rounds(worker._inbox_and_brief_loop, 2) == [600, 600]
    assert seen["copies"] == 2 and seen["synced"].count("founder") == 2 and seen["briefs"].count("founder") == 2


def test_the_brief_is_due_from_five_in_the_morning_where_the_founder_is():
    from datetime import datetime, timezone

    at = lambda hour: datetime(2026, 12, 25, hour, tzinfo=timezone.utc)  # noqa: E731
    new_york = User(tz_offset=-300)
    assert not worker._brief_is_due(new_york, 11, at(9)) and worker._brief_is_due(new_york, 11, at(10))
    assert worker._brief_is_due(User(), 11, at(11)) and not worker._brief_is_due(User(), 11, at(10))
