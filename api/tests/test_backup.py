"""The database file: settings that keep it from locking, copies of it, and what deleting leaves behind."""

import asyncio
import json
import os
import sqlite3
import stat
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path

import pytest
from sqlalchemy import text

from app import backup, db, local
from app.config import get_settings

from .test_local import API, quit_app, start

AUTHORS = "CREATE TABLE users (id TEXT); INSERT INTO users VALUES ('ada')"


@pytest.fixture
def home(tmp_path, monkeypatch):
    """A folder like the app's, with a database in it."""
    monkeypatch.setattr(get_settings(), "database_url", f"sqlite+aiosqlite:///{tmp_path}/company.db")
    monkeypatch.setattr(get_settings(), "backup_dir", str(tmp_path / "backups"))
    with closing(sqlite3.connect(tmp_path / "company.db")) as conn:
        conn.executescript(AUTHORS)
    return tmp_path


def older(copy: Path, days: float) -> Path:
    """The same copy, as if it was made some days ago."""
    at = time.time() - days * backup.DAY
    to = copy.with_name(f"company-{time.strftime('%Y%m%dT%H%M%S', time.gmtime(at))}.db")
    copy.rename(to)
    os.utime(to, (at, at))
    return to


def test_three_copies_a_day_apart_and_only_for_this_account(home):
    first = backup.make()
    assert first and backup.make() is None
    if os.name != "nt":
        assert stat.S_IMODE(first.stat().st_mode) == 0o600 and stat.S_IMODE(first.parent.stat().st_mode) == 0o700
    for day in (4, 3, 2, 1.1):
        older(backup.copies()[0], day)
        assert backup.make()
    kept = backup.copies()
    assert len(kept) == 3 and os.listdir(home / "backups") and not list((home / "backups").glob("*.new"))
    with closing(sqlite3.connect(kept[0])) as conn:
        assert conn.execute("SELECT id FROM users").fetchall() == [("ada",)]
    # Before a change to the tables there is always a fresh one. It takes the place of the one from today.
    assert backup.make(now=True) and len(backup.copies()) == 3 and backup.copies()[1:] == kept[1:]


def test_a_copy_of_a_damaged_file_never_pushes_out_a_good_one(home):
    good = older(backup.make(), 2)
    with closing(sqlite3.connect(home / "company.db")) as conn:
        conn.executescript("CREATE TABLE big (x); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) INSERT INTO big SELECT hex(randomblob(500)) FROM n")
    with open(home / "company.db", "r+b") as f:
        f.seek(4096 * 40)
        f.write(b"\xff" * 4096 * 3)
    assert backup.make() is None and backup.copies() == [good]


def test_no_copies_without_a_folder_for_them(home, monkeypatch):
    monkeypatch.setattr(get_settings(), "backup_dir", None)
    assert backup.make(now=True) is None
    backup.forget()
    monkeypatch.setattr(get_settings(), "database_url", "postgresql+asyncpg://x/y")
    assert backup.database() is None


async def test_writing_waits_for_its_turn(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), "database_url", f"sqlite+aiosqlite:///{tmp_path}/a.db")
    engine = db._make_engine()
    async with engine.begin() as conn:
        assert (await conn.execute(text("PRAGMA journal_mode"))).scalar() == "wal"
        assert (await conn.execute(text("PRAGMA busy_timeout"))).scalar() == db.WAIT_MS
        await conn.execute(text("CREATE TABLE t (x)"))

    async def write(n):
        async with engine.begin() as conn:
            await conn.execute(text("INSERT INTO t VALUES (:n)"), {"n": n})
            await asyncio.sleep(0.01)

    await asyncio.gather(*(write(n) for n in range(60)))
    async with engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM t"))).scalar() == 60
    await engine.dispose()
    assert sorted(os.listdir(tmp_path)) == ["a.db"]  # one file again, safe to copy


async def test_errors_never_quote_what_was_saved(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), "database_url", f"sqlite+aiosqlite:///{tmp_path}/a.db")
    engine = db._make_engine()
    with pytest.raises(Exception) as failed:
        async with engine.begin() as conn:
            await conn.execute(text("INSERT INTO nowhere VALUES (:key)"), {"key": "sk-secret"})
    await engine.dispose()
    assert "nowhere" in str(failed.value) and "sk-secret" not in str(failed.value)


@pytest.mark.parametrize("path,left", [("/me/mail", 1), ("/me", 0)])
def test_deleting_covers_the_copies_and_the_free_space(tmp_path, path, left):
    process, http = start(tmp_path, "company")
    http.get("/me")
    quit_app(process)
    with closing(sqlite3.connect(tmp_path / "company.db")) as conn:
        conn.executemany("INSERT INTO emails (id, user_id, body, draft_sources, status) VALUES (?, 'founder', ?, '[]', 'new')", [(str(n), "very private words " * 50) for n in range(50)])
        conn.commit()
    (tmp_path / "backups").mkdir()
    (tmp_path / "backups" / "company-20261224T080000.db").write_bytes((tmp_path / "company.db").read_bytes())
    process, http = start(tmp_path, "company")
    holds = lambda: [f.name for f in tmp_path.rglob("*") if f.is_file() and b"very private words" in f.read_bytes()]  # noqa: E731
    assert len(holds()) == 2
    (tmp_path / "backups" / "damaged-1.db").write_bytes(b"very private words")
    assert http.request("DELETE", path, json={"keys_too": True}).status_code == 200
    assert holds() == [] and len(list((tmp_path / "backups").glob("*"))) == left
    quit_app(process)
    assert not (tmp_path / "company.db-wal").exists()


def test_a_damaged_database_says_so_in_words(tmp_path):
    process, _ = start(tmp_path, "company")
    quit_app(process)
    with open(tmp_path / "company.db", "r+b") as f:
        f.write(b"\0" * 4096)
    done = subprocess.run([sys.executable, "-m", "app.local", "--data-dir", str(tmp_path), "--mode", "company"], cwd=API, stdin=subprocess.DEVNULL, capture_output=True, text=True)
    assert done.returncode == 1 and json.loads(done.stdout) == {"problem": "damaged", "why": "file is not a database"}
    assert (tmp_path / "company.db").read_bytes()[:4096] == b"\0" * 4096  # left as it was


@pytest.mark.parametrize("encoding,name", [("utf-8", "é"), ("utf-8-sig", "é"), ("latin-1", "é"), ("utf-16", "日本")])
def test_the_keys_file_is_read_however_it_was_saved(tmp_path, encoding, name):
    (tmp_path / "keys.env").write_bytes(f"# {name}\nSTRIPE_API_KEY=rk_x\n".encode(encoding))
    assert local.read_keys(str(tmp_path / "keys.env")).read() == f"# {name}\nSTRIPE_API_KEY=rk_x\n"
    process, http = start(tmp_path, "company")
    assert http.get("/connections").json()["providers"]["stripe"]["connected"]
    quit_app(process)


def test_a_long_log_keeps_its_end(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(local, "LOG_BYTES", 10_000)
    with open("server.log", "ab") as log:
        for n in range(2000):
            log.write(f"line {n}\n".encode())
        log.flush()
        local.trim_log()
        log.write(b"next\n")
    lines = Path("server.log").read_text().splitlines()
    assert lines[0].startswith("(older") and lines[-2:] == ["line 1999", "next"] and os.path.getsize("server.log") < 3000
    assert lines[1].startswith("line ")
