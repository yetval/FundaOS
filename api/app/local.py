"""Runs the API inside the desktop app, for one founder on their own computer.

The app starts this as a child process and reads one line of JSON from its output: the port and the
access token. Both are new each time. It listens on 127.0.0.1 only, and stops when the app closes.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import secrets
import socket
import sqlite3
import sys
import threading
import time
from contextlib import closing
from pathlib import Path

DATABASES = {"demo": "demo.db", "company": "company.db"}


def account_name() -> str:
    try:
        import pwd

        return pwd.getpwuid(os.getuid()).pw_gecos.split(",")[0].strip()
    except (ImportError, KeyError):  # Windows, or an account without an entry
        return ""


def read_account(data_dir: Path) -> dict[str, str] | None:
    """Whose folder this is, written by the desktop app after a sign-in. None for the company without an account."""
    if data_dir.parent.name != "accounts":
        return None
    try:
        found = json.loads((data_dir / "account.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {k: str(found.get(k) or "") for k in ("email", "name")} if isinstance(found, dict) else {}


def read_keys(path: str) -> io.StringIO:
    """The keys file, however an editor saved it. The desktop app reads it the same way (server.rs)."""
    try:
        data = Path(path).read_bytes()
    except FileNotFoundError:
        return io.StringIO("")
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return io.StringIO(data.decode("utf-16", "replace"))
    try:
        return io.StringIO(data.decode("utf-8-sig"))
    except UnicodeDecodeError:
        return io.StringIO(data.decode("latin-1"))


def problem(database: str) -> dict[str, str] | None:
    """Why the database can't be opened, so the app can say it and offer yesterday's copy."""
    if not os.path.exists(database):
        return None
    try:
        with closing(sqlite3.connect(database, timeout=15)) as db:
            db.execute("SELECT count(*) FROM sqlite_master").fetchone()
            for (table,) in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
                db.execute(f'SELECT * FROM "{table}" LIMIT 1').fetchone()
    except sqlite3.OperationalError as exc:  # no permission, a full disk: another copy wouldn't open either
        return {"problem": "closed", "why": str(exc)}
    except sqlite3.DatabaseError as exc:
        return {"problem": "damaged", "why": str(exc)}
    return None


LOG = "server.log"
LOG_BYTES = 5_000_000


def trim_log() -> None:
    """Keep the end of a log that grew too long. The app opened it to append, so what comes next still goes to the end."""
    try:
        if os.path.getsize(LOG) <= LOG_BYTES:
            return
        with open(LOG, "rb") as f:
            f.seek(-LOG_BYTES // 5, os.SEEK_END)
            end = f.read().partition(b"\n")[2]
        os.truncate(LOG, 0)
        with open(LOG, "ab") as f:
            f.write(b"(older lines were dropped)\n" + end)
    except OSError as exc:
        print(f"[log] not trimmed: {exc}")


def keep_log_short() -> None:
    while True:
        trim_log()
        time.sleep(600)


def configure(data_dir: Path, mode: str, token: str) -> None:
    """Set everything the API reads from its environment. Must run before the API is imported."""
    from dotenv import dotenv_values, load_dotenv

    # The database holds sign-ins, so only this account may read what is written here.
    os.umask(0o077)
    data_dir.mkdir(parents=True, exist_ok=True)
    os.chdir(data_dir)
    for name in DATABASES.values():
        for part in ("", "-wal", "-shm"):
            if os.path.exists(name + part):
                os.chmod(name + part, 0o600)
    # An account has a folder of its own, accounts/<id>, and with it its own keys. Only how FundaOS is registered with
    # Google and the others is shared, because that says nothing about the founder.
    who = read_account(Path.cwd())
    if who is not None:
        shared = {k: v for k, v in dotenv_values(stream=read_keys("../../keys.env"), interpolate=False).items() if v and k.endswith(("_CLIENT_ID", "_CLIENT_SECRET"))}
        os.environ.update(shared)
    load_dotenv(stream=read_keys("keys.env"), override=True, interpolate=False)
    os.environ.update(
        {
            "AUTH_MODE": "dev",
            "DEV_TOKEN": token,
            "DEMO_MODE": "true" if mode == "demo" else "false",
            # Relative, so a home folder with unusual characters in its name can't break the address.
            "DATABASE_URL": f"sqlite+aiosqlite:///./{DATABASES[mode]}",
            "BACKUP_DIR": "backups" if mode == "company" else "",  # the sample company can always start over
        }
    )
    # Replies are signed with this name, so start from the one on the computer's account.
    name = (who or {}).get("name") or account_name()
    if mode == "company":
        os.environ.setdefault("DEV_USER_NAME", name)
        # Also a personal one, or the founder would pass for someone else in their own mail and meetings. That not everyone
        # at gmail.com is a colleague is known where that matters (services/meetings.py).
        address = (who or {}).get("email", "").strip().lower() or os.environ.get("GMAIL_ADDRESS", "").strip().lower()
        os.environ.setdefault("DEV_USER_EMAIL", address)
    elif name:
        os.environ.setdefault("DEV_USER_NAME", name)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--mode", choices=sorted(DATABASES), required=True)
    args = parser.parse_args()

    # Only the one line goes to the app. Everything else the server prints goes to its log.
    to_app = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)

    token = secrets.token_urlsafe(32)
    configure(args.data_dir, args.mode, token)

    if found := problem(DATABASES[args.mode]):
        print(f"[db] {DATABASES[args.mode]} can't be opened: {found['why']}", flush=True)
        print(json.dumps(found), file=to_app, flush=True)
        sys.exit(1)
    threading.Thread(target=keep_log_short, daemon=True).start()

    import uvicorn

    from app.main import app

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))

    class Server(uvicorn.Server):
        async def startup(self, sockets=None) -> None:
            await super().startup(sockets=sockets)
            if self.started:
                print(json.dumps({"port": sock.getsockname()[1], "token": token}), file=to_app, flush=True)
                to_app.close()

    server = Server(uvicorn.Config(app, access_log=False, timeout_graceful_shutdown=2))

    def stop_with_the_app() -> None:
        # The app holds the other end of stdin. It closes when the app quits, even if the app crashed.
        while os.read(0, 1024):
            pass
        server.should_exit = True
        threading.Timer(5, os._exit, args=(0,)).start()

    threading.Thread(target=stop_with_the_app, daemon=True).start()
    server.run(sockets=[sock])
    sys.stdout.flush()
    os._exit(0 if server.started else 1)


if __name__ == "__main__":
    main()
