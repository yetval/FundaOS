"""Monthly investor update drafted from real Stripe, GitHub and email data."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm
from ..agent.agent import system_prompt
from ..integrations import github, gmail
from ..integrations.client import NotConnected, ProviderError
from ..models import Email, InvestorUpdate, User
from .inbox import AlreadySent
from .metrics import business_metrics


class UpdateDraft(BaseModel):
    subject: str
    body: str


UPDATE_RULES = """Write the founder's monthly investor update email.
Structure the body as plain text with these short sections: a two-sentence TL;DR, Metrics (MRR and growth, new customers, churn, runway),
Wins (shipped work and notable customer moments), Lowlights (honest, one or two lines), Asks (one to three specific asks investors can help with).
Use only the numbers and facts given. Where a number is missing, leave that line out rather than guessing.
Keep it under 300 words, confident and plain. Sign with the founder's first name.
subject: "<Company> update: <Month Year>"."""


def period_label(now: datetime | None = None) -> str:
    return (now or datetime.now(timezone.utc)).strftime("%B %Y")


async def generate(db: AsyncSession, user: User) -> InvestorUpdate:
    metrics = await business_metrics(user)
    try:
        code = await github.recent_activity(user.id, list(user.github_repos or []), days=30)
    except (NotConnected, ProviderError):
        code = None
    since = datetime.now(timezone.utc) - timedelta(days=30)
    notable = (
        await db.execute(
            select(Email).where(Email.user_id == user.id, Email.received_at >= since, Email.lane.in_(["urgent", "reply"])).limit(20)
        )
    ).scalars().all()
    data = {
        "company": user.company_name,
        "period": period_label(),
        "metrics": metrics,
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
            numbers.append(f"- MRR: ${mrr:,.0f}")
        if metrics.get("new_customers_30d") is not None:
            numbers.append(f"- New customers (30d): {metrics['new_customers_30d']}")
        if metrics.get("runway_months") is not None:
            numbers.append(f"- Runway: {metrics['runway_months']} months")
        if numbers:
            lines += ["\nMetrics", *numbers]
        shipped = [p["title"] for r in (code or {}).get("repos", []) for p in r["merged_pull_requests"]]
        if shipped:
            lines += ["\nShipped", *(f"- {title}" for title in shipped[:5])]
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
    await gmail.send_new(user.id, to=recipients, subject=update.subject, body=update.body)
    update.status = "sent"
    update.sent_at = datetime.now(timezone.utc)
    await db.commit()
    return update
