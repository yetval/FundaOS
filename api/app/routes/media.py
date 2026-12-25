"""The Media page: the company's social accounts, writing and posting, mentions, and press in the inbox."""

from __future__ import annotations

import base64
import binascii
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..integrations import buffer
from ..integrations.client import ProviderError, connection_status
from ..logos import logo
from ..models import User
from ..services import media
from ..trouble import Body

router = APIRouter(prefix="/media", tags=["media"])


@router.get("")
async def get_media(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    demo = get_settings().demo_mode
    return {
        "networks": media.networks(),
        "buffer": {"state": "linked" if demo else await buffer.state(user.id), "logo": logo("buffer")},
        "press": await media.press(db, user),
        "mail": (await connection_status(user.id))["gmail"]["connected"],
        "watch": (user.media or {}).get("watch"),
        "demo": demo,
    }


@router.get("/accounts")
async def accounts(fresh: bool = False, user: User = Depends(current_user)):
    """The accounts in Buffer, what is planned and what went out."""
    if get_settings().demo_mode:
        from ..integrations.demo import demo_social

        return demo_social()
    if await buffer.state(user.id) != "linked":
        return {"channels": [], "planned": [], "sent": [], "organizations": 0}
    return await buffer.overview(user.id, fresh)


class Watch(Body):
    words: str | None = Field(None, max_length=80)


@router.put("/watch")
async def watch(body: Watch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """What to look for on Hacker News. Nothing to look for turns it off."""
    words = " ".join((body.words or "").split())
    if words and len(words) < 3:
        raise HTTPException(status_code=422, detail="Use at least three letters, or everything matches.")
    user.media = {**(user.media or {}), "watch": words or None}
    await db.commit()
    return {"watch": words or None}


@router.get("/mentions")
async def mentions(user: User = Depends(current_user)):
    words = (user.media or {}).get("watch")
    if not words:
        return {"items": [], "more": None}
    if get_settings().demo_mode:
        from ..integrations.demo import demo_mentions

        return {"items": demo_mentions(), "more": None}
    return {"items": await media.mentions(words), "more": media.news_search(words)}


Network = Literal["instagram", "tiktok", "x", "linkedin", "threads", "bluesky", "facebook", "mastodon"]


class Note(BaseModel):
    about: str = Field(min_length=3, max_length=6000)
    networks: list[Network] = Field(min_length=1, max_length=8)


@router.post("/write")
async def write(note: Note, user: User = Depends(current_user)):
    """A post for each network, from one note. Nothing is saved or sent."""
    return {"posts": await media.write(user, note.about, list(dict.fromkeys(note.networks)))}


class Post(BaseModel):
    channel: str = Field(min_length=1, max_length=64)
    text: str = Field(max_length=25_000)


class Picture(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    data: str = Field(max_length=14_000_000)  # base64, so about 10 MB


class Publish(BaseModel):
    posts: list[Post] = Field(min_length=1, max_length=20)
    when: Literal["now", "queue", "at"]
    at: datetime | None = None
    picture: Picture | None = None


KINDS = {b"\xff\xd8\xff": ("image/jpeg", "jpg"), b"\x89PNG\r\n\x1a\n": ("image/png", "png"), b"RIFF": ("image/webp", "webp")}


def _picture(p: Picture) -> buffer.Picture:
    try:
        data = base64.b64decode(p.data, validate=True)
    except (binascii.Error, ValueError):
        data = b""
    kind = next((k for start, k in KINDS.items() if data.startswith(start) and (start != b"RIFF" or data[8:12] == b"WEBP")), None)
    if not kind:
        raise HTTPException(status_code=422, detail="Use a JPG, PNG or WebP picture.")
    return buffer.Picture(f"picture.{kind[1]}", kind[0], data)


@router.post("/post")
async def publish(body: Publish, user: User = Depends(current_user)):
    """Only the Post button gets here. Says for each account whether it worked."""
    if len({p.channel for p in body.posts}) != len(body.posts):
        raise HTTPException(status_code=422, detail="Each account can only be in here once.")
    if any(not p.text.strip() for p in body.posts) and not body.picture:
        raise HTTPException(status_code=422, detail="There is nothing in one of these posts.")
    when = None
    if body.when == "at":
        if not body.at or body.at.tzinfo is None or body.at < datetime.now(timezone.utc) + timedelta(minutes=1):
            raise HTTPException(status_code=422, detail="Pick a time that is still to come.")
        when = body.at
    picture = _picture(body.picture) if body.picture else None
    if get_settings().demo_mode:  # like the demo's email: it looks sent, and nothing leaves
        return {"results": [{"channel": p.channel, "ok": True, "error": None} for p in body.posts], "demo": True}
    if await buffer.state(user.id) != "linked":
        raise ProviderError("Sign in to Buffer first.")
    return {"results": await media.post_once(user.id, [(p.channel, p.text) for p in body.posts], when, body.when == "queue", picture), "demo": False}
