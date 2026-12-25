"""The server that runs inside the desktop app, started the way the app starts it."""

import json
import os
import subprocess
import sys
from pathlib import Path

import httpx
import pytest

API = Path(__file__).parents[1]


def start(data: Path, mode: str) -> tuple[subprocess.Popen, httpx.Client]:
    env = {k: v for k, v in os.environ.items() if k not in {"DATABASE_URL", "DEV_USER_NAME", "STRIPE_API_KEY"}}
    process = subprocess.Popen(
        [sys.executable, "-m", "app.local", "--data-dir", str(data), "--mode", mode],
        cwd=API,
        env={**env, "RUN_WORKER": "false"},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    )
    ready = json.loads(process.stdout.readline())
    return process, httpx.Client(base_url=f"http://127.0.0.1:{ready['port']}", headers={"Authorization": f"Bearer {ready['token']}"})


def quit_app(process: subprocess.Popen) -> None:
    process.stdin.close()
    assert process.wait(10) == 0


@pytest.mark.parametrize("mode", ["demo", "company"])
def test_starts_on_its_own_and_stops_with_the_app(tmp_path, mode):
    awkward = "it's 100% #1" if os.name == "nt" else "it's 100% #1?"  # Windows has no ? in names
    process, http = start(tmp_path / awkward, mode)
    me = http.get("/me").json()
    assert me["server"]["demo_mode"] is (mode == "demo")
    assert me["onboarded"] is (mode == "demo")
    assert httpx.get(f"{http.base_url}/me", headers={"Authorization": "Bearer dev"}).status_code == 401
    quit_app(process)


def test_keeps_data_and_reads_keys(tmp_path):
    process, http = start(tmp_path, "company")
    http.patch("/me", json={"company_name": "Test Co"})
    assert not http.get("/connections").json()["providers"]["stripe"]["connected"]
    quit_app(process)

    (tmp_path / "keys.env").write_text("STRIPE_API_KEY=rk_test\nDEMO_MODE=true\n")
    process, http = start(tmp_path, "company")
    me = http.get("/me").json()
    assert me["company_name"] == "Test Co"
    assert me["server"]["demo_mode"] is False
    assert http.get("/connections").json()["providers"]["stripe"]["connected"]
    quit_app(process)


def test_reads_gmail_and_calendar_values_exactly(tmp_path):
    url = "https://calendar.google.com/calendar/ical/ada%40lumenlabs.dev/private-a=b%2F$HOME/basic.ics"
    (tmp_path / "keys.env").write_text(f"GMAIL_ADDRESS=ada@lumenlabs.dev\nGMAIL_APP_PASSWORD=abcd efgh ijkl mnop\nCALENDAR_ICS_URL={url}\n")
    code = (
        "import sys; from pathlib import Path; from app.local import configure; configure(Path(sys.argv[1]), 'company', 't');"
        "from app.config import Settings; s = Settings(); from app.integrations.gmail_imap import saved_account;"
        "print(s.calendar_ics_url, saved_account().password, s.dev_user_email)"
    )
    out = subprocess.run([sys.executable, "-c", code, str(tmp_path)], cwd=API, capture_output=True, text=True, env={**os.environ, "PYTHONPATH": str(API)})
    assert out.stdout.split() == [url, "abcdefghijklmnop", "ada@lumenlabs.dev"], out.stderr


def test_a_personal_gmail_address_is_the_founders_own_too(tmp_path):
    (tmp_path / "keys.env").write_text("GMAIL_ADDRESS=Ada@gmail.com\nGMAIL_APP_PASSWORD=abcdefghijklmnop\n")
    process, http = start(tmp_path, "company")
    assert http.get("/me").json()["email"] == "ada@gmail.com"
    quit_app(process)
