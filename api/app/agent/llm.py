"""Every AI call goes through here. Claude uses Anthropic's SDK, the other companies' models use providers.py."""

from __future__ import annotations

from functools import lru_cache
from typing import Any, TypeVar

from anthropic import AnthropicError, APIError, APITimeoutError, AsyncAnthropic, AuthenticationError, NotFoundError, PermissionDeniedError, RateLimitError
from anthropic.types.beta import BetaMessage
from pydantic import BaseModel

from ..config import get_settings
from ..services import ai_usage
from . import providers, setup
from .providers import AIError
from .setup import Choice, Tier

# Server-side fallback: if the model declines a request for policy reasons, the API
# retries it on the model's default fallback inside the same call.
FALLBACK_BETA = "server-side-fallback-2026-07-01"

T = TypeVar("T", bound=BaseModel)


class LLMUnavailable(RuntimeError):
    pass


class Refused(RuntimeError):
    pass


class NoAnswer(RuntimeError):
    """The model replied, but not with anything usable."""


# Everything that can go wrong with an AI call once a key is set.
ERRORS = (AnthropicError, AIError, Refused, NoAnswer)

# The SDK's default is ten minutes, far longer than anyone watches a spinner. One retry can double this.
TIMEOUT_SECONDS = 60.0
# A demo has an audience. Past this, demo mode uses its fixed wording instead of waiting.
DEMO_TIMEOUT_SECONDS = 20.0


EXPLAIN = {
    "key": "{0} didn't accept the key. Add a new one in Settings, under AI models.",
    "limit": "{0} is over its usage limit, or out of credit. Try again later, or pick another model.",
    "timeout": "{0} took too long to answer. Try again.",
    "offline": "Couldn't reach {0}. Check your internet connection.",
    "model": "{0} doesn't have this model any more, or your key can't use it. Pick another one in Settings, under AI models.",
    "plan_limit": "You've reached a usage limit on your ChatGPT plan. See it at chatgpt.com/settings/usage, or pick another model.",
    "plan_off": "ChatGPT doesn't let this account use its plan in other apps. Add an OpenAI key, or pick another model.",
    "signin": "Your {0} sign-in has ended. Sign in again under AI models.",
    "refused": "The AI declined this request.",
}


def explain(exc: Exception) -> str:
    """What went wrong, for the founder. Never includes the provider's raw response."""
    if isinstance(exc, AIError):
        return EXPLAIN.get(exc.kind, "{0} didn't answer. Try again in a moment.").format(exc.provider)
    if isinstance(exc, NotFoundError):
        return EXPLAIN["model"].format("Anthropic")
    if isinstance(exc, (AuthenticationError, PermissionDeniedError)) and setup.current().key("anthropic") == setup.SIGNED_IN:
        return EXPLAIN["signin"].format("Claude")
    if isinstance(exc, (AuthenticationError, PermissionDeniedError)):
        return "Anthropic didn't accept the AI key. Add a new one in Settings, or check ANTHROPIC_API_KEY on your server."
    if isinstance(exc, RateLimitError):
        return "The AI is over its usage limit right now. Try again in a minute."
    if isinstance(exc, APITimeoutError):
        return "The AI took too long to answer. Try again."
    if isinstance(exc, Refused):
        return "The AI declined this request."
    if isinstance(exc, AnthropicError) and not isinstance(exc, APIError):  # the SDK couldn't use the sign-in on this computer
        return EXPLAIN["signin"].format("Claude")
    return "The AI didn't answer. Try again in a moment."


def available() -> bool:
    return setup.current().choice("agent") is not None


def pick(tier: Tier) -> tuple[Choice, str]:
    """The model and key for a job."""
    now = setup.current()
    choice = now.choice(tier)
    if not choice:
        raise LLMUnavailable("Add an AI key in Settings, or set ANTHROPIC_API_KEY on the server")
    return choice, now.key(choice.provider) or ""


def timeout() -> float:
    return DEMO_TIMEOUT_SECONDS if get_settings().demo_mode else TIMEOUT_SECONDS


@lru_cache(maxsize=32)
def _client(key: str, seconds: float, retries: int) -> AsyncAnthropic:
    if key == setup.SIGNED_IN:  # the SDK reads the sign-in and keeps it alive
        return AsyncAnthropic(profile=setup.CLAUDE_PROFILE, timeout=seconds, max_retries=retries)
    return AsyncAnthropic(api_key=key, timeout=seconds, max_retries=retries)


def client(key: str) -> AsyncAnthropic:
    return _client(key, timeout(), 0 if get_settings().demo_mode else 1)


# Older models, which the founder can also pick, answer a setting they don't know with an error.
_NO_EFFORT = ("claude-haiku-4", "claude-sonnet-4-5", "claude-sonnet-4-0", "claude-opus-4-0", "claude-opus-4-1", "claude-3")
_HAS_FALLBACK = ("claude-fable-5", "claude-opus-5", "claude-sonnet-5-5", "claude-sonnet-5-6")


def claude_options(model: str, effort: str) -> dict[str, Any]:
    """The settings this Claude model takes."""
    out: dict[str, Any] = {}
    if not model.startswith(_NO_EFFORT):
        out["output_config"] = {"effort": effort}
    if model.startswith(_HAS_FALLBACK):
        out |= {"betas": [FALLBACK_BETA], "fallbacks": "default"}
    return out


def counter(tier: Tier, choice: Choice) -> providers.OnUsage:
    """Counts the tokens of each reply against this founder's month."""
    user_id = setup.current().user_id

    async def count(used: providers.Usage) -> None:
        await ai_usage.record(user_id, tier, choice.provider, choice.model, used.input_tokens, used.output_tokens)

    return count


def claude_usage(message: Any) -> providers.Usage:
    u = message.usage
    cached = (getattr(u, "cache_read_input_tokens", None) or 0) + (getattr(u, "cache_creation_input_tokens", None) or 0)
    return providers.Usage((u.input_tokens or 0) + cached, u.output_tokens or 0)


async def parse(system: str, prompt: str, schema: type[T], *, effort: str = "low", tier: Tier = "agent") -> T:
    """One structured-output call that returns a validated instance of `schema`."""
    choice, key = pick(tier)
    count = counter(tier, choice)
    try:
        if choice.provider != "anthropic":
            text = await providers.structured(choice, key, system, prompt, schema, effort=effort, timeout=timeout(), on_usage=count)
            return schema.model_validate_json(text)
        raw = await client(key).beta.messages.with_raw_response.parse(
            model=choice.model,
            max_tokens=16000,
            system=system,
            messages=[{"role": "user", "content": prompt}],
            output_format=schema,
            **claude_options(choice.model, effort),
        )
        message = BetaMessage.construct(**raw.http_response.json())
    except AIError as exc:
        if exc.kind == "refused":
            raise Refused("The model declined this request") from exc
        raise
    except ValueError as exc:  # cut off or malformed
        raise NoAnswer("Unreadable structured output") from exc
    await count(claude_usage(message))
    if message.stop_reason == "refusal":
        raise Refused("The model declined this request")
    try:
        response = await raw.parse()
    except ValueError as exc:  # cut off or malformed, and paid for all the same
        raise NoAnswer("Unreadable structured output") from exc
    parsed = response.parsed_output
    if parsed is None:
        raise NoAnswer(f"No structured output (stop_reason={response.stop_reason})")
    return parsed
