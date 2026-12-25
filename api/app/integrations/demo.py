"""Seeded data for a fictional startup, used when DEMO_MODE=true.

Lets the whole app run end to end (and lets the pitch demo run safely on stage)
without connecting real Gmail, Stripe or GitHub accounts.

The founder can also set up a company of their own here. Linking is pretend then, and an account that isn't linked
raises NotConnected like a real one, so every screen looks the way it will in their own company.
"""

from __future__ import annotations

import json
import random
import re
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..db import SessionLocal
from ..models import Brief, Check, Credential, Email, Incident, Monitor, User
from .client import PROVIDERS, NotConnected
from .gmail import RawEmail

COMPANY = "Lumen Labs"
CASH, EXPENSES = 1_450_000.0, 112_000.0


# ---- Which company is open, and what is linked ----


@dataclass
class Open:
    """The sample company as it comes, with its five accounts linked. Or, with `own`, one the founder set up."""

    linked: list[str] = field(default_factory=lambda: list(PROVIDERS))
    own: bool = False
    name: str | None = None
    cash: float | None = None
    expenses: float | None = None


ROW = "demo:company"  # kept next to the keys, which "Start the sample over" replaces and deleting the account deletes
_open = Open()
_loaded = False


def can_link() -> bool:
    """What is linked is kept for the whole server, so only where one founder uses it."""
    return get_settings().demo_mode and get_settings().auth_mode == "dev"


async def load() -> None:
    """Pick up what was linked before the server stopped."""
    global _open, _loaded
    if _loaded or not can_link():
        return
    async with SessionLocal() as db:
        row = await db.get(Credential, (get_settings().dev_user_id, ROW))
    if row and not _loaded:
        _open = Open(**json.loads(row.value))
    _loaded = True


async def _keep(db: AsyncSession, user: User, now: Open) -> None:
    """Saves everything else that is waiting too, so an account never exists without its demo data."""
    global _open, _loaded
    await db.merge(Credential(user_id=user.id, name=ROW, value=json.dumps(asdict(now))))
    await db.commit()
    _open, _loaded = now, True


async def link(db: AsyncSession, user: User, app_id: str, on: bool = True) -> None:
    """Link an app for show. Nobody is asked and nothing leaves the app."""
    others = [a for a in _open.linked if a != app_id]
    if on and app_id == "gmail" and _open.own and not user.investor_emails:
        user.investor_emails = ["dana@northside.vc"]  # the sample mail has one investor in it
    if on and user.selected_apps is not None and app_id not in user.selected_apps:
        user.selected_apps = [*user.selected_apps, app_id]  # so Settings still lists it after it is unlinked
    await _keep(db, user, Open(**{**asdict(_open), "linked": [*others, app_id] if on else others}))
    await refresh(db, user)


async def refresh(db: AsyncSession, user: User) -> None:
    """The sample accounts of a company of the founder's own carry its name and the numbers they typed."""
    now = Open(_open.linked, _open.own, user.company_name, user.cash_on_hand, user.monthly_expenses)
    if _open.own and now != _open:
        await _keep(db, user, now)


def is_linked(app_id: str) -> bool:
    return app_id in _open.linked


def _need(provider: str) -> None:
    if not is_linked(provider):
        raise NotConnected(provider)


def _named(text: str) -> str:
    return text.replace(COMPANY, _open.name).replace("Lumen", _open.name) if _open.own and _open.name else text


def _repo() -> str:
    short = re.sub(r"[^a-z0-9]", "", (_open.name or "").lower()) if _open.own else ""
    return f"{short or 'lumenlabs'}/app"


def _size() -> float:
    """How big this company is next to the sample one, so a small one doesn't earn more than it spends."""
    return min(1.0, _open.expenses / EXPENSES) if _open.own and _open.expenses else 1.0


def brought(app_id: str) -> str:
    """What linking an app added, in a few words."""
    if app_id == "gmail":
        return f"{len(demo_emails())} sample emails"
    if app_id == "calendar":
        return f"{len(demo_calendar_today())} sample meetings today"
    if app_id == "stripe":
        return f"${demo_stripe_metrics()['mrr']:,.0f} a month in sample revenue"
    if app_id == "mercury":
        return f"${demo_mercury()['cash']:,.0f} in a sample bank account"
    if app_id == "github":
        merged = sum(len(r["merged_pull_requests"]) for r in demo_github_activity()["repos"])
        return f"{len(demo_github_issues())} sample issues, {merged} merged pull requests"
    return "The demo has no sample data for this one"


# ---- The sample data ----


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _ago(**kw: float) -> datetime:
    return _now() - timedelta(**kw)


def _mail_id(email_id: str, user_id: str) -> str:
    """On a server with several accounts each has sample mail of its own, and no two emails share an id."""
    return email_id if can_link() or not user_id else f"{email_id}:{user_id}"


def demo_emails(user_id: str = "") -> list[RawEmail]:
    _need("gmail")
    rows = [
        (
            "demo-1",
            "Priya Raman",
            "priya@brightpath.io",
            "CSV export still timing out?",
            "Hi! Our ops team tried exporting the Q4 workspace to CSV again this morning and it spun for a few "
            "minutes and then failed. We have a board meeting Friday and need that export. Is this a known issue? "
            "Thanks, Priya (Brightpath)",
            _ago(hours=2),
        ),
        (
            "demo-2",
            "Dana Whitfield",
            "dana@northside.vc",
            "Quick metrics check before Thursday partner meeting",
            "Hey, I'm bringing Lumen to our partner meeting Thursday. Could you send current MRR, recent growth "
            "and runway? A short paragraph is perfect. Best, Dana",
            _ago(hours=5),
        ),
        (
            "demo-3",
            "Marcus Lee",
            "marcus.lee@gmail.com",
            "Following up on the backend engineer role",
            "Hi, thanks again for the chat last week. Just wanted to follow up on next steps for the backend role. "
            "Happy to do a take-home if useful. Marcus",
            _ago(hours=20),
        ),
        (
            "demo-4",
            "Jordan Kim",
            "jordan@acmeretail.com",
            "Enterprise plan + SSO pricing?",
            "We're 3 weeks into the trial and the team loves it. Before we roll out to 120 seats, do you support SAML "
            "SSO and what would Enterprise pricing look like? Jordan, Acme Retail",
            _ago(hours=26),
        ),
        (
            "demo-5",
            "AWS Billing",
            "no-reply@aws.amazon.com",
            "Your AWS budget alert: 80% of monthly budget reached",
            "You have reached 80% of your monthly budget of $2,000.00 for account Lumen-Prod.",
            _ago(hours=30),
        ),
        (
            "demo-6",
            "SaaS Weekly",
            "newsletter@saasweekly.com",
            "This week: pricing pages that convert",
            "Five pricing page teardowns, plus the PLG metrics that matter in 2027.",
            _ago(hours=40),
        ),
    ]
    return [
        RawEmail(
            id=_mail_id(i, user_id),
            thread_id=f"t-{i}",
            message_id_header=f"<{i}@demo.fundaos>",
            from_name=name,
            from_email=addr,
            to="founder@lumenlabs.example",
            subject=_named(subject),
            snippet=_named(body)[:140],
            body=_named(body),
            received_at=when,
            labels=["INBOX"],
        )
        for i, name, addr, subject, body, when in rows
    ]


def demo_stripe_metrics() -> dict[str, Any]:
    _need("stripe")
    size = _size()
    return {
        "mrr": round(18420.0 * size, 2),
        "mrr_week_ago": round(17695.0 * size, 2),
        "mrr_change_pct": 4.1,
        "active_subscriptions": 94,
        "new_customers_30d": 17,
        "churned_30d": 2,
        "churned_mrr_30d": round(398.0 * size, 2),
        "currency": "usd",
    }


def demo_new_customers(since: datetime) -> int:
    """At the pace of 17 in 30 days, rounded up."""
    _need("stripe")
    return min(17, max(1, round((_now() - since).days * 17 / 30)))


def demo_mercury() -> dict[str, Any]:
    # Same cash as the manual profile, so runway matches across demo screens.
    _need("mercury")
    cash = _open.cash if _open.own and _open.cash is not None else CASH
    spent, came_in = _spent(), round(18_420.0 * _size(), 2)
    checking = round(cash * 312_400 / CASH, 2)
    return {
        "cash": cash,
        "accounts": [
            {"name": "Mercury Checking ••4821", "kind": "checking", "balance": checking},
            {"name": "Mercury Savings ••9013", "kind": "savings", "balance": round(cash - checking, 2)},
        ],
        "window_days": 90,
        "monthly_in": came_in,
        "monthly_out": spent,
        "net_burn": round(spent - came_in, 2),
        **demo_spending(),
        "as_of": _now().isoformat(),
    }


def _spent() -> float:
    return _open.expenses if _open.own and _open.expenses else EXPENSES


def demo_spending() -> dict[str, Any]:
    """Steady spending, so runway is the same number on every screen and in the pitch."""
    from ..services.spending import _key, _shift, project

    today = _now().date()
    outs = (111_200.0, 113_400.0, 110_900.0, 112_600.0, 111_500.0, 112_300.0)
    ins = (14_900.0, 15_600.0, 16_300.0, 17_000.0, 17_700.0, 18_300.0)
    history = [{"month": _key(_shift(today, n - 6)), "in": round(i * _size(), 2), "out": round(o * _spent() / EXPENSES, 2)} for n, (i, o) in enumerate(zip(ins, outs, strict=True))]
    return {"history": history, "projection": project(history, _spent(), today)}


def demo_calendar_today(day_start: datetime | None = None) -> list[dict[str, Any]]:
    """Three meetings at 10 AM, 2 PM and 4 PM in the founder's local day (day_start is local midnight)."""
    _need("calendar")
    day = day_start or _now().replace(hour=0, minute=0, second=0, microsecond=0)
    at = lambda hour: day + timedelta(hours=hour)  # noqa: E731
    return [
        {
            "id": "demo-ev-1",
            "title": "Northside partner prep with Dana",
            "start": at(14).isoformat(),
            "end": (at(14) + timedelta(minutes=30)).isoformat(),
            "location": "Zoom",
            "attendees": [{"email": "dana@northside.vc", "name": "Dana Whitfield"}],
            "link": None,
        },
        {
            "id": "demo-ev-2",
            "title": "Brightpath check-in",
            "start": at(16).isoformat(),
            "end": (at(16) + timedelta(minutes=45)).isoformat(),
            "location": "Google Meet",
            "attendees": [{"email": "priya@brightpath.io", "name": "Priya Raman"}],
            "link": None,
        },
        {
            "id": "demo-ev-3",
            "title": "Eng standup",
            "start": at(10).isoformat(),
            "end": (at(10) + timedelta(minutes=15)).isoformat(),
            "location": None,
            "attendees": [],
            "link": None,
        },
    ]


_CUSTOMERS = {
    "priya@brightpath.io": {
        "name": "Brightpath",
        "email": "priya@brightpath.io",
        "customer_since": "2026-03-14",
        "plans": ["Growth (annual)"],
        "mrr": 799.0,
        "subscription_status": ["active"],
        "delinquent": False,
    },
    "jordan@acmeretail.com": {
        "name": "Acme Retail",
        "email": "jordan@acmeretail.com",
        "customer_since": "2026-11-30",
        "plans": ["Team (trial)"],
        "mrr": 0.0,
        "subscription_status": ["trialing"],
        "delinquent": False,
    },
}


def demo_customer(email: str) -> dict[str, Any] | None:
    _need("stripe")
    found = _CUSTOMERS.get(email.lower())
    return {**found, "mrr": round(found["mrr"] * _size(), 2)} if found else None


def demo_github_activity() -> dict[str, Any]:
    _need("github")
    tuesday = _now() - timedelta(days=(_now().weekday() - 1) % 7 or 7)
    return {
        "since": _ago(days=7).isoformat(),
        "repos": [
            {
                "repo": _repo(),
                "commits": [
                    {"sha": "9f2c1ab", "message": "Raise CSV export timeout from 2s to 5s (#142)", "author": "Sam", "date": _ago(days=2).isoformat(), "url": "https://github.com/lumenlabs/app/commit/9f2c1ab"},
                    {"sha": "c41d7e0", "message": "Fix signup email validation regex (#139)", "author": "Founder", "date": (tuesday + timedelta(hours=20)).isoformat(), "url": "https://github.com/lumenlabs/app/commit/c41d7e0"},
                    {"sha": "a7b33f9", "message": "Refactor signup form validation", "author": "Sam", "date": (tuesday + timedelta(hours=9)).isoformat(), "url": "https://github.com/lumenlabs/app/commit/a7b33f9"},
                    {"sha": "5e8d002", "message": "Add usage-based billing meter", "author": "Sam", "date": _ago(days=5).isoformat(), "url": "https://github.com/lumenlabs/app/commit/5e8d002"},
                ],
                "merged_pull_requests": [
                    {"number": 142, "title": "Raise CSV export timeout from 2s to 5s", "merged_at": _ago(days=2).isoformat(), "url": "https://github.com/lumenlabs/app/pull/142"},
                    {"number": 139, "title": "Fix signup email validation regex", "merged_at": (tuesday + timedelta(hours=20)).isoformat(), "url": "https://github.com/lumenlabs/app/pull/139"},
                    {"number": 137, "title": "Usage-based billing meter", "merged_at": _ago(days=5).isoformat(), "url": "https://github.com/lumenlabs/app/pull/137"},
                ],
            }
        ],
    }


def demo_github_search(query: str) -> list[dict[str, Any]]:
    q = query.lower()
    prs = demo_github_activity()["repos"][0]["merged_pull_requests"]
    hits = [p for p in prs if any(w in p["title"].lower() for w in q.split())] or prs
    return [{**p, "state": "closed", "merged": True, "by": "sam", "updated_at": p["merged_at"]} for p in hits]


def demo_probe(url: str) -> tuple[bool, int, int, None] | None:
    """The seeded sites don't exist, so report them healthy. None for a real address the founder added."""
    host = urlsplit(url).hostname or ""
    if not host.endswith(".example"):
        return None
    return True, 200, random.randint(85, 130) if host.startswith("api.") else random.randint(160, 210), None


async def seed_user(db: AsyncSession, user: User, setup: bool = False) -> None:
    """The sample company. With `setup`, an empty one instead, for the founder to name, fill in and link."""
    if setup and can_link():
        return await _keep(db, user, Open(linked=[], own=True))
    user.company_name = COMPANY
    user.cash_on_hand = 1_450_000
    user.monthly_expenses = 112_000
    user.investor_emails = ["dana@northside.vc", "investors@example.com"]
    user.onboarded = True
    user.media = {"watch": COMPANY}
    user.business_type = user.business_type or "saas"
    site = Monitor(user_id=user.id, name="Website", url="https://lumenlabs.example", last_status="up", last_latency_ms=182, last_checked_at=_now())
    api = Monitor(user_id=user.id, name="API", url="https://api.lumenlabs.example/health", last_status="up", last_latency_ms=95, last_checked_at=_now())
    db.add_all([site, api])
    await db.flush()
    if setup:  # shared by several accounts, so nothing can be linked for show. The questions come over the sample data
        user.company_name = user.business_type = user.media = None
        user.onboarded = False
    start = _now().replace(hour=3, minute=2, second=0, microsecond=0)
    if start > _now():
        start -= timedelta(days=1)
    # The sample sites were watched all day, so their uptime is worked out like a real one's.
    db.add_all(
        Check(monitor_id=m.id, checked_at=at, ok=True, status_code=200, latency_ms=m.last_latency_ms)
        for m in (site, api)
        for at in (_ago(minutes=n) for n in range(0, 24 * 60, 5))
        if m is site or not start <= at < start + timedelta(minutes=7)
    )
    db.add(
        Incident(
            user_id=user.id,
            monitor_id=api.id,
            started_at=start,
            resolved_at=start + timedelta(minutes=7),
            cause="HTTP 503 Service Unavailable",
            log=[
                {"at": (start - timedelta(minutes=1)).isoformat(), "ok": True, "status": 200, "latency_ms": 101, "error": None},
                {"at": start.isoformat(), "ok": False, "status": 503, "latency_ms": 30012, "error": "upstream connect error: connection pool exhausted"},
                {"at": (start + timedelta(minutes=2)).isoformat(), "ok": False, "status": 503, "latency_ms": 30008, "error": "upstream connect error: connection pool exhausted"},
                {"at": (start + timedelta(minutes=4)).isoformat(), "ok": False, "status": 502, "latency_ms": 1203, "error": "bad gateway while container restarted"},
                {"at": (start + timedelta(minutes=7)).isoformat(), "ok": True, "status": 200, "latency_ms": 140, "error": None},
            ],
            summary=(
                "The API returned 503 errors for about 7 minutes because its database "
                "connection pool ran out, which happens when the nightly CSV export job holds connections open. "
                "The container restarted on its own and the API recovered. PR #142 only "
                "raised the export timeout, so large exports are still slow and this can happen again."
            ),
        )
    )
    # Yesterday's brief, so today's can say what changed. One day of burn above today's cash.
    db.add(
        Brief(
            user_id=user.id,
            created_at=_ago(hours=24),
            headline="Nothing urgent in your email, revenue and sites today.",
            items=[],
            facts={"mrr": 18_278.0, "cash": 1_453_120.0, "cash_source": "mercury", "currency": "usd", "missing": []},
            written_by="rules",
        )
    )
    # And one from a month ago, which the investor update measures growth against.
    db.add(Brief(user_id=user.id, created_at=_ago(days=30), headline="Nothing urgent in your email, revenue and sites today.", items=[], facts={"mrr": 17_300.0, "currency": "usd", "missing": []}, written_by="rules"))
    await _keep(db, user, Open())


# ---- Sample replies, for a demo without an AI key ----

SAMPLE_DRAFT = "Sample draft, not written by AI"
SAMPLE_FIX = "Sample draft. Check that it's true before you send"  # nobody looked at what the fix changed


async def sample_draft(user: User, e: Email, fix: bool = False) -> tuple[str, list[str]] | None:
    """A reply to one of the sample emails, from what the linked accounts say right now. None when there is nothing to say it with."""
    if not get_settings().demo_mode:
        return None
    which = e.id.split(":")[0]
    if which == "demo-1" and e.from_email == "priya@brightpath.io":
        return _about_the_export(user, fix)
    if fix:
        return None
    if which == "demo-2" and e.from_email == "dana@northside.vc":
        return await _about_the_numbers(user)
    if which == "demo-3" and e.from_email == "marcus.lee@gmail.com":
        return "Thanks for following up, and for offering a take-home. I'd like that. Could you do a small one this week, or is next week better?", [SAMPLE_DRAFT]
    if which == "demo-4" and e.from_email == "jordan@acmeretail.com" and is_linked("github"):
        ask = next((i for i in demo_github_issues() if "SSO" in i["title"]), None)
        if ask:
            return (
                "I'm glad the team likes it. We don't support SAML SSO yet. It's an open request on our side, and 120 seats is a good reason to talk about it.\n\n"
                "I'd rather give you a real quote than a guess. Which identity provider do you use, and when would you like everyone on?"
            ), [f"GitHub issue #{ask['number']}", SAMPLE_DRAFT]
    return None


def _about_the_export(user: User, fix: bool) -> tuple[str, list[str]]:
    """What the last pull request did is the part a template can't know."""
    before, source = "", []
    if is_linked("github"):
        pr = next(p for p in demo_github_activity()["repos"][0]["merged_pull_requests"] if "CSV export" in p["title"])
        limits = re.search(r"from (\d+)s to (\d+)s", pr["title"])
        if limits:
            day = datetime.fromisoformat(pr["merged_at"]) + timedelta(minutes=user.tz_offset or 0)
            before = f"The change we made on {day:%A} only raised the time limit from {limits[1]} to {limits[2]} seconds, so a large export can still time out."
            source = [f"GitHub PR #{pr['number']}"]
    if fix:
        text = " ".join(filter(None, ["You were right, it was still broken.", before, "We found the cause and have a fix ready. I'll write again as soon as it's live."]))
        return f"{text}\n\nI know you need the file for your board meeting on Friday.", ["Your fix", *source, SAMPLE_FIX]
    text = " ".join(filter(None, ["Yes, we know about it, and I'm sorry you hit it again." if before else "I'm sorry, that's bad timing. I'm looking into it now.", before]))
    return f"{text}\n\nI know you need the file for your board meeting on Friday. Should I export it for you by hand in the meantime?", [*source, SAMPLE_DRAFT]


async def _about_the_numbers(user: User) -> tuple[str, list[str]] | None:
    """MRR, growth and runway, as she asked. Only for someone on the investor list, and only what is known."""
    from ..services.metrics import business_metrics, runway_is_solid

    if "dana@northside.vc" not in {a.lower() for a in user.investor_emails or []}:
        return None
    m = await business_metrics(user)
    lines, sources = [], []
    if m.get("mrr") is not None:
        change = m["mrr_change_pct"]
        lines.append(f"MRR is ${m['mrr']:,.0f}, {'up' if change >= 0 else 'down'} {abs(change)}% this week, from {m['active_subscriptions']} paying customers.")
        lines.append(f"{m['new_customers_30d']} joined in the last 30 days and {m['churned_30d']} left.")
        sources.append("Stripe")
    if m.get("runway_months") is not None and runway_is_solid(m):
        lines.append(f"Runway is {m['runway_months']} months, at a net burn of ${m['net_burn']:,.0f} a month.")
        sources += ["Mercury"] if m["cash_source"] == "mercury" else []
    if not lines:
        return None
    day = datetime.now(timezone.utc) + timedelta(minutes=user.tz_offset or 0)
    text = f"Thanks for bringing {user.company_name or 'us'} to the partner meeting. These are our numbers as of {day:%B} {day.day}.\n\n{' '.join(lines)}"
    return f"{text}\n\nIf the partners want more detail before Thursday, just ask.", [*sources, SAMPLE_DRAFT]


def demo_github_issues() -> list[dict[str, Any]]:
    _need("github")
    rows = [
        (151, "CSV export times out for workspaces over 50k rows", ["bug", "customer"], "sam", 4, dict(hours=20)),
        (149, "API returns 503 when the connection pool is full", ["bug", "infra"], None, 2, dict(days=1)),
        (146, "Support SAML SSO", ["enterprise"], None, 6, dict(days=4)),
        (143, "Usage meter double-counts retried events", ["bug", "billing"], "sam", 1, dict(days=6)),
        (138, "Signup form loses input on slow networks", ["bug"], None, 0, dict(days=9)),
    ]
    return [
        {
            "repo": _repo(), "number": n, "title": title, "labels": labels, "assignee": who, "assignees": [who] if who else [], "comments": comments,
            "created_at": _ago(**age).isoformat(), "url": f"https://github.com/lumenlabs/app/issues/{n}",
        }
        for n, title, labels, who, comments, age in rows
    ]


def demo_ai_usage() -> list[dict[str, Any]]:
    """Made up, like the rest of the sample company."""
    return [
        {"tier": "orchestrator", "provider": "anthropic", "model": "claude-opus-5-6", "input": 3_120_000, "output": 214_000, "calls": 310},
        {"tier": "agent", "provider": "openai", "model": "gpt-6.2-sol", "input": 5_480_000, "output": 402_000, "calls": 890},
        {"tier": "subagent", "provider": "anthropic", "model": "claude-haiku-5-5", "input": 2_960_000, "output": 128_000, "calls": 2140},
    ]


def demo_investor_mail(user_id: str = "") -> list[RawEmail]:
    """Six weeks of a seed round. Only the raise reads these, so the sample inbox stays the size the demo needs."""
    _need("gmail")
    rows = [
        ("dana@northside.vc", "Dana Whitfield", "Quick metrics check before Thursday partner meeting", "Hey, I'm bringing Lumen to our partner meeting Thursday. Could you send current MRR, recent growth and runway? A short paragraph is perfect. Best, Dana", dict(hours=5)),
        ("dana@northside.vc", "Dana Whitfield", "Re: Lumen seed", "Great call today. We like to lead the round at this stage. Can you open the data room for us? Dana", dict(days=9)),
        ("omar@fieldstone.capital", "Omar Haddad", "Re: Lumen Labs seed round", "Thanks for the deck. A $4M seed round makes sense for where you are. Can we do a second call next week with my partner? Omar, Fieldstone Capital", dict(days=6)),
        ("grace.lin@gmail.com", "Grace Lin", "Count me in", "Loved the demo. As an angel investor I keep it simple: count me in for $50k when you close, happy to sign on the same terms as whoever leads the round. Grace", dict(days=11)),
        ("tess@harborventures.com", "Tess Moreau", "Intro from Grace", "Grace told me about Lumen. We invest at seed in developer and data tools. Would you have 30 minutes for a call this month? Tess", dict(days=17)),
        ("ben@copperline.vc", "Ben Ashworth", "Re: Lumen Labs", "Thanks for taking the time. We have decided to pass for now, it's a bit too early for us. Please keep us posted. Ben", dict(days=24)),
    ]
    return [
        RawEmail(
            id=_mail_id("demo-2" if i == 0 else f"demo-inv-{i}", user_id), thread_id=None, message_id_header=None, from_name=name, from_email=addr, to="founder@lumenlabs.example",
            subject=_named(subject), snippet=_named(body)[:140], body=_named(body), received_at=_ago(**age), labels=[],
        )
        for i, (addr, name, subject, body, age) in enumerate(rows)
    ]


def demo_social() -> dict[str, Any]:
    if _open.own:  # Buffer isn't one of the apps setup links
        return {"organizations": 0, "channels": [], "planned": [], "sent": []}
    names = [("instagram", "lumenlabs"), ("tiktok", "lumenlabs"), ("linkedin", "Lumen Labs"), ("x", "@lumenlabs"), ("youtube", "Lumen Labs")]
    channels = [{"id": f"demo-{network}", "network": network, "name": name, "ok": True} for network, name in names]
    of = {c["network"]: c["name"] for c in channels}

    def post(i: int, network: str, text: str, at: datetime, status: str, **numbers: float) -> dict[str, Any]:
        metrics = [{"name": k.replace("_", " ").capitalize(), "value": v, "unit": "count"} for k, v in numbers.items()]
        return {"id": f"demo-post-{i}", "network": network, "channel": of[network], "text": text, "status": status, "at": at.isoformat(), "link": None, "error": None, "metrics": metrics}

    return {
        "organizations": 1,
        "channels": channels,
        "planned": [
            post(1, "linkedin", "Large workspaces can take a while to export. Here is how we're rebuilding CSV export so size stops mattering.", _now() + timedelta(hours=21), "scheduled"),
            post(2, "instagram", "Whiteboard to working export in one week.", _now() + timedelta(days=2, hours=3), "scheduled"),
        ],
        "sent": [
            post(3, "linkedin", "We asked 12 customers what slows them down on Mondays. Nine said the same thing: finding last week's numbers.", _ago(days=1, hours=4), "sent", impressions=8420, reactions=163, comments=27),
            post(4, "x", "Shipped: saved views. Pin the numbers you check every morning.", _ago(days=2), "sent", impressions=3910, likes=74, reposts=11),
            post(5, "tiktok", "A day of support tickets, sorted before coffee.", _ago(days=4, hours=6), "sent", views=12800, likes=941, comments=38),
            post(6, "instagram", "The team behind the dashboard.", _ago(days=6), "sent", reach=2150, likes=188, comments=14),
        ],
    }


def demo_mentions() -> list[dict[str, Any]]:
    from ..logos import logo

    return [
        {
            "source": "Hacker News", "logo": logo("hackernews"), "title": "Ask HN: What do you use for customer reporting?",
            "text": "We moved to Lumen Labs in the summer. Saved views are good, exporting a big workspace is still slow.", "at": _ago(hours=9).isoformat(), "url": "https://news.ycombinator.com/",
        },
        {
            "source": "Hacker News", "logo": logo("hackernews"), "title": "Show HN: A weekly numbers email for tiny teams",
            "text": "This is close to what Lumen Labs does with saved views, minus the dashboard.", "at": _ago(days=3).isoformat(), "url": "https://news.ycombinator.com/",
        },
    ]
