from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ValidationInfo, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm
from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..integrations import github, gmail, key_check, nango
from ..integrations.apps import APPS
from ..integrations.client import _integration_key, connection_status
from ..models import User
from ..services import meetings, stored
from ..services.metrics import business_metrics
from ..trouble import Body
from ..integrations.client import NotConnected, ProviderError

router = APIRouter()

Role = Literal["ceo", "engineer", "gtm"]
BusinessType = Literal["saas", "devtools", "ai", "marketplace", "ecommerce", "hardware", "services", "other"]


def user_out(u: User) -> dict:
    return {
        "id": u.id,
        "email": u.email,
        "name": u.name,
        "company_name": u.company_name,
        "cash_on_hand": u.cash_on_hand,
        "monthly_expenses": u.monthly_expenses,
        "voice_notes": u.voice_notes,
        "investor_emails": u.investor_emails or [],
        "github_repos": u.github_repos or [],
        "onboarded": u.onboarded,
        "business_type": u.business_type,
        "workspace": u.workspace,
        "role": u.role,
        "selected_apps": u.selected_apps,
    }


@router.get("/me")
async def me(user: User = Depends(current_user)):
    settings = get_settings()
    return {
        **user_out(user),
        "server": {"demo_mode": settings.demo_mode, "ai_enabled": llm.available(), "nango_enabled": settings.nango_enabled},
    }


class ProfilePatch(Body):
    name: str | None = Field(None, max_length=200)
    company_name: str | None = Field(None, max_length=200)
    cash_on_hand: float | None = Field(None, ge=0, le=1e12)
    monthly_expenses: float | None = Field(None, ge=0, le=1e12)
    voice_notes: str | None = Field(None, max_length=2000)
    investor_emails: list[str] | None = None
    github_repos: list[str] | None = None
    onboarded: bool | None = None
    business_type: BusinessType | None = None
    role: Role | None = None
    selected_apps: list[str] | None = Field(None, max_length=50)


def open_view(user: User, role: str) -> None:
    """Each role has its own boards. The ones that aren't open are kept for when the founder comes back to them."""
    now = user.role or "ceo"
    if role != now:
        kept = {**(user.role_workspaces or {}), now: user.workspace}
        user.workspace = kept.pop(role, None)  # none yet: the app builds the role's first board
        user.role_workspaces = kept
    user.role = role


@router.patch("/me")
async def update_me(patch: ProfilePatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    data = patch.model_dump(exclude_unset=True)
    if data.get("onboarded", True) is None:
        del data["onboarded"]
    if "investor_emails" in data:
        data["investor_emails"] = gmail.valid_addresses(data["investor_emails"] or [])
    if "github_repos" in data:
        data["github_repos"] = [r.strip() for r in data["github_repos"] or [] if r.strip().count("/") == 1][:5]
    if data.get("selected_apps"):
        data["selected_apps"] = [a.id for a in APPS if a.id in data["selected_apps"]]
    if "role" in data:
        open_view(user, data.pop("role") or "ceo")
    typed = {"cash_on_hand", "monthly_expenses"} & data.keys()
    # Settings sends the whole form. Saving a new company name doesn't make last month's cash today's.
    if any(data[k] != getattr(user, k) for k in typed):
        user.numbers_as_of = datetime.now(timezone.utc) if {**user_out(user), **data}["cash_on_hand"] is not None else None
    for key, value in data.items():
        setattr(user, key, value)
    db.add(user)
    await db.commit()
    return user_out(user)


# ---- What is stored about the founder ----


@router.get("/me/data")
async def my_data(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """How much is stored for this account, and where. Names of linked apps, never their keys."""
    return await stored.overview(db, user)


@router.delete("/me/mail")
async def delete_my_mail(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Delete the stored copy of the mail. Nothing changes in Gmail itself."""
    return {"deleted": await stored.forget_mail(db, user)}


class Forget(BaseModel):
    # Has to be said in so many words, so no caller deletes keys without knowing it does.
    keys_too: Literal[True]


@router.delete("/me")
async def delete_me(_: Forget, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Delete this account and everything stored for it, with the keys and sign-ins saved in the app."""
    await stored.forget_everything(db, user)
    return {"ok": True}


@router.get("/connections")
async def connections(user: User = Depends(current_user)):
    return {"providers": await connection_status(user.id), "nango_enabled": get_settings().nango_enabled}


class ConnectRequest(BaseModel):
    provider: Literal["gmail", "stripe", "github", "mercury", "calendar"]


@router.post("/connections/session")
async def connect_session(req: ConnectRequest, user: User = Depends(current_user)):
    if not get_settings().nango_enabled:
        raise HTTPException(status_code=400, detail="Nango is not configured on the server (NANGO_HOST, NANGO_SECRET_KEY)")
    try:
        data = await nango.create_connect_session(user.id, user.email, _integration_key(req.provider))
    except nango.NangoError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"connect_link": data.get("connect_link"), "token": data.get("token"), "expires_at": data.get("expires_at")}


class KeyCheck(BaseModel):
    values: dict[key_check.KeyName, str] = Field(max_length=10)


@router.post("/connections/check")
async def check_keys(req: KeyCheck, _: User = Depends(current_user)):
    """Try keys before they are saved. Nothing is stored, and the keys are never sent back."""
    return {"results": await key_check.check(req.values)}


@router.get("/metrics")
async def metrics(user: User = Depends(current_user)):
    return await business_metrics(user)


# The app has the same limits in app/src/workspace/boards.ts.
MAX_PANELS = 40
MAX_BOARDS = 12
MAX_PANEL_CONFIG_CHARS = 20_000
MAX_WORKSPACE_CHARS = 2_000_000


class Panel(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    type: str = Field(pattern=r"^[a-z][a-z0-9_]{0,39}$")
    title: str | None = Field(None, max_length=80)
    config: dict[str, Any] = Field(default_factory=dict)


# A card's place and size: lowest and highest, in columns and rows.
LIMITS = {"x": (0, 11), "y": (0, 1000), "w": (1, 12), "h": (1, 40)}


class LayoutItem(BaseModel):
    i: str = Field(min_length=1, max_length=64)
    x: int
    y: int
    w: int
    h: int

    @field_validator("x", "y", "w", "h")
    @classmethod
    def within(cls, value: int, info: ValidationInfo) -> int:
        """A card that is too big is made to fit. Refusing the board would lose what was typed in every other card."""
        low, high = LIMITS[info.field_name or ""]
        return max(low, min(high, value))


class BoardContent(Body):
    panels: list[Panel] = Field(default_factory=list, max_length=MAX_PANELS)
    layout: list[LayoutItem] = Field(default_factory=list, max_length=MAX_PANELS)


class Board(BoardContent):
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=40)


class Workspace(BoardContent):
    """All boards in one document. The first is at the top level, where older versions of the app look for the only one."""

    version: int = 1
    rev: str | None = Field(None, max_length=64)
    id: str | None = Field(None, max_length=64)
    name: str | None = Field(None, max_length=40)
    boards: list[Board] = Field(default_factory=list, max_length=MAX_BOARDS - 1)
    active: str | None = Field(None, max_length=64)
    known: list[str | None] | None = Field(None, max_length=8)  # the versions this change may follow
    role: Role | None = None  # whose boards these are. Older versions of the app leave it out


def _chars(value: Any) -> int:
    # Counted in characters, so a note in Hebrew or Japanese can be as long as one in English.
    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


@router.put("/me/workspace")
async def save_workspace(ws: Workspace, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    # A panel's terminal is found by the panel's id, so ids are unique across boards.
    panels = [p for board in (ws, *ws.boards) for p in board.panels]
    if len({p.id for p in panels}) != len(panels):
        raise HTTPException(status_code=422, detail="Panel ids must be unique")
    if len({b.id for b in ws.boards} | {ws.id}) != len(ws.boards) + 1:
        raise HTTPException(status_code=422, detail="Board ids must be unique")
    for p in panels:
        if _chars(p.config) > MAX_PANEL_CONFIG_CHARS:
            raise HTTPException(status_code=422, detail=f'The card "{p.title or p.type}" is too long to save. Shorten it.')
    if ws.role and ws.role != (user.role or "ceo"):
        raise HTTPException(status_code=409, detail="Another view was opened in another window, so this change isn't saved yet.")
    if ws.known and (user.workspace or {}).get("rev") not in ws.known:
        raise HTTPException(status_code=409, detail="These boards were changed in another window, so this change isn't saved yet.")
    data = ws.model_dump(exclude={"role", "known"})
    for board in (data, *data["boards"]):
        known = {p["id"] for p in board["panels"]}
        board["layout"] = [item for item in board["layout"] if item["i"] in known]
    if _chars(data) > MAX_WORKSPACE_CHARS:
        raise HTTPException(status_code=422, detail="Your boards hold too much to save. Remove a board or shorten some notes.")
    user.workspace = data
    db.add(user)
    await db.commit()
    return {"workspace": user.workspace}


@router.get("/github/activity")
async def github_activity(days: int = 7, user: User = Depends(current_user)):
    return await github.recent_activity(user.id, user.github_repos or [], days=max(1, min(days, 30)))


def _offset(tz_offset: int) -> int:
    return max(-14 * 60, min(14 * 60, tz_offset))


@router.get("/calendar/today")
async def calendar_today(tz_offset: int = 0, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Today's meetings with prep. tz_offset is the founder's minutes east of UTC."""
    try:
        return {"connected": True, "events": await meetings.today(db, user, _offset(tz_offset))}
    except NotConnected:
        return {"connected": False, "events": []}
    except ProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:300]) from exc


@router.post("/calendar/prep/{event_id}")
async def calendar_prep(event_id: str, tz_offset: int = 0, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """A short AI briefing for one of today's meetings."""
    if not llm.available():
        raise HTTPException(status_code=409, detail="Add an AI key in Settings to get AI briefings")
    try:
        events = await meetings.today(db, user, _offset(tz_offset))
    except NotConnected as exc:
        raise HTTPException(status_code=409, detail="Google Calendar is not connected") from exc
    event = next((e for e in events if e["id"] == event_id), None)
    if not event:
        raise HTTPException(status_code=404, detail="Meeting not found today")
    try:
        prep = await meetings.ai_prep(event, user.company_name)
    except llm.Refused as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return prep.model_dump()
