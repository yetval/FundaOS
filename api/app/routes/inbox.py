from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm
from ..auth import current_user
from ..db import get_db
from ..models import Email, User
from ..services import inbox

router = APIRouter(prefix="/inbox", tags=["inbox"])


def email_out(e: Email, full: bool = False) -> dict:
    out = {
        "id": e.id,
        "thread_id": e.thread_id,
        "from_name": e.from_name,
        "from_email": e.from_email,
        "subject": e.subject,
        "snippet": e.snippet,
        "received_at": e.received_at.isoformat() if e.received_at else None,
        "lane": e.lane,
        "reason": e.reason,
        "summary": e.summary,
        "status": e.status,
        "has_draft": bool(e.draft),
        "snoozed_until": e.snoozed_until.isoformat() if e.snoozed_until else None,
        "snoozed": inbox.is_snoozed(e),
        "sent_at": e.sent_at.isoformat() if e.sent_at else None,
        "sent_preview": " ".join((e.draft or "").split())[:140] if e.status == "sent" else None,
    }
    if full:
        out.update({"body": e.body, "to": e.to, "reply_to": e.reply_to, "draft": e.draft, "draft_sources": e.draft_sources or []})
    return out


async def _get(db: AsyncSession, user: User, email_id: str) -> Email:
    e = await db.get(Email, email_id)
    if not e or e.user_id != user.id:
        raise HTTPException(status_code=404, detail="Email not found")
    return e


@router.get("")
async def list_inbox(
    lane: Literal["urgent", "reply", "fyi"] | None = None,
    include_done: bool = False,
    view: inbox.View = "open",
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    q = select(Email).where(Email.user_id == user.id)
    if lane:
        q = q.where(Email.lane == lane)
    if not include_done:
        q = q.where(Email.id.in_(inbox.newest_of_each_lane(user, view)))
    rows = (await db.execute(q.order_by(inbox.view_order(view)).limit(inbox.LANE_LIMIT * (1 if include_done else 4)))).scalars().all()
    return {"emails": [email_out(e) for e in rows]}


@router.get("/search")
async def search(q: str = Query("", max_length=200), user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    rows, more = await inbox.search(db, user, q)
    return {"emails": [email_out(e) for e in rows], "more": more}


@router.post("/sync")
async def sync(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    added = await inbox.sync(db, user)
    return {"added": added}


@router.get("/{email_id}")
async def get_email(email_id: str, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return email_out(await _get(db, user, email_id), full=True)


class DraftRequest(BaseModel):
    fix: inbox.Fix | None = None


@router.post("/{email_id}/draft")
async def draft(email_id: str, req: DraftRequest | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Draft a reply, optionally from a fix the founder just made in their repo."""
    e = await _get(db, user, email_id)
    if e.status == "sent":
        raise HTTPException(status_code=409, detail="Already sent")
    e = await inbox.draft(db, user, e, req.fix if req else None)
    return email_out(e, full=True)


class RewriteRequest(BaseModel):
    text: str = Field(max_length=20000, pattern=r"\S")
    how: Literal["shorter", "warmer", "custom"]
    instruction: str = Field("", max_length=300)

    @model_validator(mode="after")
    def _needs_instruction(self):
        if self.how == "custom" and not self.instruction.strip():
            raise ValueError("Say what to change")
        return self


@router.post("/{email_id}/rewrite")
async def rewrite(email_id: str, req: RewriteRequest, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Reword the reply in the box. It only returns the new text: the app decides whether it still fits."""
    e = await _get(db, user, email_id)
    if not llm.available():
        raise HTTPException(status_code=503, detail="Rewrites need an AI key")
    try:
        return {"text": await inbox.rewrite(user, e, req.text, req.how, req.instruction)}
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail="The AI took too long, so your text was kept. Try again.") from exc
    except inbox.AddedFacts as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/{email_id}/fix-prompt")
async def fix_prompt(email_id: str, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Context for opening a coding agent on a reported bug. Nothing runs on the server."""
    return await inbox.fix_prompt(user, await _get(db, user, email_id))


class EmailPatch(BaseModel):
    draft: str | None = Field(None, max_length=20000)
    # What the text is based on. Left out for text the founder typed.
    draft_sources: list[Annotated[str, Field(max_length=200)]] | None = Field(None, max_length=50)
    status: Literal["new", "drafted", "archived"] | None = None
    lane: Literal["urgent", "reply", "fyi"] | None = None
    snoozed_until: AwareDatetime | None = None


@router.patch("/{email_id}")
async def patch_email(email_id: str, patch: EmailPatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    e = await _get(db, user, email_id)
    changes = patch.model_dump(exclude_unset=True)
    if e.status == "sent":  # a late Done, Undo or autosave must not reopen it or change what was sent
        for key in ("status", "draft", "draft_sources", "snoozed_until"):
            changes.pop(key, None)
    sources = changes.pop("draft_sources", None)
    if "draft" in changes and changes["draft"] != e.draft:
        # Rewritten by hand, the text no longer rests on what the draft was made from.
        e.draft_sources = sources or []
    for key, value in changes.items():
        setattr(e, key, value)
    if "status" in changes:
        done = e.status == "archived"
        e.done_at = datetime.now(timezone.utc) if done else None
        if done:
            e.snoozed_until = None
    await db.commit()
    return email_out(e, full=True)


class SendRequest(BaseModel):
    body: str = Field(max_length=20000, pattern=r"\S")


@router.post("/{email_id}/send")
async def send(email_id: str, req: SendRequest, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Send a reply. Only ever called from an explicit click in the app."""
    e = await _get(db, user, email_id)
    try:
        e = await inbox.send(db, user, e, req.body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except inbox.AlreadySent as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return email_out(e, full=True)
