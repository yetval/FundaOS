"""AI models: keys for each company, which model does which job, and how many tokens are left."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm, providers, setup
from ..agent.setup import PROVIDERS, TIERS, ProviderId
from ..auth import current_user
from ..db import get_db
from ..logos import logo
from ..models import User
from ..services import ai_usage, secrets

router = APIRouter(prefix="/ai", tags=["ai"])


async def _state(db: AsyncSession, user: User) -> dict[str, Any]:
    now = await setup.use(db, user)
    tiers = {}
    for tier in TIERS:
        choice, picked = now.choice(tier), now.chosen.get(tier)
        tiers[tier] = {
            "provider": choice.provider if choice else None,
            "model": choice.model if choice else None,
            "picked": picked is not None and picked == choice,
            # Picked, but the key it needs is gone, so another model does the job.
            "missing_key": PROVIDERS[picked.provider].name if picked and picked != choice else None,
        }
    return {
        "providers": [
            {
                "id": name,
                "name": p.name,
                "logo": logo(name),
                "keys_url": p.keys_url,
                "setting": p.setting,
                "key": "app" if name in now.saved else "server" if setup.server_key(name) else None,
                "suggested": p.suggested,
            }
            for name, p in PROVIDERS.items()
        ],
        "tiers": tiers,
        "usage": await ai_usage.summary(db, user),
    }


@router.get("")
async def get_ai(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await _state(db, user)


async def _models(provider: str, key: str) -> list[dict[str, str]]:
    if provider != "anthropic":
        return await providers.list_models(provider, key)
    page = await llm.client(key).models.list(limit=100)
    return [{"id": m.id, "name": m.display_name} for m in page.data]


class Key(BaseModel):
    key: str = Field(min_length=8, max_length=500, pattern=r"^[!-~]+$")


@router.put("/keys/{provider}")
async def save_key(provider: ProviderId, body: Key, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Try a key by listing its models, and save it unless the provider says it's wrong."""
    checked = True
    try:
        await _models(provider, body.key)
    except llm.ERRORS as exc:
        if isinstance(exc, (llm.AuthenticationError, llm.PermissionDeniedError)) or getattr(exc, "kind", "") == "key":
            raise HTTPException(status_code=400, detail=f"{PROVIDERS[provider].name} doesn't accept this key. Copy it again, or make a new one.") from exc
        checked = False  # nobody answered, so it may still be right
    await secrets.save(db, user.id, f"ai:{provider}", body.key)
    return {**await _state(db, user), "checked": checked}


@router.delete("/keys/{provider}")
async def remove_key(provider: ProviderId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    await secrets.remove(db, user.id, f"ai:{provider}")
    return await _state(db, user)


@router.get("/models/{provider}")
async def list_models(provider: ProviderId, user: User = Depends(current_user)):
    key = setup.current().key(provider)
    if not key:
        raise HTTPException(status_code=409, detail=f"Add a key for {PROVIDERS[provider].name} first")
    return {"models": await _models(provider, key)}


class Pick(BaseModel):
    provider: ProviderId
    model: str = Field(min_length=1, max_length=120, pattern=r"^[A-Za-z0-9._:/@-]+$")


class AiPatch(BaseModel):
    """Only what is in the request changes. A null pick goes back to the default model."""

    orchestrator: Pick | None = None
    agent: Pick | None = None
    subagent: Pick | None = None
    monthly_budget: int | None = Field(None, ge=1000, le=2_000_000_000)


@router.patch("")
async def change_ai(patch: AiPatch, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    change = patch.model_dump(exclude_unset=True)
    if "monthly_budget" in change:
        user.ai_monthly_budget = change.pop("monthly_budget")
    if change:
        user.ai_models = {k: v for k, v in {**(user.ai_models or {}), **change}.items() if v}
    await db.commit()
    return await _state(db, user)
