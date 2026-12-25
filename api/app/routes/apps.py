"""Picking apps and linking them: by signing in where that is possible, else with a checked token."""

from __future__ import annotations

import html
import logging
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlsplit

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from mcp.client.oauth import OAuthError
from pydantic import BaseModel, Field
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..integrations import app_oauth, buffer, demo as sample, mcp_read, signin
from ..integrations import apps as catalog
from ..integrations.apps import APPS, BY_ID, App
from ..integrations.client import ProviderError, Rejected, connection_status
from ..logos import logo
from ..models import Brief, User
from ..services import brief, customers, secrets

router = APIRouter(tags=["apps"])


class _NoCodes(logging.Filter):
    """The server's log writes down every address. The ones of a sign-in hold its code or its ticket."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple("(sign-in)" if isinstance(a, str) and ("/oauth/" in a or "/account/google/" in a) else a for a in record.args)
        return True


logging.getLogger("uvicorn.access").addFilter(_NoCodes())

SAMPLE = "This is the demo. Leave it to link your own apps."


def _app(app_id: str, how: str | None = None) -> App:
    app = BY_ID.get(app_id)
    if not app or (how and app.how != how):
        raise HTTPException(status_code=404, detail="That app can't be linked this way")
    return app


def base_of(request: Request) -> str:
    """Where the browser reaches this server."""
    return signin.browser_base(get_settings().public_url or str(request.base_url))


def can_sign_in(app: App, base: str) -> bool:
    service = signin.SERVICE_OF.get(app.id)
    return bool(app.mcp or (service and signin.available(service, base)) or (app.how == "core" and get_settings().nango_enabled))


@router.get("/apps")
async def list_apps(request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    demo, base = get_settings().demo_mode, base_of(request)
    if demo:
        await sample.refresh(db, user)
    core = await connection_status(user.id)
    keys = {} if demo else await secrets.load(db, user.id, "app:")
    signed_in = {} if demo else await app_oauth.status(user.id)

    services = {} if demo else {s: await signin.status(user.id, s) for s in set(signin.SERVICE_OF.values())}

    def state(app: App) -> tuple[str, str | None]:
        """Whether it is linked, and how: "signin", "key", or what connection_status says."""
        if demo:
            return ("linked", "demo") if sample.is_linked(app.id) else ("off", None)
        service = services.get(signin.SERVICE_OF.get(app.id, ""))
        ended = bool(service and service.expired) or signed_in.get(app.id) == "expired"
        if app.how == "core":
            now = core[catalog.CORE[app.id]]
            if now["connected"]:
                return "linked", "signin" if now["via"] in ("signin", "mcp") else now["via"]
        elif app.how == "key":
            if service and signin.covers(signin.SERVICE_OF[app.id], app.id, service):
                return "linked", "signin"
            if app.id in keys:
                return "linked", "key"
        elif signed_in.get(app.id) == "authorized":
            return "linked", "signin"
        return ("expired" if ended else "off"), None

    return {
        "apps": [
            {
                "id": a.id, "name": a.name, "logo": logo(a.id), "category": a.category, "how": a.how, "state": state(a)[0], "via": state(a)[1],
                "why": sample.brought(a.id) if demo and state(a)[0] == "linked" else a.why,
                "signin": can_sign_in(a, base),
                "key_label": a.key_label, "key_hint": a.key_hint, "key_url": a.key_url,
            }
            for a in APPS
        ],
        "selected": user.selected_apps,
        "nango_enabled": get_settings().nango_enabled,
        "demo": demo,
    }


async def _pretend(db: AsyncSession, user: User, app: App, on: bool) -> dict[str, bool]:
    """Linking in the demo. Nobody is contacted, and today's brief is written again from what is linked now."""
    if not sample.can_link():
        raise HTTPException(status_code=409, detail=SAMPLE)
    async with brief._locks[user.id]:
        await sample.link(db, user, app.id, on)
        await db.execute(delete(Brief).where(Brief.user_id == user.id, Brief.created_at >= brief.day_start(user.tz_offset or 0, datetime.now(timezone.utc))))
        await db.commit()
    return {"ok": True, "demo": True}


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
    app, service = _app(app_id), signin.SERVICE_OF.get(app_id)
    if get_settings().demo_mode:
        return await _pretend(db, user, app, on=False)
    signed_in = service and ((now := await signin.status(user.id, service)).on or now.expired)
    if app.how == "core" and not (signed_in or app.mcp):
        raise HTTPException(status_code=404, detail="Remove this one where its key is")
    if signed_in:  # one Google sign-in is both Gmail and the calendar, so both go
        await signin.sign_out(user.id, service or "")
    if app.how == "key":
        await secrets.remove(db, user.id, f"app:{app.id}")
    if app.mcp:
        await app_oauth.disconnect(user.id, app)
        mcp_read.forget(user.id)
        buffer.forget(user.id)
    customers.forget(user.id)
    return {"ok": True}


# ---- Signing in ----


def sign_in_link(user: User, request: Request, to: App | signin.Service, fresh: bool = False) -> dict[str, str]:
    """A link to open in the browser. It works once, for ten minutes."""
    secrets.seal("")  # say now, and not after the sign-in, that this server can't keep it
    base = base_of(request)
    at = urlsplit(base)
    if at.scheme != "https" and at.hostname not in signin.LOOPBACK:
        raise HTTPException(status_code=400, detail="Signing in needs HTTPS. Put it in front of your server and set PUBLIC_URL to that address.")
    # A name can be typed in as anything, so with many accounts it doesn't say whose this is.
    who = user.email or (user.name if get_settings().auth_mode == "dev" else None) or "someone without an email address"
    ticket = app_oauth.new_ticket(user.id, who, to, base, fresh)
    return {"url": f"{base}/oauth/start/{ticket}"}


@router.post("/apps/{app_id}/signin")
async def sign_in(app_id: str, request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    app = _app(app_id)
    if get_settings().demo_mode:
        return await _pretend(db, user, app, on=True)
    if app.mcp:
        return sign_in_link(user, request, app)
    service = signin.SERVICE_OF.get(app.id)
    if not service or not signin.available(service, base_of(request)):
        raise HTTPException(status_code=404, detail="That app can't be linked this way")
    return sign_in_link(user, request, signin.SERVICES[service])


def _page(title: str, text: str, link: tuple[str, str] | None = None, status: int = 200, app: App | signin.Service | None = None) -> HTMLResponse:
    marks = [("FundaOS", logo("fundaos")), *([(app.name, logo(getattr(app, "mark", "") or app.id))] if app else [])]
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


def _way_back(url: str, base: str) -> str:
    """The path the browser returns to. Its cookie only belongs there, so two sign-ins at the same time don't mix."""
    asked = dict(parse_qsl(urlsplit(url).query))
    back = asked.get("redirect_uri") or asked.get("callback_url") or f"{base}/oauth"
    return urlsplit(back).path or "/"


@router.get("/oauth/start/{ticket}", include_in_schema=False)
async def oauth_start(ticket: str):
    taken = app_oauth.take_ticket(ticket)
    if not taken:
        return _page("This link was already used", "Go back to FundaOS and press Sign in again.", status=410)
    found, session = taken
    try:
        url = await (signin.start if isinstance(found.app, signin.Service) else app_oauth.start)(found, session)
    except OAuthError as exc:
        print(f"[apps] sign-in to {found.app.id} didn't start: {exc.__class__.__name__}")
        return _page(f"{found.app.name} isn't answering", "Go back to FundaOS and try again in a moment.", status=502, app=found.app)
    if get_settings().auth_mode == "dev":  # one founder on their own computer, who pressed the button a second ago
        page = RedirectResponse(url, status_code=303)
    else:  # with many accounts, say which one gets the access before giving it. Anyone can sign up with any address, so that isn't proof
        text = f"This gives the FundaOS account of {found.who} access to your {found.app.name}. Only go on if you pressed Sign in in FundaOS a moment ago. If someone sent you this link, close this page."
        page = _page(f"Link {found.app.name}", text, (f"Continue to {found.app.name}", url), app=found.app)
    page.set_cookie(
        app_oauth.COOKIE, session, max_age=app_oauth.TICKET_SECONDS, path=_way_back(url, found.base), httponly=True, samesite="lax", secure=found.base.startswith("https://")
    )
    return page


EXPIRED = ("This sign-in has expired", "Go back to FundaOS and press the button again.")


@router.get("/oauth/done/{service}", include_in_schema=False)
async def service_callback(service: str, request: Request, fundaos_signin: str | None = Cookie(None)):
    """Back from ChatGPT, OpenRouter, Google and the others in signin.py."""
    try:
        done = await signin.finish(fundaos_signin, service, dict(request.query_params))
    except signin.SignInFailed as exc:
        return _page("That didn't work", str(exc), status=400, app=signin.SERVICES.get(service))
    if not done:
        return _page(*EXPIRED, status=400)
    text = "FundaOS now uses your ChatGPT plan. You can close this page and go back." if service == "openai" else "You can close this page and go back to FundaOS."
    return _page(f"{done.app.name} is linked", text, app=done.app)


@router.get("/oauth/{issuer}/callback", include_in_schema=False)
async def oauth_callback(issuer: str, request: Request, fundaos_signin: str | None = Cookie(None)):
    base = base_of(request)
    try:
        done = await app_oauth.finish(fundaos_signin, f"{base}{request.url.path}?{request.url.query}")
    except OAuthError as exc:
        print(f"[apps] sign-in didn't finish: {exc.__class__.__name__}")
        return _page("That didn't work", "The app didn't confirm the sign-in. Go back to FundaOS and try again.", status=400)
    if not done:
        return _page(*EXPIRED, status=400)
    # It may be another account than before.
    mcp_read.forget(done.user_id)
    customers.forget(done.user_id)
    buffer.forget(done.user_id)
    return _page(f"{done.app.name} is linked", "You can close this page and go back to FundaOS.", app=done.app)
