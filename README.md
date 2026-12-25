# FundaOS

The first app a founder opens in the morning: a native desktop cockpit that tells you what needs you today and drafts the work for you. It connects your inbox, revenue, code and website, and an AI chief of staff turns them into a morning brief, drafted replies and a ready-to-send investor update.

## What's in the MVP

| Feature | What it does | Uses |
| --- | --- | --- |
| A view for each role | The CEO, the founding engineer and go-to-market each have their own boards, top bar, brief and suggested questions. Switch at the top of the app | Everything |
| Customizable home | Boards of cards you add, drag, resize, rename, copy and remove, with undo. Make one board or several, and switch in one click. Track your own to-dos and numbers. Pick your kind of business and it starts with the cards that fit (SaaS, dev tools, AI, marketplace, e-commerce, hardware, services) | Everything |
| Terminal card | A real terminal inside the app. One click starts Claude Code, Codex, Antigravity CLI or a shell in any folder, using the tools and sign-ins already on your computer. Keeps running while you switch screens | Your computer |
| Morning brief | Ranked list of what needs you today, with your meetings and what changed since the last one. Written for your local day by the time you open the app, and again on demand | Everything |
| Smart inbox | Triages email into Urgent / Reply / FYI, drafts replies with Stripe and GitHub context, sends on approval (⌘↵), with 8 seconds to undo (Z). Snooze (S), search the mail FundaOS has synced (/), see every shortcut (?), see what was sent, and reword a draft in one click | Gmail |
| Command bar (⌘K) | Ask anything about the business; the agent calls tools and cites sources | Everything |
| Revenue card | MRR and weekly change, new customers, churn, runway | Stripe + your cash number |
| Automated runway | Cash across your Mercury accounts, what you spend in an average month, and where that is heading over the next six. The runway page plans hires, growth, one-off costs and a raise month by month | Mercury |
| Investors | Which round you're on, its target, who is likely to invest and where each conversation stands, read from your email. Correct anything, and it stays corrected. This month's update to them stands beside it | Gmail |
| Issues, leads and AI tokens | Sites that are down, bugs customers reported and open GitHub issues for the engineer. People asking about price or a demo for go-to-market. Tokens left of a monthly budget | Gmail, GitHub, Stripe |
| AI from several companies | Pick a model for the orchestrator, the agents and the subagents, from Anthropic, OpenAI, Google, xAI or OpenRouter, in any mix. Sign in with ChatGPT, Claude or OpenRouter, or paste a key | Your AI accounts |
| Media | Write one note and get a post for Instagram, TikTok, X, LinkedIn, Threads, Bluesky, Facebook and Mastodon. Post or schedule them in one click, see what is planned and what went out, who names you on Hacker News, and which press wrote to you | Buffer, Gmail |
| Marketplace | 21 AI agents for your terminal and over 300 skills, with the ones that fit your role and your linked apps first. Adding one installs it, in a terminal you can see | Your computer |
| 20 apps to link | Pick them as tiles in setup or Settings, then sign in or paste a key. Agents read from them to answer questions | See below |
| Meeting prep | Today's meetings, each with who they are (investor, customer), their open emails, their Stripe plan and related PRs. One click for an AI briefing | Google Calendar, Gmail, Stripe, GitHub |
| Email to fix | On a bug report, "Fix with AI" opens a coding agent beside the email, in the folder you pick, with the report, the customer, and related PRs and issues as context. It asks which open issue it is, says who is assigned and which pull requests are open, and stops you when someone else is already fixing it. Works with Claude Code, Codex, GitHub Copilot CLI, Gemini CLI, Qwen Code and Mistral Vibe, each started in the mode that asks you before it changes something. When you say it is fixed, "Reply with the fix" drafts the answer to the customer from what changed | Gmail, Stripe, GitHub, your computer |
| Promises kept | Whoever reported a bug stays on Home after your first reply, with one next step: the fix, "Is it fixed?", "Shipped?", then "Tell Priya", which drafts the news in the same thread. The app sees that files changed, or that a pull request was merged. Whether it works and whether it is live is for you to say | Gmail, Stripe, GitHub, your computer |
| Systems | Uptime checks every minute, incidents explained in plain English | Your website URL |
| Investor update | Opens from Investors. Drafts the monthly update from real data and sends it to your list | Stripe, GitHub, Gmail |

Trust rule: nothing leaves the app (an email, an update, a post) without one human click.

"Fix with AI" hands text a customer wrote to a coding agent on your computer. The report is labelled as data and edits and commands that could change something need your approval, which lowers the risk of a malicious email but does not remove it. Read what you approve. While a fix is open, the app tells your FundaOS server who is on it, its commit titles and how many files changed. "Reply with the fix" and "Tell Priya" send the change you said is the fix (up to 12,000 characters of diff) to that server, and from there to the AI model when one is set up.

### Two people on one bug

- **On one FundaOS server**, a fix belongs to whoever starts it first. Everyone else sees "Sam is fixing this" and can take over. A fix that isn't heard from for 10 minutes can be taken over too. This works for people who use the same account there. Separate accounts don't share anything yet.
- **On one computer**, only one fix at a time can be open in a repo, because their changes would mix.
- **When you only share GitHub**, FundaOS can warn you but not stop you. It reads who is assigned, open pull requests and branches with the issue's number, and asks again when you press Start. "Assign to me on GitHub" opens the issue in your browser. FundaOS itself never writes to GitHub.

### Linking apps

| How | Apps |
| --- | --- |
| Their own sign-in, in your browser. Nothing to set up first | Stripe, Mercury, Notion, Linear, Jira, Sentry, Vercel, Ramp, Attio, Intercom, PostHog, Mixpanel, Granola, Airtable, and Buffer on the Media page |
| Their own sign-in, once FundaOS is registered with them. Until then, a key you paste | Gmail, Google Calendar, GitHub, Slack, HubSpot |
| A token you paste, checked before it is saved | Brex |

The first group runs MCP servers where an app can register itself, so FundaOS signs in with OAuth and no client ID. Stripe and Mercury also still take a key. A Stripe sign-in lasts 14 days. Nango on your own server works too, for Gmail, Google Calendar, Stripe, Mercury and GitHub. Agents only get the tools an app marks as read-only. What they read goes to the AI companies whose models you picked.

#### Registering FundaOS with Google, GitHub, Slack and HubSpot

"Continue with Google" on the first screen needs Google's too. It only asks for a name and email address, so unlike reading mail it doesn't need Google's security review.

Whoever runs or ships FundaOS does this once. Put the client ID and secret in `.env` on a server, or in `keys.env` in the app's data folder on your own computer. To put Google's and GitHub's in the installers, set them when you run `pnpm build:app`, or as repository secrets for the GitHub build (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GH_APP_CLIENT_ID`, `GH_APP_CLIENT_SECRET`). Anyone can read them out of an installer.

- **Google**: in Google Cloud, turn on the Gmail and Calendar APIs, fill in the consent screen, and make an OAuth client of the type Desktop app (or Web application, for a server). Until Google has verified the app, only the test users you list can sign in, and Google ends their sign-in after a week. Reading mail is a restricted scope, so verification includes a security review.
- **GitHub**: make a GitHub App with read-only access to code, issues and pull requests, and the way back `http://127.0.0.1/oauth/done/github`. Install it on the repositories FundaOS may read.
- **Slack** and **HubSpot**: only on a server with an `https://` address, because they don't come back to a computer.

### Signing in to AI companies

- **ChatGPT**: what FundaOS asks counts toward your ChatGPT plan. Only for FundaOS on your own computer, through OpenAI's sign-in for open-source and local apps.
- **Claude**: runs Anthropic's `ant auth login` in a terminal you can see, and gets that tool first if it's missing. Usage is billed to your Claude Console organization, not to a claude.ai plan. FundaOS uses its own profile, `fundaos`. Not on Windows yet.
- **OpenRouter**: gives FundaOS a key of its own, which you can limit or remove at OpenRouter.
- **Gemini** and **Grok** only take a key. Neither has a sign-in that other apps may use.

### Media

Instagram, TikTok, LinkedIn and the others only let companies they reviewed post for people. [Buffer](https://buffer.com) is one, so one Buffer sign-in links all your accounts. It has a free plan.

- Nothing is posted before you press Post. The button says how many accounts it posts to, and each says whether it worked.
- Without Buffer, FundaOS writes the posts and you copy them over, or open the network with the text filled in.
- When the AI puts in a number or a name that wasn't in your note, the post says so.
- Numbers such as views show when Buffer gives them. Not every Buffer account gets them.
- Mentions start when you press the button. Your company's name then goes to Hacker News's search, once an hour at most.

### Which AI does what

- **Orchestrator**: answers ⌘K questions. It can hand parts to agents.
- **Agents**: finance, engineering and growth, each with the tools and apps of its area. They also write drafts, the brief and updates.
- **Subagents**: sort mail, reword drafts, read investor mail, and look things up for agents.

Each answer says which models worked on it. Without a choice, everything uses `ANTHROPIC_MODEL`, or a default from the first company with a key. The token count is what FundaOS used: AI companies don't tell an app what is left of a plan.

### The marketplace

- **Agents**: Claude Code, Codex, Antigravity CLI, GitHub Copilot CLI, OpenCode, Grok Build, Pi, Kimi Code, Amp, Droid, Kiro CLI, Devin CLI, Junie, Mistral Vibe, Qwen Code, goose, Cline, Kilo Code, Auggie, Crush and Gemini CLI. Each is installed with its maker's own command (nine need Node.js), and the ones you add show up in every Terminal card. Mistral Vibe, goose and Auggie aren't offered on Windows.
- **Skills** come from the two catalogs Anthropic publishes on GitHub: [claude-plugins-official](https://github.com/anthropics/claude-plugins-official) and [skills](https://github.com/anthropics/skills). FundaOS's own agents don't use them.
- **Claude Code** can use all of them, as plugins. **Every other agent** can use the 51 that are nothing but [Agent Skills](https://agentskills.io). Those are installed with [`skills`](https://github.com/vercel-labs/skills), with its usage counting turned off (that also skips its security check on skills.sh), into `~/.agents/skills`. All the other agents read that folder, so a skill you add for one is there for all of them.
- A skill that also brings hooks, commands, agents or an MCP server would arrive half, so it stays with Claude Code.
- "Installed" is read from your computer. A skill of yours with the same name is never replaced.
- The catalogs are fetched at most twice a day. A copy comes with the app for when that fails. `cd api && python -m app.market` updates it, and looks into every repository again to see which skills work anywhere (`app/src/workspace/skills.json`). Read what changed in that file before you commit it.
- Most skills are written by other companies, and a skill can have an agent run commands. FundaOS shows the command before anything runs. It is put together in the app, from names it has checked and places that ship with it. Nothing a server sends can change it. For every other agent it installs the exact commit that was looked at. Claude Code installs its plugins itself and gets the newest version its catalog has that day.

### How runway is worked out

The bank's last 90 days give the average month. The last six full months give the trend: the median change between months, so one large bill doesn't count as a trend, and at most 10% a month. The forecast follows it for six months and then stays flat. Under three full months there is no trend. Other banks aren't supported yet, so there you type in cash and monthly expenses.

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

## Run it with nothing to set up

The installers include the server. The first screen has three ways in:

- **Continue with Google**, when FundaOS is registered with Google (see above): an account on this computer. Google only says who you are. Each account has its own company, keys and data, in a folder of its own. It keeps companies apart in the app and is not a lock: whoever can use your computer account can read the files.
- **Skip, show me the demo**: a sample company with made-up data. Nothing to connect, and nothing is sent. **Demo** at the top right starts it over, or runs setup for a new company, as often as you like.
- **Continue without an account**: starts empty. Pick your apps, then sign in or paste a key. Each one is checked before it is saved. If the computer is offline, it is saved and the app says it wasn't checked.

The server runs on your computer only while the app is open, and other computers can't reach it. Data, keys and the log are in the app's data folder, under `server` (on a Mac, `~/Library/Application Support/com.fundaos.desktop/server`). Keys are in a plain file, and sign-ins and AI keys in the database next to it. Only your account can read either. Up to three copies of your company's database, a day apart, are in `backups` beside it, with the same permissions. If the database is ever damaged, the app offers the newest one and keeps the damaged file. Deleting your mail or your account deletes the copies too. To use your own server instead, go to Settings.

What to paste for Google when "Sign in" isn't there. There is no extra server and no Google app review:

- **Gmail**: your address and an [app password](https://myaccount.google.com/apppasswords) (16 letters). The app reads your inbox without marking anything as read, and sends only when you press Send.
  - Your account needs 2-Step Verification. App passwords may be missing for work accounts, with Advanced Protection, or when 2-Step Verification uses only security keys. A Workspace admin can also turn IMAP off.
  - Google [recommends](https://support.google.com/accounts/answer/185833) its own sign-in over app passwords. An app password can read and send your mail until you remove it, so treat it like a password. Changing your Google password cancels it.
- **Google Calendar**: in [Calendar settings](https://calendar.google.com/calendar/r/settings), pick your calendar, then **Integrate calendar**, then copy the **Secret address in iCal format**. It is read-only. Anyone who has it can read your calendar, and **Reset** makes a new one. If you can't see it, your Workspace admin may not allow it.

To build that app on this computer (Python 3.12+, Node 20+, pnpm and Rust):

```bash
cd app
pnpm install
pnpm build:app
```

## Develop it locally (demo data)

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

On the first screen, choose "Use my own server" and enter `http://localhost:8000` with the token `dev`. Or skip the last command in step 1 and choose the sample company, and the app starts the code in `api/` itself.

Add an AI key in the app under **AI models**, or `ANTHROPIC_API_KEY=...` to the backend's environment, to turn on AI triage, drafts, the brief, ⌘K and the investor update. Without it the app still runs on simple rules so you can click through every screen.

Run the backend tests with `cd api && python -m pytest`.

## Run it for real (your server)

1. On a VM (AWS or Azure), install Docker and clone this repo.
2. `cp .env.example .env` and fill it in. At minimum: `DEV_TOKEN` (or Firebase settings), `ANTHROPIC_API_KEY`, `NANGO_ENCRYPTION_KEY` (`openssl rand -base64 32`), `NANGO_DASHBOARD_PASSWORD`, `POSTGRES_PASSWORD`.
3. `docker compose up -d`. The API is on port 8000 of that computer only, the Nango dashboard on 3003, Nango Connect on 3009. Put HTTPS in front of the API (Caddy or nginx).
4. In the Nango dashboard:
   - Copy the secret key from Environment Settings into `NANGO_SECRET_KEY` in `.env`, then `docker compose up -d api`.
   - Add integrations with these unique keys: `google-mail` (your Google Cloud OAuth client, scopes `gmail.readonly` and `gmail.send`), `google-calendar` (same client, scope `calendar.readonly`), `stripe`, `github`, `mercury`.
5. In the app, open Settings, set the API address, and link each app. Each opens a browser window for OAuth.
6. For the apps with their own sign-in, set `PUBLIC_URL` to the API's HTTPS address. With more than one account on the server, set `CREDENTIALS_KEY` too, which encrypts keys and sign-ins.

Single-founder shortcut: instead of Nango, set `STRIPE_API_KEY` (a restricted read-only key), `GITHUB_TOKEN` and `MERCURY_API_TOKEN` (a read-only token from Mercury's API settings). For Google, set `GMAIL_ADDRESS`, `GMAIL_APP_PASSWORD` and `CALENDAR_ICS_URL`. A Nango connection is used first when there is one. All of these only work with `AUTH_MODE=dev`, so one founder's mail, money and code never show up for others.

### Sign-in

- `AUTH_MODE=dev`: the app sends `DEV_TOKEN` as a bearer token. Fine for your own laptop or a private server, not for other users. The example tokens `dev` and `change-me` only work on the computer the server runs on, at `127.0.0.1` or `localhost`, and not in Docker.
- `AUTH_MODE=firebase`: email/password accounts through Firebase Auth (same setup as Funda). Set `FIREBASE_PROJECT_ID` and `FIREBASE_SERVICE_ACCOUNT_JSON` on the server, and the `VITE_FIREBASE_*` values when building the app.

## Installers

GitHub Actions builds the apps on every push to `main` (`.github/workflows/desktop.yml`):

- `FundaOS-macos-arm64-dmg` (Apple Silicon) and `FundaOS-macos-x64-dmg` (Intel)
- `FundaOS-windows-x64-nsis` (setup .exe) and `FundaOS-windows-x64-msi`

Download them from the run's Artifacts. Push a tag like `v0.1.0` to also get a draft GitHub Release. To bake in your server address, set repository variables `FUNDAOS_API_URL` (and the `FIREBASE_*` ones if you use Firebase).

The builds are unsigned for now. On a Mac, the first open is blocked: go to System Settings, Privacy & Security, and choose Open Anyway. On Windows, choose More info, then Run anyway. Signing (Apple Developer ID, Azure Artifact Signing) comes after the demo.

## The 3-minute demo

Only have a minute? Use [the 60-second script](demo/60-seconds.md).

Run the backend with `DEMO_MODE=true` for a safe, seeded startup. Set `ANTHROPIC_API_KEY` too, or the replies are sample drafts, labelled as such. If the AI fails or takes over 20 seconds in demo mode, you get the sample draft too.

Before you start:

```bash
node demo/setup.mjs           # creates ~/lumen-app, a small app with a real export bug
node demo/setup.mjs --reset   # undoes the fix, ready for the next run
```

To rehearse again with every email unanswered, press **Demo** at the top right and **Start the sample over**. If you run the backend yourself, stop it, delete `api/fundaos.db` and start it again. Set `DEV_USER_NAME` to your name, or replies are signed "Founder".

The demo account opens on the B2B SaaS board. Runway is at the top right, beside the brief. Install Claude Code, sign in, and open it once in `~/lumen-app` to accept its folder prompt.

1. **Runway (30 seconds).** Runway is 15.5 months, from the bank balance and burn. Press + to plan a hire and watch it drop to 13.7.
2. **Bug to reply (2 minutes).** Open Priya's email: Brightpath can't export its data, and pays $799 a month. Press "Fix with AI", choose `~/lumen-app`, press **Start anyway**, and approve the change. Back in the email, press "Is it fixed?" and "Reply with the fix", read the draft, and send. Home keeps Priya until she knows it works: press "Shipped?", then "Tell Priya".
   - To show the bug first, run `npm run export -- brightpath` in the terminal. It times out after 5 seconds. PR #142 only raised the limit.
3. **Investor reply (30 seconds).** Dana asks for revenue and runway. The draft has today's numbers from Stripe and Mercury. Send it.

## Configuration reference

See `.env.example` for every setting. Notable ones:

- `ANTHROPIC_MODEL`: model used for every AI call until you pick others in the app.
- `MCP_SERVERS`: JSON list of extra MCP servers the agent can use, e.g. `[{"name":"linear","url":"https://example.com/mcp","headers":{"Authorization":"Bearer ..."}}]`. `headers` is optional. The agent only gets the tools a server marks as read-only.
- `UPTIME_INTERVAL_SECONDS`, `INBOX_SYNC_INTERVAL_SECONDS`, `BRIEF_HOUR_UTC`: background job timing. The brief is written from 5 AM where the founder is; the UTC hour only counts until the app has told the server where that is.

## Next, after the pitch

Shared team workspace and inbox (today the views belong to one account), runway from other banks, more cards (cap table, hiring pipeline), a folder picker for terminals, cap table connectors, proactive agents with an approval queue, mobile companion, schema migrations (Alembic), and signed installers with auto-update.
