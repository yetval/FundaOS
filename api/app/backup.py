"""Copies of the founder's database on their own computer: three at most, a day apart.

They hold what the database holds, mail and keys included. So they sit in the same folder as it, with the same
permissions, and deleting mail or the account deletes them too. The desktop app puts one back (app/src-tauri/src/server.rs).
"""

from __future__ import annotations

import os
import shutil
import sqlite3
import threading
import time
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy.engine import make_url

from .config import get_settings

KEEP = 3
DAY = 24 * 3600
_turn = threading.Lock()  # a copy that was under way must not turn up after everything was deleted


def database() -> Path | None:
    """The database file, or None when it isn't one."""
    url = make_url(get_settings().database_url)
    if not url.drivername.startswith("sqlite") or not url.database or url.database == ":memory:":
        return None
    return Path(url.database)


def folder() -> Path | None:
    """Where the copies are. None where none are made: on a server, and for the sample company."""
    name = get_settings().backup_dir
    return Path(name) if name and database() else None


def copies() -> list[Path]:
    """The newest first. Their names sort by time."""
    here = folder()
    return sorted(here.glob("company-*.db"), reverse=True) if here else []


def _copy(to: Path) -> None:
    """A copy as of one moment, also while the database is being written to."""
    with closing(sqlite3.connect(f"{database().resolve().as_uri()}?mode=ro", uri=True, timeout=15)) as source, closing(sqlite3.connect(to)) as copy:
        source.backup(copy)
        copy.execute("PRAGMA journal_mode=DELETE")  # one file, with nothing beside it
        found = copy.execute("PRAGMA quick_check(1)").fetchone()[0]
        if found != "ok":  # a copy of a damaged file must not push out a good one
            raise sqlite3.DatabaseError(found)


def make(*, now: bool = False) -> Path | None:
    """Copy the database when the last copy is a day old. With `now`, always: the newest copy makes way if it's from today."""
    with _turn:
        return _make(now)


def _make(now: bool) -> Path | None:
    here, source = folder(), database()
    if not here or not source or not source.exists() or not source.stat().st_size:
        return None
    today = [c for c in copies() if time.time() - c.stat().st_mtime < DAY]
    if today and not now:
        return None
    here.mkdir(mode=0o700, exist_ok=True)
    temp = here / "copying.new"
    try:
        temp.unlink(missing_ok=True)
        if shutil.disk_usage(here).free < 2 * source.stat().st_size + 100_000_000:
            raise OSError("not enough room on the disk")
        os.close(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
        _copy(temp)
        done = here / f"company-{datetime.now(timezone.utc):%Y%m%dT%H%M%S}.db"
        os.replace(temp, done)
    except (OSError, sqlite3.Error) as exc:  # the app opens without one
        print(f"[backup] no copy made: {exc}")
        temp.unlink(missing_ok=True)
        return None
    for old in [*(c for c in today if c != done), *copies()[KEEP:]]:
        old.unlink(missing_ok=True)
    return done


def forget() -> None:
    """Delete every copy, and what was set aside when one was put back."""
    with _turn:
        if here := folder():
            shutil.rmtree(here, ignore_errors=True)
