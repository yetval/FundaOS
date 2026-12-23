"""Runs the API inside the desktop app, for one founder on their own computer.

The app starts this as a child process and reads one line of JSON from its output: the port and the
access token. Both are new each time. It listens on 127.0.0.1 only, and stops when the app closes.
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import socket
import sys
import threading
from pathlib import Path

DATABASES = {"demo": "demo.db", "company": "company.db"}


def account_name() -> str:
    try:
        import pwd

        return pwd.getpwuid(os.getuid()).pw_gecos.split(",")[0].strip()
    except (ImportError, KeyError):  # Windows, or an account without an entry
        return ""


def configure(data_dir: Path, mode: str, token: str) -> None:
    """Set everything the API reads from its environment. Must run before the API is imported."""
    from dotenv import load_dotenv

    # The database holds sign-ins, so only this account may read what is written here.
    os.umask(0o077)
    data_dir.mkdir(parents=True, exist_ok=True)
    os.chdir(data_dir)
    for name in DATABASES.values():
        if os.path.exists(name):
            os.chmod(name, 0o600)
    load_dotenv("keys.env", override=True, interpolate=False)
    os.environ.update(
        {
            "AUTH_MODE": "dev",
            "DEV_TOKEN": token,
            "DEMO_MODE": "true" if mode == "demo" else "false",
            # Relative, so a home folder with unusual characters in its name can't break the address.
            "DATABASE_URL": f"sqlite+aiosqlite:///./{DATABASES[mode]}",
        }
    )
    # Replies are signed with this name, so start from the one on the computer's account.
    name = account_name()
    if mode == "company":
        os.environ.setdefault("DEV_USER_NAME", name)
        address = os.environ.get("GMAIL_ADDRESS", "").strip().lower()
        # Everyone at the founder's domain counts as a colleague, which would be wrong for a personal address.
        personal = address.endswith(("@gmail.com", "@googlemail.com"))
        os.environ.setdefault("DEV_USER_EMAIL", "" if personal else address)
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
