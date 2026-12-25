"""The first screen: signing in with Google, and starting the sample company over."""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..integrations import account, demo, signin
from ..models import User
from ..services import stored
from .apps import EXPIRED, _page, base_of


@asynccontextmanager
async def _lifespan(_: Any):
    await demo.load()  # what was linked in the demo, before the first screen asks for it
    yield


router = APIRouter(tags=["account"], lifespan=_lifespan)
COOKIE = "fundaos_account"


@router.post("/account/google")
async def google(request: Request, _: User = Depends(current_user)):
    """A link to open in the browser. Only on the founder's own computer, where accounts are folders."""
    base = base_of(request)
    if get_settings().auth_mode != "dev" or not base.startswith("http://127.0.0.1"):
        raise HTTPException(status_code=404, detail="Accounts are kept on the computer FundaOS runs on.")
    try:
        return {"url": account.begin(base)}
    except signin.SignInFailed as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/account/google")
async def google_state(_: User = Depends(current_user)) -> dict[str, Any]:
    return account.state()


@router.get("/account/google/start/{ticket}", include_in_schema=False)
async def google_start(ticket: str):
    found = account.google(ticket)
    if not found:
        return _page(*EXPIRED, status=410)
    page = RedirectResponse(found[0], status_code=303)
    page.set_cookie(COOKIE, found[1], max_age=account.SECONDS, path="/account/google", httponly=True, samesite="lax")
    return page


@router.get("/account/google/done", include_in_schema=False)
async def google_done(request: Request, fundaos_account: str | None = Cookie(None)):
    try:
        who = await account.finish(fundaos_account, dict(request.query_params))
    except signin.SignInFailed as exc:
        return _page("That didn't work", str(exc), status=400, app=signin.SERVICES["google"])
    if not who:
        return _page(*EXPIRED, status=400)
    return _page("You're signed in", f"{who['email']}. Go back to FundaOS.", app=signin.SERVICES["google"])


class Restart(BaseModel):
    setup: bool = False  # begin at the first question, as a new company


@router.post("/demo/restart")
async def restart_demo(body: Restart, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """The sample company as it was on the first day. Never touches a real one."""
    if not get_settings().demo_mode:
        raise HTTPException(status_code=404, detail="Only the sample company can be started over.")
    await stored.restart_demo(db, user, body.setup)
    return {"ok": True}
