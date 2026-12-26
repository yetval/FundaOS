"""Mistakes: answers the app can read, and nothing saved that can't be read back."""

import json

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import raising
from tests.conftest import AUTH

ORIGIN = "http://localhost:1420"


@pytest.fixture
def unraised():
    """The way a browser sees it: an answer, and not the exception."""
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c


def test_a_mistake_in_the_server_is_an_answer_the_app_can_read(unraised, monkeypatch, caplog):
    def broken(*_):
        raise RuntimeError("oops, with something private in it")

    monkeypatch.setattr(raising, "view", broken)
    answer = unraised.get("/raise", headers={**AUTH, "Origin": ORIGIN})
    assert answer.status_code == 500
    assert answer.headers["access-control-allow-origin"] == ORIGIN
    assert answer.json() == {"detail": "FundaOS had a problem. Try again in a moment.", "code": "trouble"}
    assert "private" not in answer.text and "private" in caplog.text


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("PATCH", "/me", '{"cash_on_hand": NaN}'),
        ("PATCH", "/me", '{"monthly_expenses": 1e400}'),
        ("PATCH", "/me", '{"name": "\\ud800"}'),
        ("PUT", "/runway/plan", '{"growth_pct": Infinity}'),
        ("PUT", "/runway/plan", '{"hires": [{"id": "a", "name": "\\ud800", "start": "2027-01", "monthly": 1}]}'),
        ("PUT", "/me/workspace", '{"id": "b", "panels": [{"id": "p", "type": "notes", "config": {"a": NaN}}]}'),
        ("PUT", "/me/workspace", '{"id": "b", "panels": [{"id": "p", "type": "notes", "config": {"a": "\\ud800"}}]}'),
        ("PUT", "/raise/investors", '{"email": "\\ud800@b.co"}'),
        ("POST", "/systems/monitors", '{"name": "\\ud800", "url": "https://a.example"}'),
        ("PUT", "/media/watch", '{"words": "\\ud800\\ud800\\ud800"}'),
        ("PATCH", "/inbox/demo-1", '{"snoozed_until": "0001-01-01T00:00:00+14:00"}'),
        ("PATCH", "/inbox/demo-1", '{"snoozed_until": "9999-12-31T23:59:59-14:00"}'),
        ("PATCH", "/inbox/demo-1", '{"draft": "\\ud800"}'),
    ],
)
def test_what_cant_be_read_back_is_never_saved(client, method, path, body):
    client.post("/inbox/sync", headers=AUTH)
    before = client.get("/me", headers=AUTH).json()
    answer = client.request(method, path, headers={**AUTH, "Content-Type": "application/json"}, content=body)
    assert answer.status_code == 422, answer.text
    assert "input" not in answer.json()["detail"][0]
    assert client.get("/me", headers=AUTH).json() == before


def test_what_was_sent_isnt_repeated_when_its_turned_down(client):
    answer = client.put("/ai/keys/openai", headers=AUTH, json={"key": "sk-" + "s3cret" * 100})
    assert answer.status_code == 422 and "s3cret" not in answer.text


@pytest.mark.parametrize("path", ["/updates/{}/send", "/systems/incidents/{}/summarize", "/promises/{}/draft"])
@pytest.mark.parametrize("number", ["9" * 30, "-1", "0"])
def test_an_id_no_row_can_have_is_turned_down(client, path, number):
    assert client.post(path.format(number), headers=AUTH, json={}).status_code == 422


def test_nothing_in_place_of_something_that_is_always_there_changes_nothing(client):
    client.post("/inbox/sync", headers=AUTH)
    was = client.get("/inbox/demo-1", headers=AUTH).json()
    now = client.patch("/inbox/demo-1", headers=AUTH, json={"status": None, "lane": None}).json()
    assert (now["status"], now["lane"]) == (was["status"], was["lane"])
    assert client.patch("/me", headers=AUTH, json={"onboarded": None}).json()["onboarded"] is True
    update = client.post("/updates/generate", headers=AUTH).json()
    kept = client.patch(f"/updates/{update['id']}", headers=AUTH, json=json.loads('{"subject": null, "body": null}')).json()
    assert (kept["subject"], kept["body"]) == (update["subject"], update["body"])
