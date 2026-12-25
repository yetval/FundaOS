from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, TypeDecorator
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class UtcDateTime(TypeDecorator[datetime]):
    """Always UTC and always aware. SQLite drops the offset, so it is put back when reading."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Any) -> datetime | None:
        if value is None or value.tzinfo is None:
            return value
        return value.astimezone(timezone.utc)

    def process_result_value(self, value: datetime | None, dialect: Any) -> datetime | None:
        if value is None or value.tzinfo is not None:
            return value
        return value.replace(tzinfo=timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    email: Mapped[str | None] = mapped_column(String(320))
    name: Mapped[str | None] = mapped_column(String(200))
    company_name: Mapped[str | None] = mapped_column(String(200))
    cash_on_hand: Mapped[float | None] = mapped_column(Float)
    monthly_expenses: Mapped[float | None] = mapped_column(Float)
    numbers_as_of: Mapped[datetime | None] = mapped_column(UtcDateTime)  # when those two were last typed in. None is from before this was kept
    voice_notes: Mapped[str | None] = mapped_column(Text)
    investor_emails: Mapped[list[str]] = mapped_column(JSON, default=list)
    github_repos: Mapped[list[str]] = mapped_column(JSON, default=list)
    onboarded: Mapped[bool] = mapped_column(Boolean, default=False)
    business_type: Mapped[str | None] = mapped_column(String(40))
    workspace: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    runway_plan: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    tz_offset: Mapped[int | None] = mapped_column(Integer)  # minutes east of UTC, from the app
    role: Mapped[str | None] = mapped_column(String(20))  # ceo | engineer | gtm. None is the CEO's view, from before roles
    # The boards of the views that aren't open. `workspace` always holds the open one.
    role_workspaces: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    selected_apps: Mapped[list[str] | None] = mapped_column(JSON)
    ai_models: Mapped[dict[str, Any] | None] = mapped_column(JSON)  # {"orchestrator": {"provider": ..., "model": ...}, ...}
    ai_monthly_budget: Mapped[int | None] = mapped_column(Integer)  # tokens
    stack: Mapped[list[str] | None] = mapped_column(JSON)  # agents and skills from the marketplace, by id
    fundraise: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    media: Mapped[dict[str, Any] | None] = mapped_column(JSON)  # {"watch": the words to look for mentions of}
    mail_synced_at: Mapped[datetime | None] = mapped_column(UtcDateTime)  # when all new mail was last here
    mail_gap: Mapped[dict[str, Any] | None] = mapped_column(JSON)  # {"from", "to", "at"}: mail that was too much or too old to fetch, and when that was found
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow)


class Email(Base):
    __tablename__ = "emails"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    thread_id: Mapped[str | None] = mapped_column(String(128), index=True)
    message_id_header: Mapped[str | None] = mapped_column(String(512))
    from_name: Mapped[str | None] = mapped_column(String(320))
    from_email: Mapped[str | None] = mapped_column(String(320), index=True)
    to: Mapped[str | None] = mapped_column(Text)
    cc: Mapped[str | None] = mapped_column(Text)
    reply_to: Mapped[str | None] = mapped_column(String(320))  # only when replies don't go to the sender
    subject: Mapped[str | None] = mapped_column(Text)
    snippet: Mapped[str | None] = mapped_column(Text)
    body: Mapped[str | None] = mapped_column(Text)
    received_at: Mapped[datetime | None] = mapped_column(UtcDateTime, index=True)
    lane: Mapped[str | None] = mapped_column(String(16))  # urgent | reply | fyi
    reason: Mapped[str | None] = mapped_column(Text)
    summary: Mapped[str | None] = mapped_column(Text)
    draft: Mapped[str | None] = mapped_column(Text)
    draft_sources: Mapped[list[str]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(16), default="new")  # new | drafted | sent | archived
    sent_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    done_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    snoozed_until: Mapped[datetime | None] = mapped_column(UtcDateTime)  # in the past: back from snooze
    sending: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))  # {"at", "body", "bug"}: a reply that Gmail was given, until that is settled. See services/sending.py


class Promise(Base):
    """A customer who reported a problem and hasn't heard that it is over. Kept on Home until they have, or until it is dropped."""

    __tablename__ = "promises"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    email_id: Mapped[str] = mapped_column(String(128), index=True)  # the report. The customer may have written again since
    thread_id: Mapped[str | None] = mapped_column(String(128), index=True)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow)
    bug: Mapped[bool] = mapped_column(Boolean, default=False)  # a reply went to an email that reads like a bug
    fix_email_id: Mapped[str | None] = mapped_column(String(128))  # the email the fix was started from
    fix_started_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    ready_at: Mapped[datetime | None] = mapped_column(UtcDateTime)  # something changed in the repo since. Says nothing about whether it works
    fixed_at: Mapped[datetime | None] = mapped_column(UtcDateTime)  # the founder says it is fixed
    commits: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON)  # {"subject", "seen"}: when this computer first had it
    files: Mapped[int | None] = mapped_column(Integer)
    shipped_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    pr: Mapped[dict[str, Any] | None] = mapped_column(JSON)  # the merged pull request that holds it. "no": the founder said it doesn't
    draft: Mapped[str | None] = mapped_column(Text)  # the follow-up, and once told, what was sent on top of the first reply
    draft_sources: Mapped[list[str] | None] = mapped_column(JSON)
    told_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    told_email_id: Mapped[str | None] = mapped_column(String(128))
    sending: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))  # {"at", "body", "email_id"}: the follow-up, as in Email
    seen_at: Mapped[datetime | None] = mapped_column(UtcDateTime)  # Home has said that the customer was told
    dropped_at: Mapped[datetime | None] = mapped_column(UtcDateTime)


class FixClaim(Base):
    """Who is fixing a bug. One row for each thing the bug is known by, so nobody else can start on it: see services/claims.py."""

    __tablename__ = "fix_claims"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    key: Mapped[str] = mapped_column(String(300), primary_key=True)  # "mail:<conversation>" or "issue:<owner/repo#1>"
    claim_id: Mapped[str] = mapped_column(String(36), index=True)  # the same for every row of one fix
    holder: Mapped[str] = mapped_column(String(64))  # a random id of the computer. Never sent to another one
    who: Mapped[str] = mapped_column(String(80))
    email_id: Mapped[str] = mapped_column(String(128))  # the email the fix was started from
    state: Mapped[str] = mapped_column(String(16), default="fixing")  # fixing | changed. Only "fixing" lapses
    started_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow)
    seen_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow)
    until: Mapped[datetime | None] = mapped_column(UtcDateTime)  # when it lapses. None while it waits for an answer


class Monitor(Base):
    __tablename__ = "monitors"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    url: Mapped[str] = mapped_column(Text)
    last_status: Mapped[str] = mapped_column(String(16), default="unknown")  # up | down | unknown
    last_checked_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    last_latency_ms: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow)


class Check(Base):
    __tablename__ = "checks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    monitor_id: Mapped[int] = mapped_column(ForeignKey("monitors.id", ondelete="CASCADE"), index=True)
    checked_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow, index=True)
    ok: Mapped[bool] = mapped_column(Boolean)
    status_code: Mapped[int | None] = mapped_column(Integer)
    latency_ms: Mapped[int | None] = mapped_column(Integer)
    error: Mapped[str | None] = mapped_column(Text)


class Incident(Base):
    __tablename__ = "incidents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    monitor_id: Mapped[int] = mapped_column(ForeignKey("monitors.id", ondelete="CASCADE"), index=True)
    started_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    cause: Mapped[str | None] = mapped_column(Text)
    summary: Mapped[str | None] = mapped_column(Text)
    log: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)


class Brief(Base):
    __tablename__ = "briefs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow, index=True)
    headline: Mapped[str] = mapped_column(Text)
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    # That morning's numbers, so the next brief can say what changed, and which accounts were missing.
    facts: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    written_by: Mapped[str | None] = mapped_column(String(16))  # ai | rules | ai_failed


class InvestorUpdate(Base):
    __tablename__ = "investor_updates"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow)
    period: Mapped[str] = mapped_column(String(32))
    subject: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    metrics: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    recipients: Mapped[list[str]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(16), default="draft")  # draft | sent
    sent_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    sending: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))  # {"at", "subject", "body", "recipients"}, as in Email


class Credential(Base):
    """A key the founder pasted in the app, for a tool or an AI provider. `value` goes through services/secrets.py."""

    __tablename__ = "credentials"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    name: Mapped[str] = mapped_column(String(80), primary_key=True)  # "app:hubspot", "ai:openai"
    value: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow, onupdate=utcnow)


class OAuthValue(Base):
    """What the MCP library's OAuth client keeps: tokens, registrations and sign-ins under way."""

    __tablename__ = "oauth_values"

    key: Mapped[str] = mapped_column(String(160), primary_key=True)
    value: Mapped[str] = mapped_column(Text)
    expires_at: Mapped[datetime | None] = mapped_column(UtcDateTime)


class AiUsage(Base):
    """Tokens one AI call used."""

    __tablename__ = "ai_usage"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    at: Mapped[datetime] = mapped_column(UtcDateTime, default=utcnow, index=True)
    tier: Mapped[str] = mapped_column(String(20))
    provider: Mapped[str] = mapped_column(String(20))
    model: Mapped[str] = mapped_column(String(120))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
