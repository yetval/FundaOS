from __future__ import annotations

from collections.abc import Collection
from datetime import datetime, timezone
from email.utils import getaddresses
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm
from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..integrations import gmail, signin
from ..models import Email, FixClaim, Promise, User
from ..services import claims, inbox, older_mail, promises, sending
from ..trouble import Body

router = APIRouter(prefix="/inbox", tags=["inbox"])


async def own_addresses(user: User | None) -> list[str | None]:
    """The founder's, by which they can be in To or Cc: the account's, and that of the Gmail that is linked."""
    settings = get_settings()
    if user is None or settings.demo_mode:
        return [user and user.email]
    linked = (await signin.status(user.id, signin.SERVICE_OF["gmail"])).account
    return [user.email, linked, settings.gmail_address if settings.auth_mode == "dev" else None]


def copied(e: Email, own: Collection[str | None]) -> list[str]:
    """Who else got it. A reply only goes to the sender, so the app says who it leaves out."""
    if not e.cc:
        return []
    known = {gmail.mailbox(a) for a in (e.from_email, e.reply_to, *own)}
    try:
        return [name or address for name, address in getaddresses([e.cc[:gmail.HEADER_CHARS]]) if "@" in address and gmail.mailbox(address) not in known][:20]
    except RecursionError:
        return []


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


def promise_out(p: Promise, claim: FixClaim | None = None) -> dict:
    def at(t: datetime | None) -> str | None:
        return t.isoformat() if t else None

    return {
        "id": p.id,
        "fix_email_id": p.fix_email_id,
        "fix_started_at": at(p.fix_started_at),
        "ready_at": at(p.ready_at),
        "fixed_at": at(p.fixed_at),
        "claim": claims.out(claim, None, None) if claim else None,
        "commits": [c["subject"] for c in p.commits or []],
        "files": p.files or 0,
        "shipped_at": at(p.shipped_at),
        "pr": p.pr if p.pr and not p.pr.get("no") else None,
        "told_at": at(p.told_at),
        "draft": p.draft,
        "draft_sources": p.draft_sources or [],
        "send": sending.out(p),
    }


async def email_full(db: AsyncSession, e: Email) -> dict:
    """An email to open, with what was sent after the first reply. `promise` is set on the email a follow-up would answer."""
    p = await promises.open_for(db, e)
    mail = await promises.mail_of(db, p) if p else []
    mine = p if p and mail and mail[0].id == e.id else None
    claim = (await claims.holding(db, e.user_id, [claims.mail_key(e)])).get(claims.mail_key(e)) if mine else None
    send = sending.out(e)
    return {
        **email_out(e, full=True),
        "cc": copied(e, await own_addresses(await db.get(User, e.user_id)) if e.cc else ()),
        "send": send,
        # For apps from before `send`. They wait while it is true, and then say that nobody knows.
        "sending": send is not None or bool(p and sending.state(p)),
        "follow_ups": await promises.follow_ups(db, e),
        "promise": promise_out(mine, claim) if mine else None,
    }


async def _get(db: AsyncSession, user: User, email_id: str) -> Email:
    e = await inbox.stored(db, user, email_id)
    if not e:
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
    return {"added": added, "gap": inbox.mail_gap(user)}


@router.get("/{email_id}")
async def get_email(email_id: str, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    e = await older_mail.find(db, user, email_id)
    if not e:
        raise HTTPException(status_code=404, detail="Email not found")
    return await email_full(db, e)


class DraftRequest(BaseModel):
    fix: inbox.Fix | None = None


@router.post("/{email_id}/draft")
async def draft(email_id: str, req: DraftRequest | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Draft a reply, optionally from a fix the founder just made in their repo."""
    e = await _get(db, user, email_id)
    if e.status == "sent":
        raise HTTPException(status_code=409, detail="Already sent")
    e = await inbox.draft(db, user, e, req.fix if req else None)
    return await email_full(db, e)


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


class FixPlan(BaseModel):
    holder: str | None = Field(None, max_length=64)


@router.post("/{email_id}/fix-prompt")
async def fix_prompt(email_id: str, req: FixPlan | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Context for opening a coding agent on a reported bug. Nothing runs on the server."""
    return await inbox.fix_prompt(db, user, await _get(db, user, email_id), req.holder if req else None)


class EmailPatch(Body):
    draft: str | None = Field(None, max_length=20000)
    # What the text is based on. Left out for text the founder typed.
    draft_sources: list[Annotated[str, Field(max_length=200)]] | None = Field(None, max_length=50)
    status: Literal["new", "drafted", "archived"] | None = None
    lane: Literal["urgent", "reply", "fyi"] | None = None
    snoozed_until: Annotated[AwareDatetime, Field(ge=datetime(2000, 1, 1, tzinfo=timezone.utc), le=datetime(2200, 1, 1, tzinfo=timezone.utc))] | None = None


@router.patch("/{email_id}")
async def patch_email(email_id: str, patch: EmailPatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    e = await _get(db, user, email_id)
    changes = patch.model_dump(exclude_unset=True)
    for key in ("status", "lane"):  # an email always has both
        if changes.get(key, "") is None:
            del changes[key]
    if e.status == "sent":  # a late Done, Undo or autosave must not reopen it or change what was sent
        for key in ("status", "draft", "draft_sources", "snoozed_until"):
            changes.pop(key, None)
    sources = changes.pop("draft_sources", None)
    if "draft" in changes and changes["draft"] != e.draft:
        # Rewritten by hand, the text no longer rests on what the draft was made from.
        e.draft_sources = sources or []
    # Investor mail that was only opened never got a lane of its own. The catch-up leaves it alone from here on.
    unsorted = inbox.was_only_opened(e) and changes.get("status") in inbox.OPEN and "lane" not in changes
    for key, value in changes.items():
        setattr(e, key, value)
    if unsorted:
        e.lane = None
    if "status" in changes:
        done = e.status == "archived"
        e.done_at = datetime.now(timezone.utc) if done else None
        if done:
            e.snoozed_until = None
    await db.commit()
    if unsorted:
        await inbox.triage(db, user, [e])
    return await email_full(db, e)


class SendRequest(Body):
    body: str = Field(max_length=20000, pattern=r"\S")
    bug: bool = False  # the app says whether the email reads like a bug report, see looksLikeBug in app/src/lib/day.ts
    again: bool | None = None  # see may_go in services/sending.py


@router.post("/{email_id}/send")
async def send(email_id: str, req: SendRequest, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Send a reply. Only ever called from an explicit click in the app."""
    e = await _get(db, user, email_id)
    try:
        e = await inbox.send(db, user, e, req.body, req.bug, req.again)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except sending.AlreadySent as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return await email_full(db, e)


@router.post("/{email_id}/went-out")
async def went_out(email_id: str, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """The founder says that a reply nobody could say about went out."""
    try:
        return await email_full(db, await inbox.went_out(db, user, await _get(db, user, email_id)))
    except (sending.AlreadySent, ValueError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
