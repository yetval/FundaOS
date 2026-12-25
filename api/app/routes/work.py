"""What the engineer's and the go-to-market views show: open issues, and leads."""

from __future__ import annotations

import asyncio
import re

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..db import get_db
from ..integrations import github
from ..integrations.client import NotConnected, ProviderError, connection_status
from ..models import Email, Incident, Monitor, User
from ..services import inbox, leads
from ..services.claims import REPO

router = APIRouter(tags=["work"])

_BUG = re.compile(r"\bbugs?\b|broken|crash|error|fail(?:s|ed|ing)?\b|timing out|times out|time ?out|doesn't work|not working|can't (?:log|sign|export|open|load)|\b500\b", re.I)


@router.get("/issues")
async def issues(ask_github: bool = True, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """What is wrong right now, wherever it was noticed: sites that are down, customers' reports, GitHub.

    When mail comes in the app asks again without GitHub, and keeps the issues it has."""
    down = (
        await db.execute(
            select(Incident, Monitor.name)
            .join(Monitor, Monitor.id == Incident.monitor_id)
            .where(Incident.user_id == user.id, Incident.resolved_at.is_(None))
            .order_by(Incident.started_at.desc())
        )
    ).all()
    mail = (
        await db.execute(
            select(Email)
            .where(Email.user_id == user.id, inbox.in_view("open"), Email.lane.in_(["urgent", "reply"]))
            .order_by(Email.received_at.desc())
            .limit(100)
        )
    ).scalars()
    error, you, rows, connected = None, None, [], False
    try:
        if ask_github:
            rows, connected = await github.open_issues(user.id, list(user.github_repos or [])), True
            you = await github.my_login(user.id)
    except NotConnected:
        rows, connected = [], False
    except ProviderError as exc:
        rows, connected, error = [], True, str(exc)[:300]
    return {
        "down": [{"id": i.id, "name": name, "since": i.started_at.isoformat(), "cause": i.cause} for i, name in down],
        "reports": [
            {"email_id": e.id, "from": e.from_name or e.from_email, "subject": e.subject, "at": e.received_at.isoformat() if e.received_at else None}
            for e in mail
            if _BUG.search(f"{e.subject or ''}\n{e.body or ''}")
        ][:8],
        "github": {"connected": connected, "error": error, "issues": rows, "you": you},
    }


@router.get("/issues/now")
async def issue_now(repo: str = Query(pattern=rf"^{REPO.pattern}$"), number: int = Query(gt=0, lt=10**9), user: User = Depends(current_user)):
    """Who is on one issue at this moment. Asked again right before a fix starts."""
    now, you = await asyncio.gather(github.issue_now(user.id, repo, number), github.my_login(user.id))
    return {**now, "you": you}


@router.get("/leads")
async def get_leads(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    mail = (await connection_status(user.id))["gmail"]["connected"]
    return {"mail": mail, "leads": await leads.find(db, user)}
