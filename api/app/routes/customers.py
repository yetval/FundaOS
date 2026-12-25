from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..db import get_db
from ..models import User
from ..services import customers

router = APIRouter(prefix="/customers", tags=["customers"])


@router.get("/waiting")
async def waiting(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """What each person with open mail pays."""
    return await customers.waiting(db, user)
