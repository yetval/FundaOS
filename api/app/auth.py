from __future__ import annotations

import hmac

from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .agent import setup
from .config import get_settings
from .db import get_db
from .firebase import verify_token
from .models import User


def _bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.strip().split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None


# Everyone knows these. A web page could use one through a name of its own that points at this computer, and so could
# anyone on the same network. So they only work on the computer the server runs on: asked for by its own name, over its
# own connection. The name alone says nothing, because whoever asks writes it.
EXAMPLES = ("dev", "change-me")
LOOPBACK = ("127.0.0.1", "localhost", "::1")


PASSED_ON = ("forwarded", "x-forwarded-for", "x-real-ip")


def _from_this_computer(request: Request | None) -> bool:
    if request is None or any(h in request.headers for h in PASSED_ON):  # a proxy asks for someone else
        return False
    ends = (request.url.hostname, request.client and request.client.host, (request.scope.get("server") or (None,))[0])
    return all(end in LOOPBACK for end in ends)


async def _identity(token: str, here: bool) -> dict:
    settings = get_settings()
    if settings.auth_mode == "dev":
        if not hmac.compare_digest(token.encode(), settings.dev_token.encode()):
            raise HTTPException(status_code=401, detail="Invalid token")
        if settings.dev_token in EXAMPLES and not here:
            raise HTTPException(status_code=401, detail="DEV_TOKEN on the server is still the example from the docs, which anyone can guess. Set your own there.")
        return {"uid": settings.dev_user_id, "email": settings.dev_user_email, "name": settings.dev_user_name}
    try:
        decoded = await verify_token(token)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail="Auth is not configured on the server") from exc
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid token") from exc
    uid = str(decoded.get("uid") or decoded.get("user_id") or decoded.get("sub") or "")
    if not uid:
        raise HTTPException(status_code=401, detail="Invalid token")
    return {"uid": uid, "email": decoded.get("email"), "name": decoded.get("name")}


async def current_user(
    authorization: str | None = Header(None),
    db: AsyncSession = Depends(get_db),
    request: Request = None,  # type: ignore[assignment]
) -> User:
    user = await _user(authorization, db, _from_this_computer(request))
    await setup.use(db, user)  # AI calls in this request use this founder's models
    return user


async def _user(authorization: str | None, db: AsyncSession, here: bool) -> User:
    token = _bearer(authorization)
    if not token:
        raise HTTPException(status_code=401, detail="Missing token")
    ident = await _identity(token, here)
    user = await db.get(User, ident["uid"])
    if user is None:
        user = User(
            id=ident["uid"],
            email=ident.get("email"),
            name=ident.get("name"),
            investor_emails=[],
            github_repos=[],
        )
        db.add(user)
        try:
            if get_settings().demo_mode:
                from .integrations.demo import seed_user

                # Saved in one go, so a second request never finds the account before its demo data and shows setup.
                await seed_user(db, user)
            await db.commit()
        except IntegrityError:  # created by a concurrent first request
            await db.rollback()
            return await db.get(User, ident["uid"])
    elif not user.email and ident.get("email"):  # Gmail was connected after the account was made
        user.email = ident["email"]
        await db.commit()
    return user
