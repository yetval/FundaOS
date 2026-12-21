from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm
from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..integrations import gmail, nango
from ..integrations.client import _integration_key, connection_status
from ..models import User
from ..services.metrics import business_metrics

router = APIRouter()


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
    }


@router.get("/me")
async def me(user: User = Depends(current_user)):
    settings = get_settings()
    return {
        **user_out(user),
        "server": {"demo_mode": settings.demo_mode, "ai_enabled": llm.available(), "nango_enabled": settings.nango_enabled},
    }


class ProfilePatch(BaseModel):
    name: str | None = Field(None, max_length=200)
    company_name: str | None = Field(None, max_length=200)
    cash_on_hand: float | None = Field(None, ge=0)
    monthly_expenses: float | None = Field(None, ge=0)
    voice_notes: str | None = Field(None, max_length=2000)
    investor_emails: list[str] | None = None
    github_repos: list[str] | None = None
    onboarded: bool | None = None


@router.patch("/me")
async def update_me(patch: ProfilePatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    data = patch.model_dump(exclude_unset=True)
    if "investor_emails" in data:
        data["investor_emails"] = gmail.valid_addresses(data["investor_emails"] or [])
    if "github_repos" in data:
        data["github_repos"] = [r.strip() for r in data["github_repos"] or [] if r.strip().count("/") == 1][:5]
    for key, value in data.items():
        setattr(user, key, value)
    db.add(user)
    await db.commit()
    return user_out(user)


@router.get("/connections")
async def connections(user: User = Depends(current_user)):
    return {"providers": await connection_status(user.id), "nango_enabled": get_settings().nango_enabled}


class ConnectRequest(BaseModel):
    provider: Literal["gmail", "stripe", "github"]


@router.post("/connections/session")
async def connect_session(req: ConnectRequest, user: User = Depends(current_user)):
    if not get_settings().nango_enabled:
        raise HTTPException(status_code=400, detail="Nango is not configured on the server (NANGO_HOST, NANGO_SECRET_KEY)")
    try:
        data = await nango.create_connect_session(user.id, user.email, _integration_key(req.provider))
    except nango.NangoError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"connect_link": data.get("connect_link"), "token": data.get("token"), "expires_at": data.get("expires_at")}


@router.get("/metrics")
async def metrics(user: User = Depends(current_user)):
    return await business_metrics(user)
