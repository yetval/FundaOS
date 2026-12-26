"""The raise: read from email, corrected by the founder."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..db import get_db
from ..models import User
from ..services import raising
from ..trouble import Body

router = APIRouter(prefix="/raise", tags=["raise"])

EMAIL = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"


@router.get("")
async def get_raise(user: User = Depends(current_user)):
    return raising.view(user)


@router.post("/scan")
async def scan(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Read the mail now. Fails with "not connected" when there is no Gmail."""
    return await raising.scan(db, user)


class RaisePatch(Body):
    """A null goes back to what the mail says, and "none" is no round, whatever the mail says."""

    round: raising.Round | Literal["none"] | None = None
    target: float | None = Field(None, ge=0, le=1e11)


@router.patch("")
async def change_raise(patch: RaisePatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    saved = user.fundraise or {}
    user.fundraise = {**saved, "own": {**(saved.get("own") or {}), **patch.model_dump(exclude_unset=True)}}
    await db.commit()
    return raising.view(user)


class InvestorPatch(Body):
    email: str = Field(pattern=EMAIL, max_length=320)
    name: str | None = Field(None, max_length=200)
    firm: str | None = Field(None, max_length=200)
    stage: raising.Stage | None = None
    amount: float | None = Field(None, ge=0, le=1e11)
    hidden: bool | None = None


@router.put("/investors")
async def change_investor(patch: InvestorPatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Add an investor, or correct one."""
    saved = user.fundraise or {}
    own = saved.get("own") or {}
    investors = own.get("investors") or {}
    email = patch.email.lower()
    change = patch.model_dump(exclude_unset=True, exclude={"email"})
    if email in investors or len(investors) < 500:
        investors = {**investors, email: {**(investors.get(email) or {}), **change}}
    user.fundraise = {**saved, "own": {**own, "investors": investors}}
    await db.commit()
    return raising.view(user)
