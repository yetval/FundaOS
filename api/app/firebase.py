from __future__ import annotations

import asyncio
import hashlib
import json
import os
import time
from collections import OrderedDict
from pathlib import Path

from .config import get_settings

try:
    import firebase_admin
    from firebase_admin import credentials
except Exception:
    firebase_admin = None
    credentials = None
_init_error: str | None = "Firebase has not been initialized"


def _parse_token_cache_ttl_seconds() -> float:
    try:
        return max(0.0, float(os.getenv("FIREBASE_TOKEN_CACHE_TTL_SECONDS", "300")))
    except ValueError:
        return 300.0


def _parse_token_cache_max_size() -> int:
    try:
        return max(1, int(os.getenv("FIREBASE_TOKEN_CACHE_MAX_SIZE", "4096")))
    except ValueError:
        return 4096


# Cache verified Firebase ID tokens to avoid paying ~50-150ms per request on
# every authenticated call. Key is sha256(token) so we never keep the raw bearer
# secret in memory. Entries expire at min(token.exp - 10s, now + TTL).
_TOKEN_CACHE_TTL_SECONDS = _parse_token_cache_ttl_seconds()
_TOKEN_CACHE_MAX_SIZE = _parse_token_cache_max_size()
_TOKEN_CACHE: "OrderedDict[str, tuple[dict, float]]" = OrderedDict()


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _get_cached_decoded_token(token: str) -> dict | None:
    if _TOKEN_CACHE_TTL_SECONDS <= 0:
        return None
    key = _hash_token(token)
    entry = _TOKEN_CACHE.get(key)
    if not entry:
        return None
    decoded, expires_at = entry
    if expires_at <= time.monotonic():
        _TOKEN_CACHE.pop(key, None)
        return None
    _TOKEN_CACHE.move_to_end(key)
    return dict(decoded)


def _cache_decoded_token(token: str, decoded: dict) -> None:
    if _TOKEN_CACHE_TTL_SECONDS <= 0:
        return
    now_wall = time.time()
    now_mono = time.monotonic()
    ttl_remaining = _TOKEN_CACHE_TTL_SECONDS
    exp = decoded.get("exp")
    if isinstance(exp, (int, float)):
        wall_remaining = float(exp) - now_wall - 10.0
        if wall_remaining < ttl_remaining:
            ttl_remaining = wall_remaining
    if ttl_remaining <= 0:
        return
    key = _hash_token(token)
    _TOKEN_CACHE[key] = (dict(decoded), now_mono + ttl_remaining)
    _TOKEN_CACHE.move_to_end(key)
    while len(_TOKEN_CACHE) > _TOKEN_CACHE_MAX_SIZE:
        _TOKEN_CACHE.popitem(last=False)


def clear_token_cache() -> None:
    _TOKEN_CACHE.clear()


def _resolve_service_account_path() -> str | None:
    candidates = [
        get_settings().firebase_service_account_path,
        os.getenv("GOOGLE_APPLICATION_CREDENTIALS"),
    ]

    for raw_path in candidates:
        if not raw_path:
            continue
        path = Path(raw_path).expanduser()
        if path.exists():
            return str(path)
    return None


def init_firebase():
    global _init_error
    if firebase_admin is None or credentials is None:
        _init_error = "firebase_admin is not installed"
        return

    if firebase_admin._apps:
        _init_error = None
        return

    try:
        cred_json = get_settings().firebase_service_account_json
        if cred_json:
            cred = credentials.Certificate(json.loads(cred_json))
        else:
            cred_path = _resolve_service_account_path()
            if cred_path:
                cred = credentials.Certificate(cred_path)
            else:
                cred = credentials.ApplicationDefault()

        firebase_admin.initialize_app(cred, {
            "projectId": get_settings().firebase_project_id,
        })
        _init_error = None
    except Exception as e:
        _init_error = str(e)


async def verify_token(token: str) -> dict:
    if firebase_admin is None:
        raise RuntimeError("Firebase auth unavailable: firebase_admin is not installed")
    cached = _get_cached_decoded_token(token)
    if cached is not None:
        return cached
    if not firebase_admin._apps:
        init_firebase()
    if not firebase_admin._apps:
        detail = _init_error or "Firebase is not configured"
        raise RuntimeError(f"Firebase auth unavailable: {detail}")
    from firebase_admin import auth
    decoded = await asyncio.to_thread(auth.verify_id_token, token)
    _cache_decoded_token(token, decoded)
    return decoded


def firebase_ready() -> bool:
    return firebase_admin is not None and bool(firebase_admin._apps)


def firebase_error() -> str | None:
    return _init_error
