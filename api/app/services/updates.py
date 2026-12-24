"""Monthly investor update drafted from real Stripe, GitHub and email data."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm
from ..agent.agent import system_prompt
from ..integrations import github, gmail
from ..integrations.client import NotConnected, ProviderError
from ..models import Email, InvestorUpdate, User
from .inbox import AlreadySent
from .brief import _money
from .metrics import business_metrics, runway_is_solid
from .spending import months_text


class UpdateDraft(BaseModel):
    subject: str
    body: str


UPDATE_RULES = """Write the founder's monthly investor update email.
Structure the body as plain text with these short sections: a two-sentence TL;DR, Metrics (MRR and growth, new customers, churn, runway, and own_numbers, which the founder tracks by hand),
Wins (shipped work and notable customer moments), Lowlights (honest, one or two lines), Asks (one to three specific asks investors can help with).
"mrr_notes" and "runway_notes" say what a number leaves out. Never give a number as more than it is.
Use only the numbers and facts given. Where a number is missing, leave that line out rather than guessing.
Keep it under 300 words, confident and plain. Sign with the founder's first name.
subject: "<Company> update: <Month Year>"."""


# What only the founder can write. The app counts the ones left, by the same words (app/src/lib/updates.ts).
PROMPTS = {"Shipped": "[Reword these for investors]", "What went well": "[Two or three wins]", "What was hard": "[One or two honest lines]", "Where you can help": "[One specific ask]"}


def unfilled(body: str) -> list[str]:
    return [p for p in PROMPTS.values() if p in body]


def period_label(now: datetime | None = None, offset: int = 0) -> str:
    """The month it is where the founder is."""
    return ((now or datetime.now(timezone.utc)) + timedelta(minutes=offset)).strftime("%B %Y")


OWN_NUMBER_DAYS = 45


def own_numbers(workspace: dict[str, Any] | None, today: date) -> list[dict[str, Any]]:
    """The latest value of each number the founder keeps on their boards, unless it's old."""
    out: dict[str, dict[str, Any]] = {}
    for board in [workspace or {}, *((workspace or {}).get("boards") or [])]:
        for panel in board.get("panels") or []:
            if panel.get("type") != "numbers":
                continue
            for n in (panel.get("config") or {}).get("numbers") or []:
                try:  # panels hold whatever the app saved, so nothing about the shape is certain
                    day, value = n["points"][-1]
                    name, unit = str(n["name"]).strip(), n.get("unit") or ""
                    if not name or (today - date.fromisoformat(day)).days > OWN_NUMBER_DAYS:
                        continue
                    text = f"{abs(value):,.2f}".rstrip("0").rstrip(".")
                except (KeyError, IndexError, TypeError, ValueError, AttributeError):
                    continue
                shown = f"{'-' if value < 0 else ''}{text}%" if unit == "%" else f"{'-' if value < 0 else ''}{unit}{text}"
                out[name.lower()] = {"name": name, "value": shown, "on": day}
    return list(out.values())


async def generate(db: AsyncSession, user: User) -> InvestorUpdate:
    metrics = await business_metrics(user)
    if not runway_is_solid(metrics):  # it stands on an account that didn't answer, and this goes to investors
        metrics = {k: v for k, v in metrics.items() if k not in ("runway_months", "net_burn", "note")}
    try:
        code = await github.recent_activity(user.id, list(user.github_repos or []), days=30)
    except (NotConnected, ProviderError, httpx.HTTPError):
        code = None
    since = datetime.now(timezone.utc) - timedelta(days=30)
    notable = (
        await db.execute(
            select(Email).where(Email.user_id == user.id, Email.received_at >= since, Email.lane.in_(["urgent", "reply"])).limit(20)
        )
    ).scalars().all()
    data = {
        "company": user.company_name,
        "period": period_label(offset=user.tz_offset or 0),
        "metrics": metrics,
        "own_numbers": own_numbers(user.workspace, (datetime.now(timezone.utc) + timedelta(minutes=user.tz_offset or 0)).date()),
        "shipped": code,
        "notable_emails": [{"from": e.from_name or e.from_email, "subject": e.subject, "summary": e.summary} for e in notable],
    }
    if llm.available():
        draft = await llm.parse(
            system_prompt(user, UPDATE_RULES),
            f"Data for this month as JSON:\n{json.dumps(data, default=str)}",
            UpdateDraft,
            effort="medium",
        )
    else:
        mrr = metrics.get("mrr")
        lines = [f"Hi all,\n\nHere's our update for {data['period']}."]
        numbers = []
        if mrr is not None:
            numbers.append(f"- MRR: {_money(mrr, metrics.get('currency') or 'usd')}")
        if metrics.get("new_customers_30d") is not None:
            numbers.append(f"- New customers (30d): {metrics['new_customers_30d']}")
        if metrics.get("runway_months") is not None:
            numbers.append(f"- Runway: {months_text(metrics['runway_months'])}")
        numbers += [f"- {n['name']}: {n['value']}" for n in data["own_numbers"]]
        if numbers:
            lines += ["\nMetrics", *numbers]
        shipped = [p["title"] for r in (code or {}).get("repos", []) for p in r["merged_pull_requests"]]
        for title, prompt in PROMPTS.items():
            if title != "Shipped":
                lines.append(f"\n{title}\n{prompt}")
            elif shipped:  # pull request titles are written for engineers, so they are a start and not the text
                lines += [f"\n{title}", prompt, *(f"- {name}" for name in shipped[:5])]
        lines.append(f"\nThanks,\n{(user.name or '').split(' ')[0]}")
        draft = UpdateDraft(subject=f"{user.company_name or 'Company'} update: {data['period']}", body="\n".join(lines))
    update = InvestorUpdate(
        user_id=user.id,
        period=data["period"],
        subject=draft.subject,
        body=draft.body,
        metrics=json.loads(json.dumps(metrics, default=str)),
        recipients=list(user.investor_emails or []),
        status="draft",
    )
    db.add(update)
    await db.commit()
    return update


_sending: set[int] = set()


def is_sending(update: InvestorUpdate) -> bool:
    return update.id in _sending


async def send(db: AsyncSession, user: User, update: InvestorUpdate) -> InvestorUpdate:
    if update.id in _sending:
        raise AlreadySent("This update is already being sent")
    _sending.add(update.id)
    try:
        await db.refresh(update)
        if update.status == "sent":
            raise AlreadySent("Already sent")
        return await _send(db, user, update)
    finally:
        _sending.discard(update.id)


async def _send(db: AsyncSession, user: User, update: InvestorUpdate) -> InvestorUpdate:
    recipients = gmail.valid_addresses(update.recipients or [])
    if not recipients:
        raise ValueError("Add at least one investor email address")
    if left := unfilled(update.body):
        raise ValueError(f"Fill in or delete {' and '.join(left)} first")
    await gmail.send_new(user.id, to=recipients, subject=update.subject, body=update.body)
    update.status = "sent"
    update.sent_at = datetime.now(timezone.utc)
    await db.commit()
    return update
