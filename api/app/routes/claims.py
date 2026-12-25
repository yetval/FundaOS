"""Taking, keeping and giving back the claim on a bug. See services/claims.py."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..db import get_db
from ..models import User
from ..services import claims, promises
from ..trouble import Body
from .inbox import _get as get_email

router = APIRouter(prefix="/fix-claims", tags=["claims"])

HOLDER = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9-]+$")


class Issue(BaseModel):
    repo: str = Field(max_length=140, pattern=rf"^{claims.REPO.pattern}$")
    number: int = Field(gt=0, lt=10**9)


class Take(Body):
    email_id: str = Field(max_length=128)
    holder: str = HOLDER
    who: str = Field(min_length=1, max_length=80, pattern=r"\S")
    issue: Issue | None = None
    instead_of: str | None = Field(None, max_length=36)


async def _taken(db: AsyncSession, exc: claims.Taken, holder: str) -> JSONResponse:
    claim = await claims.described(db, exc.claim, holder) if exc.claim else None
    return JSONResponse(status_code=409, content={"detail": str(exc), "code": "claimed", "claim": claim})


@router.post("")
async def take(req: Take, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    e = await get_email(db, user, req.email_id)
    issue = claims.issue_key(req.issue.repo, req.issue.number) if req.issue else None
    try:
        claim = await claims.take(db, user, e, req.holder, " ".join(req.who.split()), issue, req.instead_of)
    except claims.Taken as exc:
        return await _taken(db, exc, req.holder)
    return {"claim": await claims.described(db, claim, req.holder)}


class Mine(BaseModel):
    holder: str = HOLDER


@router.patch("/{claim_id}")
async def beat(claim_id: str, req: Mine, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    try:
        await claims.beat(db, user.id, claim_id, req.holder)
    except claims.Taken as exc:
        return await _taken(db, exc, req.holder)
    return {"ok": True}


@router.post("/{claim_id}/release")
async def release(claim_id: str, req: Mine, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    await claims.release(db, user.id, claim_id, req.holder)
    return {"ok": True}


class Customer(Mine):
    email_id: str = Field(max_length=128)


@router.post("/{claim_id}/customers")
async def add_customer(claim_id: str, req: Customer, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Another customer reported the bug that this computer is fixing already."""
    e = await get_email(db, user, req.email_id)
    try:
        await promises.join_fix(db, user, claim_id, req.holder, e)
    except claims.Taken as exc:
        return await _taken(db, exc, req.holder)
    return {"ok": True}
