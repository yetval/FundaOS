from __future__ import annotations

import os
from functools import lru_cache
from typing import TypeVar

from anthropic import AsyncAnthropic
from pydantic import BaseModel

from ..config import get_settings

# Server-side fallback: if the model declines a request for policy reasons, the API
# retries it on the model's default fallback inside the same call.
FALLBACK_BETA = "server-side-fallback-2026-07-01"

T = TypeVar("T", bound=BaseModel)


class LLMUnavailable(RuntimeError):
    pass


class Refused(RuntimeError):
    pass


def available() -> bool:
    return bool(get_settings().anthropic_api_key or os.getenv("ANTHROPIC_API_KEY"))


@lru_cache
def client() -> AsyncAnthropic:
    if not available():
        raise LLMUnavailable("ANTHROPIC_API_KEY is not set on the server")
    return AsyncAnthropic(api_key=get_settings().anthropic_api_key or None)


def model() -> str:
    return get_settings().anthropic_model


async def parse(system: str, prompt: str, schema: type[T], *, effort: str = "low") -> T:
    """One structured-output call that returns a validated instance of `schema`."""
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
    if response.stop_reason == "refusal":
        raise Refused("The model declined this request")
    parsed = response.parsed_output
    if parsed is None:
        raise RuntimeError(f"No structured output (stop_reason={response.stop_reason})")
    return parsed
