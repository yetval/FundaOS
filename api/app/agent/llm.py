from __future__ import annotations

import os
from functools import lru_cache
from typing import TypeVar

from anthropic import APIError, APITimeoutError, AsyncAnthropic, AuthenticationError, PermissionDeniedError, RateLimitError
from pydantic import BaseModel, ValidationError

from ..config import get_settings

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
ERRORS = (APIError, Refused, NoAnswer)

# The SDK's default is ten minutes, far longer than anyone watches a spinner. One retry can double this.
TIMEOUT_SECONDS = 60.0
# A demo has an audience. Past this, demo mode uses its fixed wording instead of waiting.
DEMO_TIMEOUT_SECONDS = 20.0


def explain(exc: Exception) -> str:
    """What went wrong, for the founder. Never includes the provider's raw response."""
    if isinstance(exc, (AuthenticationError, PermissionDeniedError)):
        return "The AI key on your server was rejected. Check ANTHROPIC_API_KEY."
    if isinstance(exc, RateLimitError):
        return "The AI is over its usage limit right now. Try again in a minute."
    if isinstance(exc, APITimeoutError):
        return "The AI took too long to answer. Try again."
    if isinstance(exc, Refused):
        return "The AI declined this request."
    return "The AI didn't answer. Try again in a moment."


def available() -> bool:
    return bool(get_settings().anthropic_api_key or os.getenv("ANTHROPIC_API_KEY"))


@lru_cache
def client() -> AsyncAnthropic:
    if not available():
        raise LLMUnavailable("ANTHROPIC_API_KEY is not set on the server")
    demo = get_settings().demo_mode
    return AsyncAnthropic(
        api_key=get_settings().anthropic_api_key or None,
        timeout=DEMO_TIMEOUT_SECONDS if demo else TIMEOUT_SECONDS,
        max_retries=0 if demo else 1,
    )


def model() -> str:
    return get_settings().anthropic_model


async def parse(system: str, prompt: str, schema: type[T], *, effort: str = "low") -> T:
    """One structured-output call that returns a validated instance of `schema`."""
    try:
        response = await client().beta.messages.parse(
            model=model(),
            max_tokens=16000,
            system=system,
            messages=[{"role": "user", "content": prompt}],
            output_format=schema,
            output_config={"effort": effort},
            betas=[FALLBACK_BETA],
            fallbacks="default",
        )
    except ValidationError as exc:  # cut off or malformed
        raise NoAnswer("Unreadable structured output") from exc
    if response.stop_reason == "refusal":
        raise Refused("The model declined this request")
    parsed = response.parsed_output
    if parsed is None:
        raise NoAnswer(f"No structured output (stop_reason={response.stop_reason})")
    return parsed
