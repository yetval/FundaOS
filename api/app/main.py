from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import worker
from .agent import llm
from .agent.llm import LLMUnavailable, Refused
from .config import get_settings
from .db import engine, init_db
from .firebase import init_firebase
from .integrations.client import NotConnected, ProviderError
from .routes import account, ai, apps, assistant, claims, core, customers, inbox, market, media, promises, raising, runway, systems, work
from .services.secrets import CannotStore
from .services.sending import NotSaved
from .trouble import Trouble, refused


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    await init_db()
    if settings.auth_mode == "firebase":
        init_firebase()
    tasks = worker.start() if settings.run_worker else []
    yield
    for t in tasks:
        t.cancel()
    if tasks:
        await asyncio.wait(tasks, timeout=1)
    await engine.dispose()  # closed properly, the database is one file again, and safe to copy


app = FastAPI(title="FundaOS API", version="0.1.0", lifespan=lifespan)

app.add_middleware(Trouble)  # the last one added is the outermost, so its answers get the headers below
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


app.add_exception_handler(RequestValidationError, refused)  # type: ignore[arg-type]


@app.exception_handler(NotConnected)
async def _not_connected(_: Request, exc: NotConnected):
    return JSONResponse(status_code=409, content={"detail": str(exc), "provider": exc.provider, "code": "not_connected"})


@app.exception_handler(llm.AnthropicError)
@app.exception_handler(llm.AIError)
@app.exception_handler(llm.NoAnswer)
async def _ai_error(_: Request, exc: Exception):
    print(f"[ai] {exc.__class__.__name__}")
    return JSONResponse(status_code=502, content={"detail": llm.explain(exc), "code": "ai_error"})


@app.exception_handler(ProviderError)
async def _provider_error(_: Request, exc: ProviderError):
    return JSONResponse(status_code=502, content={"detail": str(exc)[:500], "code": "provider_error"})


@app.exception_handler(LLMUnavailable)
async def _llm_unavailable(_: Request, exc: LLMUnavailable):
    return JSONResponse(status_code=503, content={"detail": str(exc), "code": "ai_unavailable"})


@app.exception_handler(Refused)
async def _refused(_: Request, exc: Refused):
    return JSONResponse(status_code=422, content={"detail": "The AI declined this request.", "code": "refused"})


@app.exception_handler(CannotStore)
async def _cannot_store(_: Request, exc: CannotStore):
    return JSONResponse(status_code=400, content={"detail": str(exc), "code": "cannot_store"})


@app.exception_handler(NotSaved)
async def _not_saved(_: Request, exc: NotSaved):
    return JSONResponse(status_code=500, content={"detail": str(exc), "code": "sent_not_saved"})


@app.get("/health")
async def health():
    return {"status": "ok"}


app.include_router(core.router)
app.include_router(account.router)
app.include_router(inbox.router)
app.include_router(promises.router)
app.include_router(claims.router)
app.include_router(systems.router)
app.include_router(assistant.router)
app.include_router(runway.router)
app.include_router(apps.router)
app.include_router(ai.router)
app.include_router(raising.router)
app.include_router(work.router)
app.include_router(market.router)
app.include_router(customers.router)
app.include_router(media.router)
