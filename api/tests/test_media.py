"""The Media page: posting only what was asked, once, and never making numbers up."""

import asyncio
import base64
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.agent import llm
from app.config import get_settings
from app.db import SessionLocal
from app.integrations import buffer
from app.models import Email, User
from app.services import media
from tests.conftest import AUTH

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40


class FakeBuffer:
    def __init__(self):
        self.called, self.refuse, self.drop = [], {}, False
        self.answers = {
            "get_account": {"account": {"id": "a", "organizations": [{"id": "org1", "name": "Lumen"}]}},
            "list_channels": {"channels": [{"id": "c-ig", "service": "instagram", "displayName": "lumen"}, {"id": "c-x", "service": "twitter", "name": "@lumen"}, {"id": "c-in", "service": "linkedin", "name": "Lumen", "isDisconnected": True}]},
            "list_posts": {"posts": {"edges": [{"node": {"id": "p1", "channelId": "c-x", "text": "Hi", "status": "sent", "sentAt": "2026-12-01T10:00:00Z"}}]}},
            "upload_asset": {"asset": {"id": "as1", "status": "pending"}, "upload": {"url": "https://uploads.buffer.com/f/1?sig=2"}},
            "create_post": {"post": {"id": "new"}},
        }

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def call_tool(self, name, args):
        self.called.append((name, args))
        if name == "create_post" and self.drop:
            raise ConnectionError("secret address")
        error = self.refuse.get(args.get("channelId")) or (name == "list_posts" and args.get("includeMetrics") and self.refuse.get("metrics"))
        text = error or json.dumps(self.answers[name])
        return type("Result", (), {"content": [type("T", (), {"type": "text", "text": text})], "is_error": bool(error), "structured_content": None})

    def made(self):
        return [args for name, args in self.called if name == "create_post"]


@pytest.fixture
def fake(client, monkeypatch):
    b = FakeBuffer()

    async def linked(_):
        return "linked"

    monkeypatch.setattr(buffer, "Client", lambda *a, **k: b)
    monkeypatch.setattr(buffer, "state", linked)
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    client.get("/me", headers=AUTH)
    buffer._kept.clear()
    media._posted.clear()
    yield b
    buffer._kept.clear()


def publish(client, *posts, **more):
    return client.post("/media/post", headers=AUTH, json={"posts": [{"channel": c, "text": t} for c, t in posts], "when": "now", **more})


def test_accounts_are_read_rarely_and_missing_numbers_stay_missing(client, fake):
    fake.refuse["metrics"] = "insightsRead scope needed"
    shown = client.get("/media/accounts", headers=AUTH).json()
    assert [(c["network"], c["name"], c["ok"]) for c in shown["channels"]] == [("instagram", "lumen", True), ("x", "@lumen", True), ("linkedin", "Lumen", False)]
    assert shown["sent"][0]["text"] == "Hi" and shown["sent"][0]["network"] == "x" and shown["sent"][0]["metrics"] == []
    asked = len(fake.called)
    client.get("/media/accounts", headers=AUTH)
    assert len(fake.called) == asked
    client.get("/media/accounts?fresh=true", headers=AUTH)
    assert len(fake.called) > asked


def test_one_network_that_refuses_does_not_stop_the_others(client, fake, monkeypatch):
    put = []

    class Web:
        def __init__(self, **_): ...
        async def __aenter__(self): return self  # noqa: E704
        async def __aexit__(self, *_): return None  # noqa: E704
        async def put(self, url, content, headers):
            put.append((url, content, headers["Content-Type"]))
            return httpx.Response(200)

    monkeypatch.setattr(buffer.httpx, "AsyncClient", Web)
    fake.refuse["c-x"] = "Post is too long"
    done = publish(client, ("c-x", "long"), ("c-ig", "Hello"), picture={"name": "../../a.png", "data": base64.b64encode(PNG).decode()}).json()["results"]
    assert done == [{"channel": "c-x", "ok": False, "error": "Post is too long"}, {"channel": "c-ig", "ok": True, "error": None}]
    assert put == [("https://uploads.buffer.com/f/1?sig=2", PNG, "image/png")]
    instagram = fake.made()[1]
    assert instagram["mode"] == "shareNow" and instagram["assets"] == [{"image": {"id": "as1"}}]
    assert instagram["metadata"] == {"instagram": {"type": "post", "shouldShareToFeed": True}}


def test_a_picture_only_ever_goes_to_buffer(client, fake):
    fake.answers["upload_asset"] = {"id": "as1", "uploadUrl": "https://evil.example/f"}
    refused = publish(client, ("c-ig", "Hello"), picture={"name": "a.png", "data": base64.b64encode(PNG).decode()})
    assert refused.status_code == 502 and "Nothing was posted" in refused.json()["detail"] and not fake.made()
    assert publish(client, ("c-ig", "Hello"), picture={"name": "a.png", "data": base64.b64encode(b"<svg onload=1>").decode()}).status_code == 422


def test_a_dropped_line_is_not_called_a_failure(client, fake):
    fake.drop = True
    done = publish(client, ("c-x", "Hi")).json()["results"][0]
    assert not done["ok"] and "Look in Buffer before you post it again" in done["error"] and "secret" not in done["error"]


def test_pressing_post_again_does_not_post_twice(client, fake, monkeypatch):
    assert publish(client, ("c-x", "Hi")).json()["results"] == [{"channel": "c-x", "ok": True, "error": None}]
    again = publish(client, ("c-x", "Hi"), ("c-ig", "Hi")).json()["results"]
    assert again == [{"channel": "c-x", "ok": True, "error": None, "repeated": True}, {"channel": "c-ig", "ok": True, "error": None}]
    assert [p["channelId"] for p in fake.made()] == ["c-x", "c-ig"]
    # Other words, or another moment, is another post. So is the same one later on.
    publish(client, ("c-x", "Hi!"))
    publish(client, ("c-x", "Hi"), when="queue")
    assert len(fake.made()) == 4
    late = media.time.monotonic() + media.REPEAT_SECONDS + 1
    monkeypatch.setattr(media, "_now", lambda: late)
    assert "repeated" not in publish(client, ("c-x", "Hi")).json()["results"][0] and len(fake.made()) == 5


def test_a_post_that_failed_can_be_tried_again(client, fake):
    fake.refuse["c-x"] = "Post is too long"
    assert not publish(client, ("c-x", "Hi")).json()["results"][0]["ok"]
    fake.refuse.clear()
    assert publish(client, ("c-x", "Hi")).json()["results"] == [{"channel": "c-x", "ok": True, "error": None}]


async def test_two_presses_at_once_post_once(monkeypatch):
    asked, go = [], asyncio.Event()

    async def slow(user_id, posts, when, queue, picture):
        asked.append(posts)
        await go.wait()
        return [{"channel": c, "ok": True, "error": None} for c, _ in posts]

    monkeypatch.setattr(buffer, "post", slow)
    media._posted.clear()
    first, second = (asyncio.create_task(media.post_once("u", [("c-x", "Hi")], None, False, None)) for _ in range(2))
    await asyncio.sleep(0)
    first.cancel()  # the app gave up waiting, and the post still counts
    await asyncio.sleep(0)
    go.set()
    assert (await second)[0]["repeated"] and asked == [[("c-x", "Hi")]]
    assert (await media.post_once("u", [("c-x", "Hi")], None, False, None))[0]["repeated"] and len(asked) == 1
    media._posted.clear()


def test_a_post_goes_out_when_it_was_meant_to(client, fake):
    soon = datetime.now(timezone.utc) + timedelta(hours=3)
    assert publish(client, ("c-x", "Hi"), when="at", at=soon.isoformat()).status_code == 200
    assert fake.made()[0]["mode"] == "customScheduled" and fake.made()[0]["dueAt"] == soon.isoformat()
    publish(client, ("c-x", "Hi"), when="queue")
    assert fake.made()[1]["mode"] == "addToQueue"
    for bad in ({"when": "at"}, {"when": "at", "at": "2020-01-01T00:00:00Z"}, {"when": "at", "at": "2090-01-01T00:00:00"}):
        assert publish(client, ("c-x", "Hi"), **bad).status_code == 422
    assert publish(client, ("c-x", "a"), ("c-x", "a")).status_code == 422 and publish(client, ("c-x", " ")).status_code == 422
    assert publish(client, ("gone", "Hi")).status_code == 502 and len(fake.made()) == 2


async def test_what_the_ai_added_is_pointed_out(client, monkeypatch):
    async def parse(system, prompt, schema, **_):
        assert "- x: at most 280" in prompt
        return schema(posts=[{"network": "X", "text": "Exports are 40% faster."}, {"network": "tiktok", "text": "not asked for"}])

    monkeypatch.setattr(llm, "parse", parse)
    async with SessionLocal() as db:
        user = await db.get(User, "founder")
    assert await media.write(user, "Exports are faster.", ["x", "linkedin"]) == [{"network": "x", "text": "Exports are 40% faster.", "added": ["40"]}]


def test_the_name_only_leaves_after_a_click(client, fake, monkeypatch):
    asked = []

    def answer(request):
        asked.append(str(request.url))
        hit = {"objectID": "7", "story_title": "Ask HN", "comment_text": "We use <b>Lumen</b> &amp; like it", "created_at": "2026-12-20T00:00:00Z"}
        return httpx.Response(200, json={"hits": [hit]})

    real = httpx.AsyncClient
    monkeypatch.setattr(media.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(answer)))
    media._mentions.clear()
    client.put("/media/watch", headers=AUTH, json={"words": None})
    assert client.get("/media/mentions", headers=AUTH).json()["items"] == [] and asked == []
    assert client.put("/media/watch", headers=AUTH, json={"words": "ab"}).status_code == 422
    client.put("/media/watch", headers=AUTH, json={"words": " Lumen  Labs "})
    found = client.get("/media/mentions", headers=AUTH).json()
    assert found["items"][0]["text"] == "We use Lumen & like it" and found["items"][0]["url"].endswith("id=7") and "Lumen+Labs" in found["more"]
    assert len(asked) == 1 and "Lumen+Labs" in asked[0]
    client.get("/media/mentions", headers=AUTH)
    assert len(asked) == 1


async def test_press_in_the_inbox(client):
    client.get("/me", headers=AUTH)
    now = datetime.now(timezone.utc)
    async with SessionLocal() as db:
        db.add(User(id="press", investor_emails=[], github_repos=[]))
        await db.flush()
        for i, (who, text) in enumerate([("kim@daily.example", "I'm a reporter working on a story about small teams"), ("newsletter@x.example", "Our podcast is out"), ("dev@x.example", "Can I interview for the backend role?")]):
            db.add(Email(id=f"press-{i}", user_id="press", from_email=who, subject="Hello", body=text, received_at=now, status="new"))
        await db.commit()
        assert [p["email_id"] for p in await media.press(db, await db.get(User, "press"))] == ["press-0"]


def test_the_demo_shows_a_full_page_and_sends_nothing(client, monkeypatch):
    monkeypatch.setattr(buffer, "Client", None)
    page = client.get("/media", headers=AUTH).json()
    assert page["demo"] and all(n["logo"].startswith("data:image/svg") for n in page["networks"]) and len(page["networks"]) == 10
    shown = client.get("/media/accounts", headers=AUTH).json()
    assert {p["network"] for p in shown["sent"] + shown["planned"]} <= {c["network"] for c in shown["channels"]}
    assert publish(client, ("demo-x", "Hi")).json() == {"results": [{"channel": "demo-x", "ok": True, "error": None}], "demo": True}
