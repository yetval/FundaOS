# FundaOS

The first app a founder opens in the morning: a native desktop cockpit that tells you what needs you today and drafts the work for you. It connects your inbox, revenue, code and website, and an AI chief of staff turns them into a morning brief, drafted replies and a ready-to-send investor update.

## What's in the MVP

| Feature | What it does | Uses |
| --- | --- | --- |
| Customizable home | A board of panels you add, drag, resize, rename and remove. Pick your kind of business and it starts with the panels that fit (SaaS, dev tools, AI, marketplace, e-commerce, hardware, services) | Everything |
| Terminal panel | A real terminal inside the app. One click starts Claude Code, Codex, Gemini CLI or a shell in any folder, using the tools and sign-ins already on your computer. Keeps running while you switch screens | Your computer |
| Morning brief | Ranked list of what needs you today, refreshed every morning and on demand | Everything |
| Smart inbox | Triages email into Urgent / Reply / FYI, drafts replies with Stripe and GitHub context, sends on approval (⌘↵) | Gmail |
| Command bar (⌘K) | Ask anything about the business; the agent calls tools and cites sources | Everything |
| Revenue panel | MRR and weekly change, new customers, churn, runway | Stripe + your cash number |
| Systems | Uptime checks every minute, incidents explained in plain English | Your website URL |
| Investor update | Drafts the monthly update from real data and sends it to your list | Stripe, GitHub, Gmail |

Trust rule: nothing leaves the app (an email, an update) without one human click.

## Layout

```
app/        Desktop app: Tauri 2 + React + Tailwind (ships as DMG and EXE)
api/        Backend: FastAPI + Postgres, the agent, integrations, background jobs
docker-compose.yml   API + Postgres + self-hosted Nango on one server
```

### How it fits together

```
Desktop app ──HTTPS──▶ FundaOS API (FastAPI) ──▶ Postgres
                            │
                            ├─▶ AI model with tool use
                            │      └─ tools come from MCP servers:
                            │           • FundaOS's own MCP server (Gmail, Stripe, GitHub, uptime)
                            │           • any external MCP server you add in MCP_SERVERS
                            │
                            └─▶ Nango (self-hosted) ──▶ Gmail / Stripe / GitHub APIs
```

The app never talks to Gmail or Stripe directly. It asks the API; the API's agent calls tools; tools reach providers through Nango, which holds the OAuth tokens on your own server. Anything outbound comes back to the app for approval.

## Run it locally (5 minutes, demo data)

You need Python 3.12+, Node 20+, pnpm and Rust (`rustup`).

```bash
# 1. Backend with a seeded fake startup ("Lumen Labs"), SQLite, no accounts needed
cd api
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
DEMO_MODE=true DEV_TOKEN=dev uvicorn app.main:app --reload
```

```bash
# 2. Desktop app (opens a native window)
cd app
pnpm install
pnpm tauri dev
```

Add `ANTHROPIC_API_KEY=...` to the backend's environment to turn on AI triage, drafts, the brief, ⌘K and the investor update. Without it the app still runs on simple rules so you can click through every screen.

Run the backend tests with `cd api && python -m pytest`.

## Run it for real (your server)

1. On a VM (AWS or Azure), install Docker and clone this repo.
2. `cp .env.example .env` and fill it in. At minimum: `DEV_TOKEN` (or Firebase settings), `ANTHROPIC_API_KEY`, `NANGO_ENCRYPTION_KEY` (`openssl rand -base64 32`), `NANGO_DASHBOARD_PASSWORD`, `POSTGRES_PASSWORD`.
3. `docker compose up -d`. The API is on port 8000, the Nango dashboard on 3003, Nango Connect on 3009. Put HTTPS in front of the API (Caddy or nginx).
4. In the Nango dashboard:
   - Copy the secret key from Environment Settings into `NANGO_SECRET_KEY` in `.env`, then `docker compose up -d api`.
   - Add three integrations with these unique keys: `google-mail` (your Google Cloud OAuth client, scopes `gmail.readonly` and `gmail.send`), `stripe`, `github`.
5. In the app, open Settings, set the API address, and connect Gmail, Stripe and GitHub. Each opens a browser window for OAuth.

Single-founder shortcut: instead of Nango, set `STRIPE_API_KEY` (a restricted read-only key) and `GITHUB_TOKEN`. Gmail always goes through Nango.

### Sign-in

- `AUTH_MODE=dev`: the app sends `DEV_TOKEN` as a bearer token. Fine for your own laptop or a private server, not for other users.
- `AUTH_MODE=firebase`: email/password accounts through Firebase Auth (same setup as Funda). Set `FIREBASE_PROJECT_ID` and `FIREBASE_SERVICE_ACCOUNT_JSON` on the server, and the `VITE_FIREBASE_*` values when building the app.

## Installers

GitHub Actions builds the apps on every push to `main` (`.github/workflows/desktop.yml`):

- `FundaOS-macos-arm64-dmg` (Apple Silicon) and `FundaOS-macos-x64-dmg` (Intel)
- `FundaOS-windows-x64-nsis` (setup .exe) and `FundaOS-windows-x64-msi`

Download them from the run's Artifacts. Push a tag like `v0.1.0` to also get a draft GitHub Release. To bake in your server address, set repository variables `FUNDAOS_API_URL` (and the `FIREBASE_*` ones if you use Firebase).

The builds are unsigned for now. On a Mac, right-click the app and choose Open the first time. On Windows, choose More info, then Run anyway. Signing (Apple Developer ID, Azure Artifact Signing) comes after the demo.

## The 3-minute demo

Run with `DEMO_MODE=true` for a safe, seeded startup, or on your own accounts.

1. **Cold open.** Home board: "N things need you today", MRR up this week, a 3 AM API incident that recovered. Drag a panel, add the Terminal panel, click Claude Code.
2. **Inbox triage.** Open Priya's email about CSV exports. The reply is drafted using her Stripe plan and PR #142 that fixed the bug. Edit a word, press ⌘↵.
3. **Ask anything.** ⌘K, "Why did signups drop on Tuesday?" The agent checks GitHub, finds the signup validation refactor that went out Tuesday and the fix that followed.
4. **Systems.** Click the 3 AM incident: the plain-English explanation and the check log.
5. **The closer.** ⌘K, "Draft this month's investor update". Review it, press Send.

## Configuration reference

See `.env.example` for every setting. Notable ones:

- `ANTHROPIC_MODEL`: model used for every AI call.
- `MCP_SERVERS`: JSON list of extra MCP servers the agent can use, e.g. `[{"name":"linear","url":"https://example.com/mcp"}]`.
- `UPTIME_INTERVAL_SECONDS`, `INBOX_SYNC_INTERVAL_SECONDS`, `BRIEF_HOUR_UTC`: background job timing.

## Next, after the pitch

Shared team workspace and inbox, several boards per founder, more panels (calendar, cap table, hiring pipeline), a folder picker for terminals, Slack/Linear/HubSpot/calendar/cap table connectors, proactive agents with an approval queue, mobile companion, schema migrations (Alembic), and signed installers with auto-update.
