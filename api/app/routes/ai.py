"""AI models: keys for each company, which model does which job, and how many tokens are left."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm, providers, setup
from ..agent.setup import PROVIDERS, TIERS, ProviderId
from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..integrations import signin
from ..logos import logo
from ..models import User
from ..services import ai_usage, secrets
from .apps import base_of, sign_in_link

router = APIRouter(prefix="/ai", tags=["ai"])


def _own_computer(request: Request) -> bool:
    """The server runs where the founder sits, so a sign-in kept on this computer is theirs."""
    return get_settings().auth_mode == "dev" and urlsplit(base_of(request)).hostname in signin.LOOPBACK


async def _sign_in(provider: str, now: setup.Setup, request: Request) -> dict[str, Any] | None:
    """What the app shows about signing in to this company. None where only a key works."""
    if provider == "openai" and signin.available("openai", base_of(request)):
        s = await signin.status(now.user_id or "", "openai")
        return {"in": "browser", "on": s.on, "ended": s.expired, "account": s.account or None, "declined": s.declined}
    if provider == "openrouter" and signin.available("openrouter", base_of(request)):
        return {"in": "browser", "on": False, "ended": False, "account": None, "declined": False}
    if provider == "anthropic" and _own_computer(request):
        return {"in": "terminal", "on": now.saved.get("anthropic") == setup.SIGNED_IN, "ended": False, "account": None, "declined": False, "command": CLAUDE_SIGN_IN}
    return None


# Anthropic's own command line tool signs in, in a terminal the founder sees. Its installer only runs when it isn't there.
# The sign-in also becomes the one Claude Code and the SDKs use, and would bill their work to it, so the choice from before is put back.
CLAUDE_SIGN_IN = (
    'PATH="$HOME/.local/bin:$PATH"; command -v ant >/dev/null || curl -fsSL https://platform.claude.com/install/ant.sh | sh; '
    'f="${ANTHROPIC_CONFIG_DIR:-$HOME/.config/anthropic}/active_config"; was=$(cat "$f" 2>/dev/null); '
    f"ant auth login --profile {setup.CLAUDE_PROFILE}; "
    f'if [ -n "$was" ] && [ "$was" != {setup.CLAUDE_PROFILE} ]; then echo "$was" > "$f"; else rm -f "$f"; fi'
)


async def _state(db: AsyncSession, user: User, request: Request) -> dict[str, Any]:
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
                "key": _key(name, now),
                "signin": await _sign_in(name, now, request),
                "suggested": p.suggested,
            }
            for name, p in PROVIDERS.items()
        ],
        "tiers": tiers,
        "usage": await ai_usage.summary(db, user),
    }


def _key(name: str, now: setup.Setup) -> str | None:
    """Where the access to this company comes from."""
    saved = now.saved.get(name)
    if isinstance(saved, setup.PlanToken) or saved == setup.SIGNED_IN:
        return "signin"
    return "app" if saved else "server" if setup.server_key(name) else None


@router.get("")
async def get_ai(request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await _state(db, user, request)


async def _models(provider: str, key: str) -> list[dict[str, str]]:
    if provider != "anthropic":
        return await providers.list_models(provider, key)
    page = await llm.client(key).models.list(limit=100)
    return [{"id": m.id, "name": m.display_name} for m in page.data]


class Key(BaseModel):
    key: str = Field(min_length=8, max_length=500)


@router.put("/keys/{provider}")
async def save_key(provider: ProviderId, body: Key, request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Try a key by listing its models, and save it unless the provider says it's wrong."""
    checked = True
    if not re.fullmatch(r"[!-~]+", body.key):
        raise HTTPException(status_code=422, detail="That doesn't look like a key. Copy it again, without spaces.")
    if body.key == setup.SIGNED_IN:  # stands for a sign-in on this computer, and isn't something to type
        raise HTTPException(status_code=400, detail="That isn't a key.")
    try:
        await _models(provider, body.key)
    except llm.ERRORS as exc:
        if isinstance(exc, (llm.AuthenticationError, llm.PermissionDeniedError)) or getattr(exc, "kind", "") == "key":
            raise HTTPException(status_code=400, detail=f"{PROVIDERS[provider].name} doesn't accept this key. Copy it again, or make a new one.") from exc
        checked = False  # nobody answered, so it may still be right
    await secrets.save(db, user.id, f"ai:{provider}", body.key)
    return {**await _state(db, user, request), "checked": checked}


@router.delete("/keys/{provider}")
async def remove_key(provider: ProviderId, request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    await secrets.remove(db, user.id, f"ai:{provider}")
    return await _state(db, user, request)


class SignIn(BaseModel):
    another: bool = False  # not the account from last time


@router.post("/signin/{provider}")
async def sign_in(provider: ProviderId, body: SignIn, request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """A link for the browser. For Claude, whose sign-in happened in a terminal, this looks whether it worked."""
    if provider in ("openai", "openrouter") and signin.available(provider, base_of(request)):
        return sign_in_link(user, request, signin.SERVICES[provider], body.another)
    if provider != "anthropic" or not _own_computer(request):
        raise HTTPException(status_code=404, detail=f"{PROVIDERS[provider].name} only takes a key here")
    llm._client.cache_clear()  # it remembers the sign-in from before
    try:
        await _models("anthropic", setup.SIGNED_IN)
    except (llm.AnthropicError, OSError) as exc:
        print(f"[ai] the Claude sign-in doesn't work: {exc.__class__.__name__}")
        raise HTTPException(status_code=400, detail="There is no working Claude sign-in on this computer yet. The terminal says why.") from exc
    await secrets.save(db, user.id, "ai:anthropic", setup.SIGNED_IN)
    return await _state(db, user, request)


@router.delete("/signin/{provider}")
async def sign_out(provider: ProviderId, request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    told = True
    if provider == "openai":
        told = await signin.sign_out(user.id, "openai")
    elif provider == "anthropic" and setup.current().saved.get("anthropic") == setup.SIGNED_IN:
        await secrets.remove(db, user.id, "ai:anthropic")
    return {**await _state(db, user, request), "told": told}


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
async def change_ai(patch: AiPatch, request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    change = patch.model_dump(exclude_unset=True)
    if "monthly_budget" in change:
        user.ai_monthly_budget = change.pop("monthly_budget")
    if change:
        user.ai_models = {k: v for k, v in {**(user.ai_models or {}), **change}.items() if v}
    await db.commit()
    return await _state(db, user, request)
