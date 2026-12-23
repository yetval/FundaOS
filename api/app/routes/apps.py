"""Picking apps and linking them: with the app's own sign-in where it has one, else with a checked token."""

from __future__ import annotations

import html
from urllib.parse import urlsplit

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from mcp.client.oauth import OAuthError
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..integrations import app_oauth
from ..integrations import apps as catalog
from ..integrations.apps import APPS, BY_ID, App
from ..integrations.client import ProviderError, Rejected, connection_status
from ..logos import logo
from ..models import User
from ..services import secrets

router = APIRouter(tags=["apps"])

SAMPLE = "The sample company isn't linked to real accounts. Open your own company in Settings to link apps."


def _app(app_id: str, how: str | None = None) -> App:
    app = BY_ID.get(app_id)
    if not app or (how and app.how != how):
        raise HTTPException(status_code=404, detail="That app can't be linked this way")
    return app


@router.get("/apps")
async def list_apps(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    demo = get_settings().demo_mode
    core = await connection_status(user.id)
    keys = {} if demo else await secrets.load(db, user.id, "app:")
    signed_in = {} if demo else await app_oauth.status(user.id)

    def state(app: App) -> str:
        if app.how == "core":
            return "linked" if core[catalog.CORE[app.id]]["connected"] else "off"
        if app.how == "key":
            return "linked" if app.id in keys else "off"
        return {"authorized": "linked", "expired": "expired"}.get(signed_in.get(app.id, ""), "off")

    return {
        "apps": [
            {
                "id": a.id, "name": a.name, "logo": logo(a.id), "category": a.category, "why": a.why, "how": a.how, "state": state(a),
                "key_label": a.key_label, "key_hint": a.key_hint, "key_url": a.key_url,
            }
            for a in APPS
        ],
        "selected": user.selected_apps,
        "nango_enabled": get_settings().nango_enabled,
        "demo": demo,
    }


class Token(BaseModel):
    token: str = Field(min_length=8, max_length=2000)


@router.put("/apps/{app_id}/token")
async def save_token(app_id: str, body: Token, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    app = _app(app_id, "key")
    if get_settings().demo_mode:
        raise HTTPException(status_code=409, detail=SAMPLE)
    token, checked = body.token.strip(), True
    try:
        await catalog.check(app.id, token)
    except Rejected as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ProviderError:
        checked = False
    await secrets.save(db, user.id, f"app:{app.id}", token)
    return {"checked": checked}


@router.delete("/apps/{app_id}")
async def unlink(app_id: str, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    app = _app(app_id)
    if app.how == "core":
        raise HTTPException(status_code=404, detail="Remove this one where its key is")
    if app.how == "key":
        await secrets.remove(db, user.id, f"app:{app.id}")
    else:
        await app_oauth.disconnect(user.id, app)
    return {"ok": True}


# ---- Signing in ----


@router.post("/apps/{app_id}/signin")
async def sign_in(app_id: str, request: Request, user: User = Depends(current_user)):
    """A link to open in the browser. It works once, for ten minutes."""
    app = _app(app_id, "oauth")
    if get_settings().demo_mode:
        raise HTTPException(status_code=409, detail=SAMPLE)
    secrets.seal("")  # say now, and not after the sign-in, that this server can't keep it
    base = (get_settings().public_url or str(request.base_url)).rstrip("/")
    at = urlsplit(base)
    if at.scheme != "https" and at.hostname not in ("127.0.0.1", "localhost", "::1"):
        raise HTTPException(status_code=400, detail="Signing in to apps needs HTTPS. Put it in front of your server and set PUBLIC_URL to that address.")
    ticket = app_oauth.new_ticket(user.id, user.email or user.name or "your account", app, base)
    return {"url": f"{base}/oauth/start/{ticket}"}


def _page(title: str, text: str, link: tuple[str, str] | None = None, status: int = 200, app: App | None = None) -> HTMLResponse:
    marks = [("FundaOS", logo("fundaos")), *([(app.name, logo(app.id))] if app else [])]
    images = "".join(f'<img src="{src}" alt="{html.escape(name)}" class="{"own" if name == "FundaOS" else "app"}">' for name, src in marks)
    button = f'<p><a href="{html.escape(link[1])}">{html.escape(link[0])}</a></p>' if link else ""
    return HTMLResponse(
        f"""<!doctype html><html lang="en"><meta charset="utf-8"><title>{html.escape(title)}</title><link rel="icon" href="{logo("fundaos")}"><style>
body{{font:15px/1.5 ui-sans-serif,system-ui,sans-serif;background:#10100e;color:#f2f0eb;display:grid;place-items:center;height:90vh;margin:0}}
main{{max-width:26rem;padding:2rem}}div{{display:flex;gap:.6rem;margin-bottom:1.25rem}}
img{{width:48px;height:48px;box-sizing:border-box;border-radius:11px;object-fit:contain}}.app{{background:#fff;padding:8px}}h1{{font-size:20px;font-weight:600;margin:0 0 .5rem}}p{{color:#cac6be;margin:0 0 1.25rem}}
a{{background:#f2f0eb;color:#10100e;padding:.55rem .9rem;border-radius:8px;text-decoration:none;font-weight:500}}</style>
<main><div>{images}</div><h1>{html.escape(title)}</h1><p>{html.escape(text)}</p>{button}</main></html>""",
        status_code=status,
        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'"},
    )


@router.get("/oauth/start/{ticket}", include_in_schema=False)
async def oauth_start(ticket: str):
    taken = app_oauth.take_ticket(ticket)
    if not taken:
        return _page("This link was already used", "Go back to FundaOS and press Sign in again.", status=410)
    found, session = taken
    try:
        url = await app_oauth.start(found, session)
    except OAuthError as exc:
        print(f"[apps] sign-in to {found.app.id} didn't start: {exc.__class__.__name__}")
        return _page(f"{found.app.name} isn't answering", "Go back to FundaOS and try again in a moment.", status=502, app=found.app)
    if get_settings().auth_mode == "dev":  # one founder on their own computer, who pressed the button a second ago
        page = RedirectResponse(url, status_code=303)
    else:  # with many accounts, say which one gets the access before giving it
        page = _page(f"Link {found.app.name}", f"This gives the FundaOS account of {found.who} access to your {found.app.name}. Only go on if that's you.", (f"Continue to {found.app.name}", url), app=found.app)
    page.set_cookie(
        app_oauth.COOKIE, session, max_age=app_oauth.TICKET_SECONDS, path="/oauth", httponly=True, samesite="lax", secure=found.base.startswith("https://")
    )
    return page


@router.get("/oauth/{issuer}/callback", include_in_schema=False)
async def oauth_callback(issuer: str, request: Request, fundaos_signin: str | None = Cookie(None)):
    base = (get_settings().public_url or str(request.base_url)).rstrip("/")
    try:
        done = await app_oauth.finish(fundaos_signin, f"{base}{request.url.path}?{request.url.query}")
    except OAuthError as exc:
        print(f"[apps] sign-in didn't finish: {exc.__class__.__name__}")
        return _page("That didn't work", "The app didn't confirm the sign-in. Go back to FundaOS and try again.", status=400)
    if not done:
        return _page("This sign-in has expired", "Go back to FundaOS and press Sign in again.", status=400)
    return _page(f"{done.app.name} is linked", "You can close this page and go back to FundaOS.", app=done.app)
