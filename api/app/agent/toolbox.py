"""FundaOS's own MCP server: read-only tools over the founder's connected accounts.

A fresh server is built per request, bound to one founder, and the agent talks to it
in-process through the MCP client. External MCP servers (configured with MCP_SERVERS)
plug in next to it, so any MCP connector becomes available to the agent.

Nothing here sends anything outside the app. Outbound actions (sending an email)
always come back to the desktop app for one approval click.
"""

from __future__ import annotations

import functools
import json
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

from mcp.server.mcpserver import MCPServer
from sqlalchemy import or_, select

from ..db import SessionLocal
from ..integrations import calendar, github, mercury, stripe
from ..integrations.client import NotConnected, ProviderError
from ..models import Email, Incident, Monitor, User


@dataclass
class FounderContext:
    user_id: str
    company_name: str | None = None
    cash_on_hand: float | None = None
    monthly_expenses: float | None = None
    github_repos: list[str] = field(default_factory=list)


TOOL_LABELS = {
    "search_email": "Gmail",
    "read_email": "Gmail",
    "stripe_metrics": "Stripe",
    "stripe_customer": "Stripe",
    "github_activity": "GitHub",
    "github_search_pull_requests": "GitHub",
    "website_status": "Systems",
    "incident_details": "Systems",
    "business_profile": "Profile",
    "bank_balance": "Mercury",
    "github_open_issues": "GitHub",
    "fundraising_status": "Investor emails",
    "calendar_today": "Calendar",
}


def _safe(fn):
    @functools.wraps(fn)
    async def wrapper(*args: Any, **kwargs: Any) -> str:
        try:
            result = await fn(*args, **kwargs)
        except NotConnected as exc:
            return json.dumps({"error": f"{exc.provider} is not connected. Ask the founder to connect it in Settings."})
        except ProviderError as exc:
            return json.dumps({"error": str(exc)[:500]})
        return json.dumps(result, default=str)

    return wrapper


def _email_row(e: Email, full: bool = False) -> dict[str, Any]:
    row = {
        "id": e.id,
        "from": f"{e.from_name or ''} <{e.from_email}>".strip(),
        "subject": e.subject,
        "received_at": e.received_at.isoformat() if e.received_at else None,
        "lane": e.lane,
        "status": e.status,
        "snoozed_until": e.snoozed_until.isoformat() if e.snoozed_until else None,
    }
    row["body" if full else "snippet"] = (e.body or "")[:6000] if full else e.snippet
    return row


def runway(ctx: FounderContext, mrr: float | None) -> dict[str, Any]:
    if ctx.cash_on_hand is None or ctx.monthly_expenses is None:
        return {"runway_months": None, "note": "Add your cash and monthly expenses in Settings."}
    net_burn = ctx.monthly_expenses - (mrr or 0)
    if net_burn <= 0:
        return {"runway_months": None, "net_burn": round(net_burn, 2), "note": "Revenue covers expenses (default alive)."}
    return {"runway_months": round(ctx.cash_on_hand / net_burn, 1), "net_burn": round(net_burn, 2)}


def build_server(ctx: FounderContext) -> MCPServer:
    server = MCPServer(
        name="fundaos",
        instructions="Tools over one founder's inbox, revenue, code and website status.",
    )

    @server.tool(description="Search the founder's synced inbox (last 7+ days) by keyword in sender, subject or body.")
    @_safe
    async def search_email(query: str, limit: int = 10) -> Any:
        like = f"%{query}%"
        async with SessionLocal() as db:
            rows = (
                await db.execute(
                    select(Email)
                    .where(Email.user_id == ctx.user_id)
                    .where(or_(Email.subject.ilike(like), Email.body.ilike(like), Email.from_email.ilike(like), Email.from_name.ilike(like)))
                    .order_by(Email.received_at.desc())
                    .limit(max(1, min(limit, 25)))
                )
            ).scalars().all()
        return [_email_row(e) for e in rows]

    @server.tool(description="Read one email in full by its id.")
    @_safe
    async def read_email(email_id: str) -> Any:
        async with SessionLocal() as db:
            e = await db.get(Email, email_id)
        if not e or e.user_id != ctx.user_id:
            return {"error": "not found"}
        return _email_row(e, full=True)

    @server.tool(description="Stripe revenue metrics: MRR, MRR change over 7 days, new customers and churn over 30 days, plus runway.")
    @_safe
    async def stripe_metrics() -> Any:
        from ..services.metrics import business_metrics

        async with SessionLocal() as db:
            user = await db.get(User, ctx.user_id) or User(id=ctx.user_id, cash_on_hand=ctx.cash_on_hand, monthly_expenses=ctx.monthly_expenses)
        # The same numbers as on Home, so an answer never disagrees with the card beside it.
        m = await business_metrics(user)
        if not m["connected"]:
            raise NotConnected("stripe")
        if m.get("error"):
            raise ProviderError(m["error"])
        return m

    @server.tool(description="Real cash in the bank (Mercury) across accounts, average monthly money in and out over 90 days, spending in past months, projected spending for the next six, and runway from those.")
    @_safe
    async def bank_balance() -> Any:
        from ..services.spending import bank_runway

        bank = await mercury.summary(ctx.user_id)
        return {**bank, **bank_runway(bank)}

    @server.tool(description="The founder's meetings today from Google Calendar, with attendees. Times are ISO 8601.")
    @_safe
    async def calendar_today(tz_offset_minutes: int = 0) -> Any:
        return await calendar.today(ctx.user_id, max(-840, min(840, tz_offset_minutes)))

    @server.tool(description="Look up a customer in Stripe by email: plan, MRR, customer since, payment status.")
    @_safe
    async def stripe_customer(email: str) -> Any:
        return await stripe.customer_by_email(ctx.user_id, email) or {"found": False}

    @server.tool(description="Recent GitHub commits and merged pull requests across the founder's main repos.")
    @_safe
    async def github_activity(days: int = 7) -> Any:
        return await github.recent_activity(ctx.user_id, ctx.github_repos, days=max(1, min(days, 30)))

    @server.tool(description="Search GitHub pull requests by keywords, e.g. a bug a customer reported.")
    @_safe
    async def github_search_pull_requests(query: str) -> Any:
        return await github.search_pull_requests(ctx.user_id, ctx.github_repos, query)

    @server.tool(description="Open GitHub issues across the founder's main repos, newest first.")
    @_safe
    async def github_open_issues() -> Any:
        return await github.open_issues(ctx.user_id, ctx.github_repos, limit=20)

    @server.tool(description="The round being raised, its target, and investors found in email with their stage and how likely each is.")
    @_safe
    async def fundraising_status() -> Any:
        from ..services import raising

        async with SessionLocal() as db:
            user = await db.get(User, ctx.user_id)
            return raising.view(user) if user else {"error": "not found"}

    @server.tool(description="Uptime of each monitored website or API and incidents from the last 7 days.")
    @_safe
    async def website_status() -> Any:
        since = datetime.now(timezone.utc) - timedelta(days=7)
        async with SessionLocal() as db:
            monitors = (await db.execute(select(Monitor).where(Monitor.user_id == ctx.user_id))).scalars().all()
            incidents = (
                await db.execute(
                    select(Incident).where(Incident.user_id == ctx.user_id, or_(Incident.started_at >= since, Incident.resolved_at.is_(None))).order_by(Incident.started_at.desc())
                )
            ).scalars().all()
        names = {m.id: m.name for m in monitors}
        return {
            "monitors": [
                {"name": m.name, "url": m.url, "status": m.last_status, "latency_ms": m.last_latency_ms, "last_checked_at": m.last_checked_at} for m in monitors
            ],
            "incidents": [
                {
                    "id": i.id,
                    "monitor": names.get(i.monitor_id),
                    "started_at": i.started_at.isoformat(),
                    "resolved_at": i.resolved_at.isoformat() if i.resolved_at else None,
                    "cause": i.cause,
                    "summary": i.summary,
                }
                for i in incidents
            ],
        }

    @server.tool(description="Full check log of one incident by id.")
    @_safe
    async def incident_details(incident_id: int) -> Any:
        async with SessionLocal() as db:
            i = await db.get(Incident, incident_id)
        if not i or i.user_id != ctx.user_id:
            return {"error": "not found"}
        return {"id": i.id, "started_at": i.started_at, "resolved_at": i.resolved_at, "cause": i.cause, "log": i.log, "summary": i.summary}

    @server.tool(description="The founder's company name, cash on hand and monthly expenses.")
    @_safe
    async def business_profile() -> Any:
        return {
            "company_name": ctx.company_name,
            "cash_on_hand": ctx.cash_on_hand,
            "monthly_expenses": ctx.monthly_expenses,
        }

    return server
