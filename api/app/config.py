from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_ORIGINS = [
    "http://localhost:1420",  # Vite dev server used by `tauri dev`
    "tauri://localhost",  # macOS / Linux webview origin
    "http://tauri.localhost",  # Windows webview origin
    "https://tauri.localhost",
]


# Client IDs that came with an installer (app/scripts/build-server.mjs), so signing in works there without setup.
CLIENTS = Path(__file__).with_name("clients.env")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(CLIENTS, ".env", "../.env"), extra="ignore")

    # Core
    database_url: str = "sqlite+aiosqlite:///./fundaos.db"
    backup_dir: str | None = None  # the desktop app keeps copies of the database here
    allowed_origins: str = ",".join(DEFAULT_ORIGINS)
    run_worker: bool = True
    demo_mode: bool = False

    # Auth: "dev" trusts a shared bearer token (local use only), "firebase" verifies Firebase ID tokens.
    auth_mode: str = "dev"
    dev_token: str = "dev"
    dev_user_id: str = "founder"
    dev_user_email: str = "founder@example.com"
    dev_user_name: str = "Founder"
    firebase_project_id: str | None = None
    firebase_service_account_json: str | None = None
    firebase_service_account_path: str | None = None

    # AI
    anthropic_api_key: str | None = None
    anthropic_model: str = "claude-opus-5-5"
    openai_api_key: str | None = None
    gemini_api_key: str | None = None
    xai_api_key: str | None = None
    openrouter_api_key: str | None = None
    # Extra MCP servers the agent can use, as JSON: [{"name": "linear", "url": "https://.../mcp", "headers": {...}}]
    mcp_servers: str = "[]"

    # Integrations through self-hosted Nango
    nango_host: str | None = None
    nango_secret_key: str | None = None
    nango_gmail_integration: str = "google-mail"
    nango_stripe_integration: str = "stripe"
    nango_github_integration: str = "github"
    nango_mercury_integration: str = "mercury"
    nango_calendar_integration: str = "google-calendar"

    # Direct credentials (fallback when Nango is not set up)
    stripe_api_key: str | None = None
    github_token: str | None = None
    mercury_api_token: str | None = None
    gmail_address: str | None = None
    gmail_app_password: str | None = None
    calendar_ics_url: str | None = None  # a secret too: anyone who has it can read the calendar

    # FundaOS as registered with these companies, for their sign-in. Without them, their apps take a key.
    google_client_id: str | None = None
    google_client_secret: str | None = None
    github_client_id: str | None = None
    github_client_secret: str | None = None
    slack_client_id: str | None = None
    slack_client_secret: str | None = None
    hubspot_client_id: str | None = None
    hubspot_client_secret: str | None = None

    # Keys and sign-ins added in the app are encrypted with this. Required with AUTH_MODE=firebase.
    credentials_key: str | None = None
    # Where browsers reach this API, for the page a sign-in returns to. Empty: the address the app used.
    public_url: str | None = None

    # Background jobs
    uptime_interval_seconds: int = 60
    inbox_sync_interval_seconds: int = 600
    brief_hour_utc: int = Field(default=11, ge=0, le=23)

    @property
    def origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    @property
    def nango_enabled(self) -> bool:
        return bool(self.nango_host and self.nango_secret_key)

    @property
    def external_mcp_servers(self) -> list[dict[str, Any]]:
        try:
            servers = json.loads(self.mcp_servers or "[]")
        except json.JSONDecodeError:
            return []
        return [s for s in servers if isinstance(s, dict) and s.get("url")]


@lru_cache
def get_settings() -> Settings:
    return Settings()
