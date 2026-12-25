"""Investor updates: nothing blank goes out, two windows don't undo each other, and drafts don't pile up."""

import pytest

from app.services import updates
from tests.conftest import AUTH


@pytest.fixture
def draft(client):
    made = []

    def make():
        u = client.post("/updates/generate", headers=AUTH).json()
        made.append(u["id"])
        return u

    yield make
    for i in made:
        client.delete(f"/updates/{i}", headers=AUTH)


def patch(client, u, **change):
    return client.patch(f"/updates/{u['id']}", headers=AUTH, json=change)


@pytest.mark.parametrize(("change", "words"), [({"subject": "  "}, "subject"), ({"body": " \n"}, "nothing in this update")])
def test_a_blank_update_is_never_sent(client, draft, monkeypatch, change, words):
    async def send_new(*_, **__):
        raise AssertionError("sent")

    monkeypatch.setattr(updates.gmail, "send_new", send_new)
    u = draft()
    patch(client, u, body="Hi all", recipients=["dana@fund.vc"], **change) if "body" not in change else patch(client, u, recipients=["dana@fund.vc"], **change)
    refused = client.post(f"/updates/{u['id']}/send", headers=AUTH)
    assert refused.status_code == 400 and words in refused.json()["detail"]


def test_a_body_typed_over_another_one_isnt_saved_without_asking(client, draft):
    u = draft()
    assert patch(client, u, body="theirs", body_was=u["body"]).json()["body"] == "theirs"
    late = patch(client, u, body="mine", subject="Mine", body_was=u["body"])
    assert late.status_code == 409 and late.json()["code"] == "changed"
    assert patch(client, u, subject="Mine").json()["body"] == "theirs"  # another field is no conflict
    assert patch(client, u, body="theirs", body_was=u["body"]).status_code == 200  # the same save again, after a lost answer
    assert patch(client, u, body="mine").json()["body"] == "mine"  # said on purpose, and what an older app does


def test_a_new_draft_takes_the_place_of_one_nobody_touched(client, draft):
    first = draft()
    assert draft()["id"] == first["id"]
    patch(client, first, subject="Typed in")
    second = draft()
    assert second["id"] != first["id"]
    kept = {u["id"]: u for u in client.get("/updates", headers=AUTH).json()["updates"]}
    assert kept[first["id"]]["subject"] == "Typed in"


def test_a_draft_can_be_deleted_and_a_sent_update_stays(client, draft):
    u = draft()
    patch(client, u, body="Hi all", recipients=["dana@fund.vc"])
    assert client.delete(f"/updates/{u['id']}", headers=AUTH).json() == {"ok": True}
    assert client.delete(f"/updates/{u['id']}", headers=AUTH).status_code == 404
    sent = draft()
    patch(client, sent, body="Hi all", recipients=["dana@fund.vc"])
    assert client.post(f"/updates/{sent['id']}/send", headers=AUTH).status_code == 200
    assert client.delete(f"/updates/{sent['id']}", headers=AUTH).status_code == 409
