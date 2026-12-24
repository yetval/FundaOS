"""The marketplace, and the agents and skills each founder keeps in their stack."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from .. import market
from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..integrations import app_oauth
from ..integrations.client import connection_status
from ..logos import logo
from ..models import User
from ..services import secrets

router = APIRouter(prefix="/market", tags=["market"])

MAX_STACK = 200


async def _linked(db: AsyncSession, user: User) -> list[str]:
    core = [k for k, v in (await connection_status(user.id)).items() if v["connected"]]
    if get_settings().demo_mode:
        return core
    return [*core, *await secrets.load(db, user.id, "app:"), *await app_oauth.status(user.id)]


@router.get("")
async def get_market(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    # The sample company never calls anyone.
    skills, live = await market.skills(live=not get_settings().demo_mode)
    stack = list(user.stack or [])
    return {
        "agents": [{**a, "logo": logo(a["logo"])} for a in market.AGENTS],
        "skills": [{**{k: s[k] for k in ("id", "name", "maker", "about", "topic", "url")}, "logo": market.picture(s), "can": market.can_change(s)} for s in skills],
        "for_you": market.for_you(user.role or "ceo", user.business_type, await _linked(db, user), skills, set(stack)),
        "stack": stack,
        "live": live,
    }


class StackChange(BaseModel):
    id: str = Field(max_length=130)
    on: bool


@router.put("/stack")
async def change_stack(change: StackChange, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Add something from the marketplace, or take it off. What runs on the computer is up to the app."""
    stack = list(user.stack or [])
    if not change.on:
        stack = [i for i in stack if i != change.id]
    elif change.id not in stack:
        skills, _ = await market.skills(live=not get_settings().demo_mode)
        if change.id not in market.AGENT_IDS and all(s["id"] != change.id for s in skills):
            raise HTTPException(status_code=404, detail="That isn't in the marketplace any more")
        if len(stack) >= MAX_STACK:
            raise HTTPException(status_code=409, detail="Your stack is full. Take something off first.")
        stack.append(change.id)
    user.stack = stack
    await db.commit()
    return {"stack": stack}
