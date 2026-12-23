"""The morning brief: a ranked list of what needs the founder today."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import not_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agent import llm
from ..agent.agent import system_prompt
from ..integrations import github
from ..integrations.client import NotConnected, ProviderError
from ..models import Brief, Email, Incident, Monitor, User
from .inbox import in_view
from .metrics import business_metrics


class BriefItem(BaseModel):
    title: str
    detail: str
    kind: Literal["email", "metric", "system", "code", "other"]
    priority: Literal["high", "medium", "low"]
    ref_id: str | None = None  # email id or incident id the item points at


class BriefResult(BaseModel):
    headline: str
    items: list[BriefItem]


BRIEF_RULES = """Write the founder's morning brief.
headline: one short sentence, like "3 things need you today." (count the high-priority items).
items: at most 6, most important first. Each needs a short title and a one-sentence detail with the concrete fact.
Put things that need the founder's action first (urgent emails, outages, churn). Good news (revenue up, shipped work) goes after.
For emails set kind=email and ref_id to the email id. For incidents set kind=system and ref_id to the incident id.
Only use facts from the data given. Do not invent anything."""


async def gather(db: AsyncSession, user: User) -> dict[str, Any]:
    since = datetime.now(timezone.utc) - timedelta(hours=36)
    emails = (
        await db.execute(
            select(Email)
            .where(Email.user_id == user.id, in_view("open"), Email.lane.in_(["urgent", "reply"]))
            .order_by(Email.received_at.desc())
            .limit(15)
        )
    ).scalars().all()
    incidents = (
        await db.execute(select(Incident).where(Incident.user_id == user.id, Incident.started_at >= since))
    ).scalars().all()
    monitors = (await db.execute(select(Monitor).where(Monitor.user_id == user.id))).scalars().all()
    try:
        code = await github.recent_activity(user.id, list(user.github_repos or []), days=2)
    except (NotConnected, ProviderError):
        code = None
    return {
        "emails": [
            {"id": e.id, "from": e.from_name or e.from_email, "subject": e.subject, "lane": e.lane, "summary": e.summary}
            for e in emails
        ],
        "metrics": await business_metrics(user),
        "incidents": [
            {"id": str(i.id), "started_at": i.started_at.isoformat(), "resolved_at": i.resolved_at.isoformat() if i.resolved_at else None, "cause": i.cause, "summary": i.summary}
            for i in incidents
        ],
        "monitors": [{"name": m.name, "status": m.last_status} for m in monitors],
        "github": code,
    }


def fallback_brief(data: dict[str, Any]) -> BriefResult:
    items: list[BriefItem] = []
    for e in data["emails"]:
        if e["lane"] == "urgent":
            items.append(BriefItem(title=f"Reply to {e['from']}", detail=e["summary"] or e["subject"] or "", kind="email", priority="high", ref_id=e["id"]))
    for i in data["incidents"]:
        state = "recovered" if i["resolved_at"] else "is still down"
        items.append(BriefItem(title="Website incident", detail=f"A monitor failed at {i['started_at'][11:16]} UTC and {state}.", kind="system", priority="high" if not i["resolved_at"] else "medium", ref_id=i["id"]))
    m = data["metrics"]
    if m.get("mrr") is not None:
        change = m.get("mrr_change_pct")
        trend = f", {'up' if (change or 0) >= 0 else 'down'} {abs(change)}% this week" if change is not None else ""
        items.append(BriefItem(title="Revenue", detail=f"MRR is ${m['mrr']:,.0f}{trend}.", kind="metric", priority="low"))
    items = items[:6]
    high = sum(1 for i in items if i.priority == "high")
    return BriefResult(headline=_headline(high), items=items)


async def generate(db: AsyncSession, user: User) -> Brief:
    from . import inbox

    try:  # pull the latest mail first so the brief sees it
        await inbox.sync(db, user)
    except (NotConnected, ProviderError):
        pass
    data = await gather(db, user)
    result = fallback_brief(data)
    if llm.available():
        import json

        try:
            result = await llm.parse(
                system_prompt(user, BRIEF_RULES),
                f"Here is today's data as JSON:\n{json.dumps(data, default=str)}",
                BriefResult,
                effort="low",
            )
        except llm.ERRORS as exc:
            print(f"[brief] AI brief failed, using rules: {exc.__class__.__name__}")
    brief = Brief(user_id=user.id, headline=result.headline, items=[i.model_dump() for i in result.items])
    db.add(brief)
    await db.commit()
    return brief


def _headline(high: int) -> str:
    return f"{high} thing{'s' if high != 1 else ''} need{'s' if high == 1 else ''} you today." if high else "Nothing urgent today."


async def still_open(db: AsyncSession, user: User, b: Brief) -> tuple[str, list[dict[str, Any]]]:
    """The brief without mail that was answered, done or snoozed since it was written."""
    ids = [i["ref_id"] for i in b.items if i["kind"] == "email" and i.get("ref_id")]
    stored = select(Email.id).where(Email.user_id == user.id, Email.id.in_(ids))
    gone = set((await db.execute(stored.where(not_(in_view("open"))))).scalars())
    items = [i for i in b.items if i["kind"] != "email" or i.get("ref_id") not in gone]
    high = sum(i["priority"] == "high" for i in items)
    return (b.headline if high == sum(i["priority"] == "high" for i in b.items) else _headline(high)), items


async def latest(db: AsyncSession, user: User) -> Brief | None:
    return (
        await db.execute(select(Brief).where(Brief.user_id == user.id).order_by(Brief.created_at.desc()).limit(1))
    ).scalars().first()
