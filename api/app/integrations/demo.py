"""Seeded data for a fictional startup, used when DEMO_MODE=true.

Lets the whole app run end to end (and lets the pitch demo run safely on stage)
without connecting real Gmail, Stripe or GitHub accounts.
"""

from __future__ import annotations

import random
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Brief, Incident, Monitor, User
from .gmail import RawEmail

COMPANY = "Lumen Labs"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _ago(**kw: float) -> datetime:
    return _now() - timedelta(**kw)


def demo_emails() -> list[RawEmail]:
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
            id=i,
            thread_id=f"t-{i}",
            message_id_header=f"<{i}@demo.fundaos>",
            from_name=name,
            from_email=addr,
            to="founder@lumenlabs.example",
            subject=subject,
            snippet=body[:140],
            body=body,
            received_at=when,
            labels=["INBOX"],
        )
        for i, name, addr, subject, body, when in rows
    ]


def demo_stripe_metrics() -> dict[str, Any]:
    return {
        "mrr": 18420.0,
        "mrr_week_ago": 17695.0,
        "mrr_change_pct": 4.1,
        "active_subscriptions": 94,
        "new_customers_30d": 17,
        "churned_30d": 2,
        "churned_mrr_30d": 398.0,
        "currency": "usd",
    }


def demo_new_customers(since: datetime) -> int:
    """At the pace of 17 in 30 days, rounded up."""
    return min(17, max(1, round((_now() - since).days * 17 / 30)))


def demo_mercury() -> dict[str, Any]:
    # Same cash as the manual profile, so runway matches across demo screens.
    return {
        "cash": 1_450_000.0,
        "accounts": [
            {"name": "Mercury Checking ••4821", "kind": "checking", "balance": 312_400.0},
            {"name": "Mercury Savings ••9013", "kind": "savings", "balance": 1_137_600.0},
        ],
        "window_days": 90,
        "monthly_in": 18_420.0,
        "monthly_out": 112_000.0,
        "net_burn": 93_580.0,
        "as_of": _now().isoformat(),
    }


def demo_calendar_today(day_start: datetime | None = None) -> list[dict[str, Any]]:
    """Three meetings at 10 AM, 2 PM and 4 PM in the founder's local day (day_start is local midnight)."""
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
    return _CUSTOMERS.get(email.lower())


def demo_github_activity() -> dict[str, Any]:
    tuesday = _now() - timedelta(days=(_now().weekday() - 1) % 7 or 7)
    return {
        "since": _ago(days=7).isoformat(),
        "repos": [
            {
                "repo": "lumenlabs/app",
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
    return [{**p, "state": "closed", "merged": True, "updated_at": p["merged_at"]} for p in hits]


def demo_probe(url: str) -> tuple[bool, int, int, None] | None:
    """The seeded sites don't exist, so report them healthy. None for a real address the founder added."""
    host = urlsplit(url).hostname or ""
    if not host.endswith(".example"):
        return None
    return True, 200, random.randint(85, 130) if host.startswith("api.") else random.randint(160, 210), None


async def seed_user(db: AsyncSession, user: User) -> None:
    user.company_name = COMPANY
    user.cash_on_hand = 1_450_000
    user.monthly_expenses = 112_000
    user.investor_emails = ["dana@northside.vc", "investors@example.com"]
    user.onboarded = True
    user.business_type = user.business_type or "saas"
    site = Monitor(user_id=user.id, name="Website", url="https://lumenlabs.example", last_status="up", last_latency_ms=182, last_checked_at=_now())
    api = Monitor(user_id=user.id, name="API", url="https://api.lumenlabs.example/health", last_status="up", last_latency_ms=95, last_checked_at=_now())
    db.add_all([site, api])
    await db.flush()
    start = _now().replace(hour=3, minute=2, second=0, microsecond=0)
    if start > _now():
        start -= timedelta(days=1)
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
                "The API returned 503 errors for about 7 minutes starting at 3:02 AM UTC because its database "
                "connection pool ran out, which happens when the nightly CSV export job holds connections open. "
                "The container restarted on its own and the API recovered at 3:09 AM. PR #142 only "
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
    await db.commit()
