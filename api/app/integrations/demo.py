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

from ..models import Brief, Check, Incident, Monitor, User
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
        **demo_spending(),
        "as_of": _now().isoformat(),
    }


def demo_spending() -> dict[str, Any]:
    """Steady spending, so runway is the same number on every screen and in the pitch."""
    from ..services.spending import _key, _shift, project

    today = _now().date()
    outs = (111_200.0, 113_400.0, 110_900.0, 112_600.0, 111_500.0, 112_300.0)
    ins = (14_900.0, 15_600.0, 16_300.0, 17_000.0, 17_700.0, 18_300.0)
    history = [{"month": _key(_shift(today, n - 6)), "in": i, "out": o} for n, (i, o) in enumerate(zip(ins, outs, strict=True))]
    return {"history": history, "projection": project(history, 112_000.0, today)}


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


async def seed_user(db: AsyncSession, user: User, setup: bool = False) -> None:
    """With `setup`, the founder names the company and answers the first questions, over the same sample data."""
    user.company_name = COMPANY
    user.cash_on_hand = 1_450_000
    user.monthly_expenses = 112_000
    user.investor_emails = ["dana@northside.vc", "investors@example.com"]
    user.onboarded = True
    user.media = {"watch": COMPANY}
    user.business_type = user.business_type or "saas"
    if setup:
        user.company_name = user.business_type = None
        user.onboarded = False
        user.media = None
    site = Monitor(user_id=user.id, name="Website", url="https://lumenlabs.example", last_status="up", last_latency_ms=182, last_checked_at=_now())
    api = Monitor(user_id=user.id, name="API", url="https://api.lumenlabs.example/health", last_status="up", last_latency_ms=95, last_checked_at=_now())
    db.add_all([site, api])
    await db.flush()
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
    await db.commit()


def demo_github_issues() -> list[dict[str, Any]]:
    rows = [
        (151, "CSV export times out for workspaces over 50k rows", ["bug", "customer"], "sam", 4, dict(hours=20)),
        (149, "API returns 503 when the connection pool is full", ["bug", "infra"], None, 2, dict(days=1)),
        (146, "Support SAML SSO", ["enterprise"], None, 6, dict(days=4)),
        (143, "Usage meter double-counts retried events", ["bug", "billing"], "sam", 1, dict(days=6)),
        (138, "Signup form loses input on slow networks", ["bug"], None, 0, dict(days=9)),
    ]
    return [
        {
            "repo": "lumenlabs/app", "number": n, "title": title, "labels": labels, "assignee": who, "comments": comments,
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


def demo_investor_mail() -> list[RawEmail]:
    """Six weeks of a seed round. Only the raise reads these, so the sample inbox stays the size the demo needs."""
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
            id="demo-2" if i == 0 else f"demo-inv-{i}", thread_id=None, message_id_header=None, from_name=name, from_email=addr, to="founder@lumenlabs.example",
            subject=subject, snippet=body[:140], body=body, received_at=_ago(**age), labels=[],
        )
        for i, (addr, name, subject, body, age) in enumerate(rows)
    ]


def demo_social() -> dict[str, Any]:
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
