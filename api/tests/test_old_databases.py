"""Databases that earlier versions made. Every one has to open with everything in it.

old_schemas holds the tables of earlier versions, named by the day and the commit that brought them. After a change to
models.py that has shipped, add the new ones: `python -m tests.test_old_databases` prints them.
"""

import os
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from .test_local import quit_app, start

SCHEMAS = sorted((Path(__file__).parent / "old_schemas").glob("*.sql"))


def value(name: str, kind: str, n: int):
    kind = kind.upper()
    if name == "user_id":
        return "founder"
    if name == "monitor_id":
        return n
    if name == "url":
        return "http://127.0.0.1:9/"
    if "JSON" in kind:
        return {"workspace": '{"panels": [], "layout": []}', "log": "[]", "items": "[]", "metrics": "{}", "runway_plan": '{"hires": []}'}.get(name, "[]" if name.endswith(("s", "recipients")) else None)
    if "DATETIME" in kind:
        return "2026-12-20 10:00:00.000000"
    if kind in ("INTEGER", "BOOLEAN"):
        return 1
    if kind == "FLOAT":
        return 1000.5
    return {"status": "archived", "last_status": "down", "lane": "reply"}.get(name, f"{name} {n} caf\u00e9")


def fill(db: sqlite3.Connection) -> None:
    """Two rows in every table, with something in every column."""
    for (table,) in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
        columns = db.execute(f'PRAGMA table_info("{table}")').fetchall()
        for n in (1, 2) if table != "users" else (1,):
            row = [n if c[5] and c[2] == "INTEGER" else "founder" if table == "users" and c[5] else value(c[1], c[2], n) for c in columns]
            db.execute(f'INSERT INTO "{table}" VALUES ({", ".join("?" * len(row))})', row)
    db.commit()


def everything(file: Path) -> dict[str, list[dict]]:
    with closing(sqlite3.connect(file)) as db:
        db.row_factory = sqlite3.Row
        tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")]
        return {t: [dict(r) for r in db.execute(f'SELECT * FROM "{t}"')] for t in tables}


@pytest.mark.parametrize("schema", SCHEMAS, ids=lambda s: s.stem)
def test_a_database_of_an_earlier_version_opens_with_everything_in_it(tmp_path, schema):
    file = tmp_path / "company.db"
    with closing(sqlite3.connect(file)) as db:
        db.executescript(schema.read_text())
        fill(db)
    before = everything(file)
    process, http = start(tmp_path, "company")
    for path in ("/me", "/inbox", "/inbox?view=done", "/brief", "/updates", "/systems", "/runway/plan", "/promises", "/me/data"):
        assert http.get(path).status_code == 200, path
    assert http.patch("/me", json={"voice_notes": "Short"}).status_code == 200
    quit_app(process)

    after = everything(file)
    for table, rows in before.items():
        for old, new in zip(rows, after[table], strict=True):
            changed = {k for k, v in old.items() if new[k] != v}
            assert changed <= ({"voice_notes"} if table == "users" else set()), table
    # What it was before the change is beside it.
    (copy,) = (tmp_path / "backups").glob("company-*.db")
    assert everything(copy) == before
    with closing(sqlite3.connect(file)) as db:
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert "ix_emails_thread_id" in {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}


def test_every_new_column_can_be_added_to_a_table_that_has_rows():
    """Columns that can't be empty are skipped, and then every query on that table fails. This says so before it ships."""
    import app.models  # noqa: F401
    from app.db import Base

    for schema in SCHEMAS:
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript(schema.read_text())
            for table in Base.metadata.sorted_tables:
                there = {c[1] for c in db.execute(f'PRAGMA table_info("{table.name}")')}
                missing = [c.name for c in table.columns if there and c.name not in there and not c.nullable]
                assert not missing, f"{table.name}.{missing} can't be added to a database from {schema.stem}"


if __name__ == "__main__":
    os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///:memory:")
    from sqlalchemy import create_engine, text

    import app.models  # noqa: F401
    from app.db import Base

    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        Base.metadata.create_all(conn)
        print("\n".join(f"{sql};" for sql in conn.execute(text("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL")).scalars()))
