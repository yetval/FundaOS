from __future__ import annotations

import asyncio
import sqlite3
from collections.abc import AsyncIterator
from contextlib import closing
from typing import Any

from sqlalchemy import event, inspect
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from .config import get_settings


class Base(DeclarativeBase):
    pass


def _make_engine():
    url = get_settings().database_url
    lite = url.startswith("sqlite")
    # Errors go to a log, and without hide_parameters they'd quote what was being saved: keys, mail, drafts.
    made = create_async_engine(url, hide_parameters=True, **({} if lite else {"pool_pre_ping": True}))
    if lite:
        event.listen(made.sync_engine, "connect", _set_up)
    return made


WAIT_MS = 15_000


def _set_up(connection: Any, _: Any) -> None:
    """Reading and writing at the same time, and waiting for a turn. Without these, a busy moment ends in "database is locked"."""
    cursor = connection.cursor()
    cursor.execute(f"PRAGMA busy_timeout={WAIT_MS}")
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.close()


engine = _make_engine()
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


async def init_db() -> None:
    from . import backup, models  # noqa: F401  (register tables)

    async with engine.connect() as conn:
        changes = await conn.run_sync(_will_change)
    if changes:  # the daily one is made once the app is open (worker.py), because a big database takes a while
        await asyncio.to_thread(backup.make, now=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(_add_missing_columns)


def _will_change(conn) -> bool:
    """Whether this version adds something to a database that already holds data."""
    inspector = inspect(conn)
    there = set(inspector.get_table_names())
    if "users" not in there:
        return False
    return any(t.name not in there or {c.name for c in t.columns} - {c["name"] for c in inspector.get_columns(t.name)} for t in Base.metadata.sorted_tables)


def scrub() -> None:
    """After deleting: SQLite only marks the space as free, so what was there could still be read from the file."""
    from . import backup

    file = backup.database()
    if not file or not file.exists():
        return
    try:
        with closing(sqlite3.connect(file, timeout=WAIT_MS / 1000, isolation_level=None)) as conn:
            conn.execute("VACUUM")
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    except sqlite3.Error as exc:
        print(f"[db] the file wasn't cleaned up: {exc}")


def _add_missing_columns(conn) -> None:
    """Add nullable columns that newer versions introduced to tables that already exist.

    Keeps existing databases working until proper migrations are set up.
    """
    inspector = inspect(conn)
    for table in Base.metadata.sorted_tables:
        if not inspector.has_table(table.name):
            continue
        existing = {c["name"] for c in inspector.get_columns(table.name)}
        for column in table.columns:
            if column.name in existing or not column.nullable or column.primary_key:
                continue
            col_type = column.type.compile(dialect=conn.dialect)
            conn.exec_driver_sql(f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {col_type}')
        for index in table.indexes:
            index.create(conn, checkfirst=True)


async def get_db() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session
