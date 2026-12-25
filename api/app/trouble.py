"""What a request gets when something goes wrong that nobody planned for."""

from __future__ import annotations

import json
import logging
from typing import Annotated, Any

from fastapi import Path, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, model_validator

Id = Annotated[int, Path(ge=1, le=2**31 - 1)]  # as big as the database counts
log = logging.getLogger("uvicorn.error")


class Trouble:
    """Turns a mistake in the server into an answer. It has to sit inside the CORS headers: without them the app can't
    read the answer, and takes a server with one broken page for one that is gone."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        started = False

        async def sending(message: Any) -> None:
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, receive, sending)
        except Exception:
            log.exception("%s failed", scope.get("method"))  # the address can hold a sign-in's code, so it isn't written down
            if started:
                raise
            await JSONResponse(status_code=500, content={"detail": "FundaOS had a problem. Try again in a moment.", "code": "trouble"})(scope, receive, send)


async def refused(_: Request, exc: RequestValidationError) -> JSONResponse:
    """What was wrong, without what was sent. That can be a key, or a number JSON has no way to write."""
    errors = [{k: v for k, v in e.items() if k not in ("input", "url")} for e in exc.errors()]
    for e in errors:
        e.get("ctx", {}).pop("error", None)
    return JSONResponse(status_code=422, content={"detail": jsonable_encoder(errors)})


class Body(BaseModel):
    """A request whose values are kept. What can't be read back is turned down before it is saved: a number that isn't
    one, or half a character, would break every page that shows it from then on."""

    model_config = ConfigDict(allow_inf_nan=False)

    @model_validator(mode="before")
    @classmethod
    def _can_be_kept(cls, data: Any) -> Any:
        if isinstance(data, (dict, list)):
            try:
                json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
            except (ValueError, RecursionError):  # half a character is a ValueError too
                raise ValueError("Something in it can't be saved. Type it again.") from None
        return data
