"""How many tokens FundaOS has used this month, and how many are left of the budget the founder set.

AI companies don't tell an app how much of a plan is left, so this counts what FundaOS itself used.
"""

from __future__ import annotations

import calendar
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..db import SessionLocal
from ..models import AiUsage, User


async def record(user_id: str | None, tier: str, provider: str, model: str, input_tokens: int, output_tokens: int) -> None:
    """Counting must never be the reason an answer is lost."""
    if not user_id or not (input_tokens or output_tokens):
        return
    try:
        async with SessionLocal() as db:
            db.add(AiUsage(user_id=user_id, tier=tier, provider=provider, model=model[:120], input_tokens=input_tokens, output_tokens=output_tokens))
            await db.commit()
    except Exception as exc:
        print(f"[ai] usage not counted: {exc.__class__.__name__}")


def month_start(now: datetime) -> datetime:
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


async def summary(db: AsyncSession, user: User, now: datetime | None = None) -> dict[str, Any]:
    now = now or datetime.now(timezone.utc)
    if get_settings().demo_mode:
        from ..integrations.demo import demo_ai_usage

        rows, budget = demo_ai_usage(), user.ai_monthly_budget or 20_000_000
    else:
        found = await db.execute(
            select(AiUsage.tier, AiUsage.provider, AiUsage.model, func.sum(AiUsage.input_tokens), func.sum(AiUsage.output_tokens), func.count())
            .where(AiUsage.user_id == user.id, AiUsage.at >= month_start(now))
            .group_by(AiUsage.tier, AiUsage.provider, AiUsage.model)
        )
        rows = [{"tier": t, "provider": p, "model": m, "input": int(i or 0), "output": int(o or 0), "calls": n} for t, p, m, i, o, n in found]
        budget = user.ai_monthly_budget
    used = sum(r["input"] + r["output"] for r in rows)
    days = calendar.monthrange(now.year, now.month)[1]
    elapsed = max(1.0, (now - month_start(now)).total_seconds() / 86400)
    return {
        "used": used,
        "budget": budget,
        "left": max(0, budget - used) if budget else None,
        "month_end_estimate": round(used / elapsed * days),
        "days_left": days - now.day + 1,
        "by_model": sorted(rows, key=lambda r: -(r["input"] + r["output"])),
    }
