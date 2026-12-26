"""Morning brief, the Cmd+K agent and investor updates."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm
from ..agent.agent import run_agent
from ..auth import current_user
from ..db import get_db
from ..integrations import gmail
from ..models import Brief, InvestorUpdate, User
from ..services import brief as brief_service
from ..services import sending
from ..services import updates as update_service
from ..trouble import Body, Id

router = APIRouter(tags=["assistant"])


async def brief_out(db: AsyncSession, user: User, b: Brief) -> dict:
    headline, items = await brief_service.still_open(db, user, b)
    facts = b.facts or {}
    return {
        "id": b.id,
        "created_at": b.created_at.isoformat(),
        "headline": headline,
        "items": items,
        "written_by": b.written_by,
        # What was looked at and what wasn't, so the app never calls an unchecked inbox quiet. Null in briefs from before this was kept.
        "checked": facts.get("checked"),
        "missing": facts.get("missing") or [],
        "failed": [brief_service.NAMES.get(k, k) for k in facts.get("failed") or []],
    }


@router.get("/brief")
async def get_brief(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    b = await brief_service.latest(db, user, for_role=True)
    return {"brief": await brief_out(db, user, b) if b else None}


async def _founder_offset(db: AsyncSession, user: User, tz_offset: int | None) -> int:
    """Minutes east of UTC. Remembered, so the background job can write the brief before the founder wakes up."""
    if tz_offset is None:
        return user.tz_offset or 0
    offset = max(-14 * 60, min(14 * 60, tz_offset))
    if user.tz_offset != offset:
        user.tz_offset = offset
        await db.commit()
    return offset


@router.post("/brief/today")
async def todays_brief(tz_offset: int | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """The brief for the founder's local day, written now if there isn't one. Safe to call as often as you like."""
    b = await brief_service.today(db, user, await _founder_offset(db, user, tz_offset))
    return {"brief": await brief_out(db, user, b)}


@router.post("/brief/refresh")
async def refresh_brief(tz_offset: int | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    b = await brief_service.rewrite(db, user, await _founder_offset(db, user, tz_offset))
    return {"brief": await brief_out(db, user, b)}


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=20000)


class AskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    history: list[Turn] = Field(default_factory=list, max_length=20)


# The app's own forecast answers the what-ifs it can read (app/src/lib/whatIf.ts). The rest come here, where nothing can work them out.
NO_FORECASTS = """How long the cash lasts today is in the bank's numbers. No tool works out how long it would last after a change, such as people joining or leaving, a cut, a raise or a lost customer.
So never give a number of months for one, not even roughly. Say which fact is missing, if one is, and that the Runway page works it out from the founder's plan."""


@router.post("/ask")
async def ask(req: AskRequest, user: User = Depends(current_user)):
    if not llm.available():
        raise HTTPException(status_code=503, detail="AI is off. Add a key in Settings, under AI models")
    messages = [{"role": t.role, "content": t.content} for t in req.history]
    messages.append({"role": "user", "content": req.question})
    result = await run_agent(user, messages, extra_system=NO_FORECASTS, effort="medium", team=True)
    return {"answer": result.text, "sources": result.sources, "team": result.team}


def update_out(u: InvestorUpdate) -> dict:
    return {
        "id": u.id,
        "created_at": u.created_at.isoformat(),
        "period": u.period,
        "subject": u.subject,
        "body": u.body,
        "metrics": u.metrics,
        "recipients": u.recipients or [],
        "status": u.status,
        "sent_at": u.sent_at.isoformat() if u.sent_at else None,
        "send": sending.out(u),
    }


async def _update(db: AsyncSession, user: User, update_id: int) -> InvestorUpdate:
    u = await db.get(InvestorUpdate, update_id)
    if not u or u.user_id != user.id:
        raise HTTPException(status_code=404, detail="Update not found")
    return u


@router.get("/updates")
async def list_updates(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(select(InvestorUpdate).where(InvestorUpdate.user_id == user.id).order_by(InvestorUpdate.created_at.desc()).limit(100))
    ).scalars().all()
    return {"updates": [update_out(u) for u in rows]}


@router.post("/updates/generate")
async def generate_update(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return update_out(await update_service.generate(db, user))


class UpdatePatch(Body):
    subject: str | None = Field(None, max_length=300)
    body: str | None = Field(None, max_length=30000)
    recipients: list[str] | None = None
    body_was: str | None = Field(None, max_length=30000)  # the body this one was typed over


@router.patch("/updates/{update_id}")
async def patch_update(update_id: Id, patch: UpdatePatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    u = await _update(db, user, update_id)
    if u.status == "sent":
        raise HTTPException(status_code=409, detail="Already sent")
    if sending.state(u) in ("sending", "went_out"):  # the page would show text that isn't what went out
        raise HTTPException(status_code=409, detail="This update went out, or is being sent")
    data = patch.model_dump(exclude_unset=True)
    was = data.pop("body_was", None)
    if was is not None and u.body not in (was, data.get("body")):
        return JSONResponse(status_code=409, content={"detail": "It was changed in another window too. Keeping yours replaces what was written there.", "code": "changed"})
    if "recipients" in data:
        data["recipients"] = gmail.valid_addresses(data["recipients"] or [])
    for key, value in data.items():
        if value is not None:
            setattr(u, key, value)
    await db.commit()
    return update_out(u)


@router.delete("/updates/{update_id}")
async def delete_update(update_id: Id, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Only a draft. What was sent stays on record."""
    u = await _update(db, user, update_id)
    if u.status == "sent" or sending.state(u) in ("sending", "went_out"):
        raise HTTPException(status_code=409, detail="This update was sent, so it stays")
    await db.delete(u)
    await db.commit()
    return {"ok": True}


class SendUpdate(Body):
    again: bool | None = None  # see may_go in services/sending.py


@router.post("/updates/{update_id}/send")
async def send_update(update_id: Id, req: SendUpdate | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Send to the recipient list. Only ever called from an explicit click in the app."""
    u = await _update(db, user, update_id)
    if u.status == "sent":
        raise HTTPException(status_code=409, detail="Already sent")
    try:
        u = await update_service.send(db, user, u, req.again if req else None)
    except sending.AlreadySent as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return update_out(u)


@router.post("/updates/{update_id}/went-out")
async def update_went_out(update_id: Id, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """The founder says that an update nobody could say about went out."""
    try:
        return update_out(await update_service.went_out(db, await _update(db, user, update_id)))
    except (sending.AlreadySent, ValueError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
