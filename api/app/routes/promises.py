from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..db import get_db
from ..models import Email, Promise, User
from ..services import claims, inbox, promises, sending
from ..trouble import Body, Id
from .inbox import _get as get_email
from .inbox import email_full, email_out, promise_out

router = APIRouter(prefix="/promises", tags=["promises"])


async def _get(db: AsyncSession, user: User, promise_id: int) -> Promise:
    p = await db.get(Promise, promise_id)
    if not p or p.user_id != user.id:
        raise HTTPException(status_code=404, detail="Not found")
    return p


async def _listed(db: AsyncSession, user: User) -> dict:
    rows = await promises.on_home(db, user)
    held = await claims.holding(db, user.id, {claims.mail_key(e) for _, mail in rows for e in mail})
    return {
        "promises": [
            {**promise_out(p, next((held[k] for e in mail if (k := claims.mail_key(e)) in held), None)), "email": email_out(mail[0]), "email_ids": [e.id for e in mail]}
            for p, mail in rows
        ]
    }


@router.get("")
async def on_home(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await _listed(db, user)


class FixNews(Body):
    email_id: str = Field(max_length=128)
    news: Literal["started", "ready", "undone", "stopped"]
    commits: list[Annotated[str, Field(max_length=1000)]] = Field(default_factory=list, max_length=20)
    files: int = Field(0, ge=0)
    holder: str | None = Field(None, min_length=16, max_length=64)  # left out by apps from before claims


@router.post("/fix")
async def fix_news(req: FixNews, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """What the founder's computer knows about a fix. The server can't see the terminal or the repo."""
    try:
        await promises.fix_news(db, user, await get_email(db, user, req.email_id), req.news, req.commits, req.files, req.holder)
    except claims.Taken as exc:
        claim = await claims.described(db, exc.claim, req.holder) if exc.claim else None
        return JSONResponse(status_code=409, content={"detail": str(exc), "code": "claimed", "claim": claim})
    return await _listed(db, user)


@router.post("/check")
async def check(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Looks whether a merged pull request holds one of the fixes."""
    await promises.look_for_merges(db, user)
    return await _listed(db, user)


class PromisePatch(Body):
    fixed: bool | None = None
    # With `fixed`: the commits and files the founder says are this fix.
    commits: list[Annotated[str, Field(max_length=1000)]] | None = Field(None, max_length=20)
    files: int | None = Field(None, ge=0)
    shipped: bool | None = None
    dropped: bool | None = None
    seen: bool | None = None
    draft: str | None = Field(None, max_length=20000)
    draft_sources: list[Annotated[str, Field(max_length=200)]] | None = Field(None, max_length=50)


@router.patch("/{promise_id}")
async def patch(promise_id: Id, req: PromisePatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    p = await _get(db, user, promise_id)
    await promises.change(db, p, {k: v for k, v in req.model_dump(exclude_unset=True).items() if v is not None})
    return await _listed(db, user)


async def _mail(db: AsyncSession, user: User, p: Promise, email_id: str) -> Email:
    """The email the founder has open, which has to be part of this promise."""
    e = await get_email(db, user, email_id)
    if all(m.id != e.id for m in await promises.mail_of(db, p)):
        raise HTTPException(status_code=404, detail="Email not found")
    return e


class FollowUpDraft(BaseModel):
    email_id: str = Field(max_length=128)
    fix: inbox.Fix | None = None


@router.post("/{promise_id}/draft")
async def draft(promise_id: Id, req: FollowUpDraft, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    p = await _get(db, user, promise_id)
    e = await _mail(db, user, p, req.email_id)
    if not promises.is_open(p) or not p.shipped_at:
        raise HTTPException(status_code=409, detail="This was changed in another window. Open the email again.")
    await promises.write(db, user, p, e, req.fix)
    return await email_full(db, e)


class FollowUp(Body):
    email_id: str = Field(max_length=128)
    body: str = Field(max_length=20000, pattern=r"\S")
    again: bool | None = None  # see may_go in services/sending.py


@router.post("/{promise_id}/tell")
async def tell(promise_id: Id, req: FollowUp, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Send the follow-up. Only ever called after an explicit click in the app."""
    p = await _get(db, user, promise_id)
    e = await _mail(db, user, p, req.email_id)
    try:
        await promises.tell(db, user, p, e, req.body, req.again)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except sending.AlreadySent as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return await email_full(db, e)


@router.post("/{promise_id}/went-out")
async def went_out(promise_id: Id, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """The founder says that a follow-up nobody could say about went out."""
    p = await _get(db, user, promise_id)
    try:
        await promises.went_out(db, p)
    except (sending.AlreadySent, ValueError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return await _listed(db, user)
