"""Keys and sign-ins the founder adds in the app.

On the founder's own computer they sit in a database only their account can read, like the keys file next to it.
A server with many accounts has to set CREDENTIALS_KEY, and then nothing is stored in the clear.
"""

from __future__ import annotations

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..models import Credential

SEALED = "fernet:"


class CannotStore(RuntimeError):
    """The server isn't set up to keep other people's keys."""


def _fernet() -> Fernet | None:
    key = get_settings().credentials_key
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(key.encode()).digest())) if key else None


def seal(value: str) -> str:
    box = _fernet()
    if box:
        return SEALED + box.encrypt(value.encode()).decode()
    if get_settings().auth_mode != "dev":
        raise CannotStore("Set CREDENTIALS_KEY on the server before adding keys here.")
    return value


def unseal(value: str) -> str | None:
    """None when it was sealed with another CREDENTIALS_KEY, which is the same as not having it."""
    if not value.startswith(SEALED):
        return value
    box = _fernet()
    try:
        return box.decrypt(value[len(SEALED) :].encode()).decode() if box else None
    except InvalidToken:
        return None


async def load(db: AsyncSession, user_id: str, prefix: str) -> dict[str, str]:
    """Every stored key under a prefix, by the rest of its name."""
    rows = (await db.execute(select(Credential).where(Credential.user_id == user_id, Credential.name.startswith(prefix)))).scalars()
    found = {row.name[len(prefix) :]: unseal(row.value) for row in rows}
    return {name: value for name, value in found.items() if value}


async def save(db: AsyncSession, user_id: str, name: str, value: str) -> None:
    await db.merge(Credential(user_id=user_id, name=name, value=seal(value)))
    await db.commit()


async def remove(db: AsyncSession, user_id: str, name: str) -> None:
    await db.execute(delete(Credential).where(Credential.user_id == user_id, Credential.name == name))
    await db.commit()
