"""Which AI models do the work, and with whose keys.

There are three jobs. The orchestrator answers questions and hands parts of them out. Agents do one job each: a
draft, the brief, or a part the orchestrator gave them. Subagents do the small, frequent work. Each can use a
model from a different company.

The setup of the founder being served lives in a context variable, so every AI call in a request uses it.
"""

from __future__ import annotations

import os
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Literal, get_args

from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..models import User
from ..services import secrets

Tier = Literal["orchestrator", "agent", "subagent"]
TIERS: tuple[Tier, ...] = get_args(Tier)
ProviderId = Literal["anthropic", "openai", "google", "xai", "openrouter"]


@dataclass(frozen=True)
class Provider:
    name: str
    setting: str  # the server setting that holds a key for everyone
    keys_url: str
    # How to talk to it: Anthropic's own SDK, OpenAI's Responses API, or Chat Completions.
    style: Literal["anthropic", "responses", "chat"]
    base: str
    # Used until the founder picks a model, and shown first in the list.
    suggested: dict[Tier, str]


PROVIDERS: dict[str, Provider] = {
    "anthropic": Provider(
        "Anthropic", "ANTHROPIC_API_KEY", "https://platform.claude.com/settings/keys", "anthropic", "https://api.anthropic.com/v1",
        {"orchestrator": "claude-opus-5-6", "agent": "claude-sonnet-5-6", "subagent": "claude-haiku-5-5"},
    ),
    "openai": Provider(
        "OpenAI", "OPENAI_API_KEY", "https://platform.openai.com/api-keys", "responses", "https://api.openai.com/v1",
        {"orchestrator": "gpt-6.3-astra", "agent": "gpt-6.2-sol", "subagent": "gpt-6-luna"},
    ),
    "google": Provider(
        "Google Gemini", "GEMINI_API_KEY", "https://aistudio.google.com/apikey", "chat", "https://generativelanguage.googleapis.com/v1beta/openai",
        {"orchestrator": "gemini-helium", "agent": "gemini-helium", "subagent": "gemini-3.8-flash"},
    ),
    "xai": Provider(
        "xAI", "XAI_API_KEY", "https://console.x.ai", "responses", "https://api.x.ai/v1",
        {"orchestrator": "grok-4.7", "agent": "grok-4.7", "subagent": "grok-4.7"},
    ),
    # One key for models from many companies. There is no sensible default among hundreds.
    "openrouter": Provider("OpenRouter", "OPENROUTER_API_KEY", "https://openrouter.ai/settings/keys", "chat", "https://openrouter.ai/api/v1", {}),
}


CLAUDE_PROFILE = "fundaos"  # its own sign-in, apart from the one other Claude tools on this computer use
SIGNED_IN = "@signed-in"  # in place of a key: use that profile


class PlanToken(str):
    """A ChatGPT sign-in, used in place of an OpenAI key. The work then counts against the founder's ChatGPT plan."""

    models: tuple[str, ...] = ()  # what the plan has, when known


@dataclass(frozen=True)
class Choice:
    provider: str
    model: str


@dataclass
class Setup:
    user_id: str | None = None
    saved: dict[str, str] = field(default_factory=dict, repr=False)  # keys added in the app
    chosen: dict[str, Choice] = field(default_factory=dict)

    def key(self, provider: str) -> str | None:
        return self.saved.get(provider) or server_key(provider)

    def choice(self, tier: Tier) -> Choice | None:
        """The model for a job: the founder's pick, or a default from a provider that has a key."""
        picked = self.chosen.get(tier)
        if picked and self.key(picked.provider):
            return picked
        # Before models could be picked, everything used the one in ANTHROPIC_MODEL. That stays the default.
        if self.key("anthropic"):
            return Choice("anthropic", get_settings().anthropic_model)
        for name, provider in PROVIDERS.items():
            key = self.key(name)
            if provider.suggested and key:
                model = provider.suggested[tier]
                has = getattr(key, "models", ())  # a plan can lack the model a key would use
                return Choice(name, has[0] if has and model not in has else model)
        return None


def server_key(provider: str) -> str | None:
    name = PROVIDERS[provider].setting
    return getattr(get_settings(), name.lower(), None) or os.getenv(name) or None


_current: ContextVar[Setup | None] = ContextVar("ai_setup", default=None)


def current() -> Setup:
    return _current.get() or Setup()


def read_choices(stored: dict | None) -> dict[str, Choice]:
    out = {}
    for tier in TIERS:
        pick = (stored or {}).get(tier) or {}
        if pick.get("provider") in PROVIDERS and pick.get("model"):
            out[tier] = Choice(pick["provider"], pick["model"])
    return out


async def use(db: AsyncSession, user: User) -> Setup:
    """From here on, AI calls in this request or job use this founder's models and keys."""
    saved = await secrets.load(db, user.id, "ai:")
    if await secrets.load(db, user.id, "oauth:openai"):
        from ..integrations import signin

        token = await signin.token(user.id, "openai")
        if token:
            saved["openai"] = PlanToken(token)
            saved["openai"].models = (await signin.status(user.id, "openai")).models
    setup = Setup(user.id, saved, read_choices(user.ai_models))
    _current.set(setup)
    return setup
