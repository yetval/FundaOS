"""Try the keys a founder pastes with one small read each, so a wrong one is caught before it's saved."""

from __future__ import annotations

import asyncio
from typing import Any, Literal

import httpx

from ..config import get_settings
from . import calendar_ics, gmail_imap
from .client import ProviderError, Rejected, Unreachable, unreachable

KeyName = Literal[
    "ANTHROPIC_API_KEY", "STRIPE_API_KEY", "MERCURY_API_TOKEN", "GITHUB_TOKEN", "GMAIL_ADDRESS", "GMAIL_APP_PASSWORD", "CALENDAR_ICS_URL"
]
GMAIL = ("GMAIL_ADDRESS", "GMAIL_APP_PASSWORD")

# Name, address, and what else to look for when the key is real but can't read what FundaOS needs.
READS = {
    "ANTHROPIC_API_KEY": ("Anthropic", "https://api.anthropic.com/v1/models?limit=1", "Check that it can use the API."),
    "STRIPE_API_KEY": ("Stripe", "https://api.stripe.com/v1/subscriptions?limit=1", "Give it read access to Customers and Subscriptions."),
    "MERCURY_API_TOKEN": ("Mercury", "https://api.mercury.com/api/v1/accounts", "Give it read access to accounts."),
    "GITHUB_TOKEN": ("GitHub", "https://api.github.com/user", "Give it read access to your repos."),
}


# What a classic GitHub token can do beyond reading. Fine-grained tokens don't say what they may do.
_GITHUB_WRITES = {"repo", "public_repo", "repo_deployment", "workflow", "delete_repo", "gist", "user", "project", "codespace"}


def _too_much(name: str, key: str, scopes: str) -> str:
    """Said before the key is saved, when it shows that it can do more than read. "" when it doesn't show."""
    if name == "STRIPE_API_KEY" and key.startswith("sk_") and not key.startswith("sk_test_"):
        return "This is a full-access key. Whoever has it can move money. FundaOS only reads, so a restricted key is enough."
    if name == "GITHUB_TOKEN":
        writes = [s for s in (part.strip() for part in scopes.split(",")) if s in _GITHUB_WRITES or s.startswith(("admin:", "write:", "delete:"))]
        if writes:
            return f"This token can also change things on GitHub ({', '.join(writes[:4])}). FundaOS only reads, so a fine-grained, read-only token is enough."
    return ""


async def _read(name: str, key: str) -> str:
    """One read with the key. The answer says when it can do more than FundaOS needs."""
    label, url, access = READS[name]
    if not key.isascii() or not key.isprintable():
        raise Rejected("That doesn't look like a key. Copy it again.")
    headers = {"x-api-key": key, "anthropic-version": "2023-06-01"} if name == "ANTHROPIC_API_KEY" else {"Authorization": f"Bearer {key}"}
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(url, headers=headers)
    except httpx.HTTPError:
        raise unreachable(label) from None
    if resp.status_code == 401:
        raise Rejected(f"{label} doesn't accept this key. Copy it again, or make a new one.")
    if resp.status_code == 403:
        raise Rejected(f"{label} knows this key, but it isn't allowed to read enough. {access}")
    if resp.status_code >= 400:
        raise Unreachable(f"{label} isn't answering right now.")
    return _too_much(name, key, resp.headers.get("x-oauth-scopes", ""))


async def _gmail(address: str, password: str) -> None:
    await gmail_imap.check(gmail_imap.account(address, password))


async def _result(work: Any) -> dict[str, str]:
    try:
        warning = await work
    except Rejected as exc:
        return {"status": "rejected", "detail": str(exc)}
    except ProviderError as exc:
        return {"status": "unchecked", "detail": str(exc)}
    return {"status": "ok", "detail": "", **({"warning": warning} if warning else {})}


async def check(values: dict[KeyName, str]) -> dict[str, dict[str, str]]:
    """A result for each name: ok, rejected (with the reason), or unchecked (no answer, so nothing is known).

    `warning` comes with a key that can do more than read."""
    values = {k: v.strip() for k, v in values.items() if v.strip()}  # type: ignore[misc]
    settings = get_settings()
    if settings.demo_mode:  # the sample company never calls anyone
        return {name: {"status": "unchecked", "detail": "The sample company doesn't check keys."} for name in values}
    jobs: dict[str, Any] = {name: _read(name, value) for name, value in values.items() if name in READS}
    if "CALENDAR_ICS_URL" in values:
        jobs["CALENDAR_ICS_URL"] = calendar_ics.check(values["CALENDAR_ICS_URL"])
    out: dict[str, dict[str, str]] = {}
    if any(name in values for name in GMAIL):
        own = settings.auth_mode == "dev"  # on a server with many accounts, what is set there is someone else's
        address = values.get("GMAIL_ADDRESS") or (settings.gmail_address if own else None)
        password = values.get("GMAIL_APP_PASSWORD") or (settings.gmail_app_password if own else None)
        if address and not gmail_imap.ADDRESS.fullmatch(address.strip()):
            out["GMAIL_ADDRESS"] = {"status": "rejected", "detail": "That isn't an email address."}
        elif address and password:
            jobs["GMAIL_APP_PASSWORD" if "GMAIL_APP_PASSWORD" in values else "GMAIL_ADDRESS"] = _gmail(address, password)
        elif address:
            out["GMAIL_APP_PASSWORD"] = {"status": "rejected", "detail": "Gmail needs an app password too."}
        else:
            out["GMAIL_ADDRESS"] = {"status": "rejected", "detail": "Add the Gmail address this app password is for."}
    results = await asyncio.gather(*(_result(job) for job in jobs.values()))
    out |= dict(zip(jobs, results, strict=True))
    for name, result in out.items():  # a key says some of it by itself, so this also works offline
        if result["status"] == "unchecked" and (warning := _too_much(name, values.get(name, ""), "")):
            result["warning"] = warning
    return out
