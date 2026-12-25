"""The founder's saved runway plan. The math runs in the app, so it answers while they type."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..db import get_db
from ..models import User
from ..trouble import Body

router = APIRouter(tags=["runway"])

# The app has the same limits, so a plan it accepts can always be saved (app/src/lib/runway.ts).
MONTH = r"^\d{4}-(0[1-9]|1[0-2])$"


class Hire(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    name: str = Field("", max_length=80)
    start: str = Field(pattern=MONTH)
    monthly: float = Field(ge=0, le=1e9)


class OneTime(BaseModel):
    amount: float = Field(ge=0, le=1e12)
    month: str = Field(pattern=MONTH)


class RunwayPlan(Body):
    hires: list[Hire] = Field(default_factory=list, max_length=50)
    growth_pct: float | None = Field(None, ge=-100, le=100)
    one_off: OneTime | None = None
    raise_: OneTime | None = Field(None, alias="raise")


@router.get("/runway/plan")
async def get_plan(user: User = Depends(current_user)):
    return {"plan": user.runway_plan}


@router.put("/runway/plan")
async def save_plan(plan: RunwayPlan, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    user.runway_plan = plan.model_dump(by_alias=True)
    await db.commit()
    return {"plan": user.runway_plan}
