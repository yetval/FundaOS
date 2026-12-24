"""The marketplace: AI agents for the terminal, and skills for them.

The skills come from two catalogs Anthropic publishes on GitHub. The newest copy is fetched, and skills.json next to
this file is the one to fall back on, so the page also works offline. `python -m app.market` writes it again.

A catalog is text from the internet that ends in a command on the founder's computer. So only names that can't be
anything but a name are kept, and the app puts the command together itself (app/src/workspace/agents.ts). Which skills
work with any agent, and where those are, ships with the app too (anywhere.py finds out).
"""

from __future__ import annotations

import asyncio
import json
import re
import time
from importlib.resources import files
from typing import Any

import httpx

from ..logos import logo

RAW = "https://raw.githubusercontent.com"
# Name of the catalog as Claude Code knows it, and the repository it lives in.
CATALOGS = {
    "claude-plugins-official": "anthropics/claude-plugins-official",
    "anthropic-agent-skills": "anthropics/skills",
}
NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
OWNER = re.compile(r"github\.com/([A-Za-z0-9][A-Za-z0-9-]{0,38})/")
FRESH_SECONDS = 12 * 3600
RETRY_SECONDS = 600

# Skills that Anthropic hosts for others don't say whose they are.
HOSTED = {
    "asana": "asana", "context7": "upstash", "discord": "discord", "firebase": "firebase", "github": "github", "gitlab": "gitlabhq", "laravel-boost": "laravel",
    "linear": "linear", "playwright": "microsoft", "serena": "oraios", "telegram": "telegramdesktop", "terraform": "hashicorp",
}
# Skills of apps and companies whose logo is already here.
LOGOS = {
    "airtable": "airtable", "atlassian": "jira", "github": "github", "hubspot-sales": "hubspot", "intercom": "intercom", "linear": "linear", "notion": "notion",
    "posthog": "posthog", "sentry": "sentry", "sentry-cli": "sentry", "slack": "slack", "stripe": "stripe", "vercel": "vercel",
}
# GitHub accounts whose name isn't what people call them.
MAKERS = {
    "AikidoSec": "Aikido", "amplitude": "Amplitude", "asana": "Asana", "astronomer": "Astronomer", "atlanhq": "Atlan", "atlassian": "Atlassian", "awslabs": "AWS",
    "AzureCosmosDB": "Microsoft", "base44": "Base44", "box": "Box", "brightdata": "Bright Data", "ChromeDevTools": "Google", "circlebackai": "Circleback",
    "cloudflare": "Cloudflare", "cloudinary-devs": "Cloudinary", "coderabbitai": "CodeRabbit", "discord": "Discord", "endorlabs": "Endor Labs", "expo": "Expo",
    "fastly": "Fastly", "figma": "Figma", "firebase": "Google", "firecrawl": "Firecrawl", "forcedotcom": "Salesforce", "getsentry": "Sentry", "github": "GitHub",
    "gitlabhq": "GitLab", "gitroomhq": "Postiz", "hashicorp": "HashiCorp", "huggingface": "Hugging Face", "intercom": "Intercom", "laravel": "Laravel",
    "legalzoom": "LegalZoom", "linear": "Linear", "makenotion": "Notion", "microsoft": "Microsoft", "MicrosoftDocs": "Microsoft", "mintlify": "Mintlify",
    "mongodb": "MongoDB", "neondatabase": "Neon", "netlify": "Netlify", "Nimbleway": "Nimble", "obra": "Jesse Vincent", "oraios": "Oraios", "pinecone-io": "Pinecone",
    "planetscale": "PlanetScale", "postmanlabs": "Postman", "prisma": "Prisma", "pydantic": "Pydantic", "railwayapp": "Railway", "semgrep": "Semgrep", "slackapi": "Slack",
    "sonatype": "Sonatype", "sourcegraph-community": "Sourcegraph", "spotify": "Spotify", "stripe": "Stripe", "sumup": "SumUp", "supabase-community": "Supabase",
    "telegramdesktop": "Telegram", "vercel": "Vercel", "voxel51": "Voxel51", "wix": "Wix", "zapier": "Zapier", "zoom": "Zoom",
}
TOPICS = {
    "development": "Building", "productivity": "Everyday work", "database": "Databases", "monitoring": "Monitoring", "security": "Security",
    "design": "Design", "deployment": "Deploying", "testing": "Building", "automation": "Everyday work",
}

# In the order they are shown. How each is installed is in the app, not here.
AGENTS: list[dict[str, str]] = [
    {"id": "claude", "name": "Claude Code", "maker": "Anthropic", "logo": "claude-code", "about": "Builds and fixes in your repo. Runs Fix with AI.", "url": "https://code.claude.com/docs"},
    {"id": "codex", "name": "Codex", "maker": "OpenAI", "logo": "codex", "about": "Works with your ChatGPT plan.", "url": "https://developers.openai.com/codex/cli"},
    {"id": "antigravity", "name": "Antigravity CLI", "maker": "Google", "logo": "antigravity", "about": "For Gemini, with your Google account.", "url": "https://antigravity.google/docs/cli/overview"},
    {"id": "copilot", "name": "GitHub Copilot CLI", "maker": "GitHub", "logo": "copilot", "about": "Works close to your issues and pull requests.", "url": "https://docs.github.com/copilot/concepts/agents/about-copilot-cli"},
    {"id": "opencode", "name": "OpenCode", "maker": "Anomaly", "logo": "opencode", "about": "Open source. Works with models from many companies.", "url": "https://opencode.ai"},
    {"id": "grok", "name": "Grok Build", "maker": "SpaceX Super Intelligence", "logo": "grok", "about": "The agent for Grok. Cursor's CLI is now part of it.", "url": "https://docs.grok.com/build/overview"},
    {"id": "pi", "name": "Pi", "maker": "Earendil Works", "logo": "pi", "about": "Small and open source. Add only what you need.", "url": "https://pi.dev"},
    {"id": "kimi", "name": "Kimi Code", "maker": "Moonshot AI", "logo": "kimi", "about": "Open-source agent for the Kimi models.", "url": "https://moonshotai.github.io/kimi-code/en/"},
    {"id": "amp", "name": "Amp", "maker": "Amp", "logo": "amp", "about": "Uses several models, each for what it does best.", "url": "https://ampcode.com"},
    {"id": "droid", "name": "Droid", "maker": "Factory", "logo": "droid", "about": "Plans, writes and tests changes. You approve them.", "url": "https://docs.factory.com"},
    {"id": "kiro", "name": "Kiro CLI", "maker": "AWS", "logo": "kiro", "about": "Shares its setup with the Kiro editor.", "url": "https://kiro.dev/docs/cli/"},
    {"id": "devin", "name": "Devin CLI", "maker": "Cognition", "logo": "devin", "about": "Works here, and can hand a task to Devin in the cloud.", "url": "https://docs.devin.ai/cli"},
    {"id": "junie", "name": "Junie", "maker": "JetBrains", "logo": "junie", "about": "Works with models from many companies.", "url": "https://junie.jetbrains.com"},
    {"id": "vibe", "name": "Mistral Vibe", "maker": "Mistral AI", "logo": "mistral", "about": "Open-source agent for the Mistral models.", "url": "https://docs.mistral.ai/vibe/code/overview"},
    {"id": "qwen", "name": "Qwen Code", "maker": "Qwen", "logo": "qwen", "about": "Open-source agent for Alibaba's Qwen models.", "url": "https://github.com/QwenLM/qwen-code"},
    {"id": "goose", "name": "goose", "maker": "Agentic AI Foundation", "logo": "goose", "about": "Open source, also for work that isn't code.", "url": "https://goose-docs.ai"},
    {"id": "cline", "name": "Cline", "maker": "Cline", "logo": "cline", "about": "Open source. Plans first and asks before it acts.", "url": "https://cline.bot"},
    {"id": "kilo", "name": "Kilo Code", "maker": "Kilo", "logo": "kilo", "about": "Open source. Works with models from many companies.", "url": "https://kilo.ai/docs/code-with-ai/platforms/cli"},
    {"id": "auggie", "name": "Auggie", "maker": "Augment Code", "logo": "auggie", "about": "Builds, debugs, and gives feedback on pull requests.", "url": "https://docs.augmentcode.com/cli/overview"},
    {"id": "crush", "name": "Crush", "maker": "Charm", "logo": "crush", "about": "Works with models from many companies.", "url": "https://github.com/charmbracelet/crush"},
    {"id": "gemini", "name": "Gemini CLI", "maker": "Google", "logo": "google", "about": "Only for companies with Gemini Code Assist. Others use Antigravity CLI.", "url": "https://geminicli.com"},
]
AGENT_IDS = [a["id"] for a in AGENTS]


# ---- The skills ----


def _maker(name: str, plugin: dict[str, Any], owner: str) -> str:
    said = plugin.get("author") or {}
    said = said.get("name") if isinstance(said, dict) else said
    return " ".join(str(said or MAKERS.get(owner, owner)).split())[:60]


def read(catalog: str, data: Any) -> list[dict[str, Any]]:
    """The skills in one catalog, with only what the page needs. Anything odd is left out."""
    out = []
    for plugin in data.get("plugins") or [] if isinstance(data, dict) else []:
        name, source = plugin.get("name"), plugin.get("source")
        if not isinstance(name, str) or not NAME.fullmatch(name):
            continue
        if isinstance(source, dict) and source.get("source") == "command":  # runs a command only to find the skill
            continue
        found = OWNER.search(json.dumps(source)) if isinstance(source, dict) else None
        owner = found[1] if found else HOSTED.get(name, "anthropics")
        home = plugin.get("homepage")
        out.append(
            {
                "id": f"{name}@{catalog}",
                "name": name,
                "maker": _maker(name, plugin, "Anthropic" if owner == "anthropics" else owner),
                "owner": owner,
                "about": " ".join(str(plugin.get("description") or "").split())[:600],
                "topic": TOPICS.get(str(plugin.get("category")), "More"),
                "url": home if isinstance(home, str) and re.fullmatch(r"https://[^\s\"'<>]{4,300}", home) else f"https://github.com/{CATALOGS[catalog]}",
            }
        )
    return out


async def catalogs() -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=8) as client:
        answers = await asyncio.gather(*(client.get(f"{RAW}/{repo}/main/.claude-plugin/marketplace.json") for repo in CATALOGS.values()))
    return {catalog: answer.raise_for_status().json() for catalog, answer in zip(CATALOGS, answers, strict=True)}


async def _fetch() -> list[dict[str, Any]]:
    skills = [s for catalog, data in (await catalogs()).items() for s in read(catalog, data)]
    if len(skills) < 50:  # a catalog that shrank to nothing is a mistake, not news
        raise ValueError("The catalogs look empty")
    return skills


def saved() -> dict[str, Any]:
    return json.loads((files(__name__) / "skills.json").read_text(encoding="utf-8"))


_now: dict[str, Any] = {"skills": None, "until": 0.0, "live": False}
_lock = asyncio.Lock()


async def skills(live: bool = True) -> tuple[list[dict[str, Any]], bool]:
    """The skills, and whether they are the newest. Fetched at most twice a day."""
    if not live:
        return saved()["skills"], False
    async with _lock:
        if _now["skills"] is None or time.monotonic() > _now["until"]:
            try:
                _now.update(skills=await _fetch(), until=time.monotonic() + FRESH_SECONDS, live=True)
            except (httpx.HTTPError, ValueError, TypeError, AttributeError) as exc:
                print(f"[market] catalog not fetched: {exc.__class__.__name__}")
                _now.update(skills=_now["skills"] or saved()["skills"], until=time.monotonic() + RETRY_SECONDS)
    return _now["skills"], _now["live"]


def picture(skill: dict[str, Any]) -> str:
    """The maker's own logo: one of ours, or the picture of their GitHub account."""
    ours = LOGOS.get(skill["name"]) or ("anthropic" if skill["owner"] == "anthropics" else "")
    return logo(ours) if ours else f"https://github.com/{skill['owner']}.png?size=80"


# ---- What a skill can change ----

# Read from the skill's own description, the weightiest first. Nothing is said when the description doesn't.
_DOES = r"(?:updat(?:e|es|ing)|edit(?:s|ing)?|manag(?:e|es|ing)|modify(?:ing)?|delet(?:e|es|ing)|deploy(?:s|ing)?|configur(?:e|es|ing)|provision(?:s|ing)?|import(?:s|ing)?)"
_RECORDS = (
    "issues|pull requests|tasks|contacts|campaigns|deals|records|documents|pages|databases|bases|designs|orders|invoices|tickets|boards|audiences|experiments"
)
_THINGS = f"{_RECORDS}|deployments|domains|projects|sites|apps|infrastructure|repositories|customers|products|assets|clusters"
_CHANGES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bpayroll\b[^.;:]{0,40}\bchanges\b|\brun(?:s|ning)? payroll\b", re.I), "change payroll"),
    (re.compile(r"\bbuy\b", re.I), "spend money"),
    (re.compile(r"\b(?:schedul|publish)(?:e|es|ing)? (?:\w+ ){0,2}posts\b", re.I), "publish posts"),
    (re.compile(r"\bsend(?:s|ing)? (?:and receive )?(?:\w+ )?e?mails?\b", re.I), "send email"),
)
# "Create an app" is often new code on this computer, so creating only counts for things that live in an account.
_CHANGES_THINGS = re.compile(rf"\b{_DOES}\b[^.;:]{{0,50}}?\b({_THINGS})\b|\bcreat(?:e|es|ing)\b[^.;:]{{0,20}}?\b({_RECORDS})\b", re.I)


def can_change(skill: dict[str, Any]) -> str:
    """What a skill can do besides reading, such as "change payroll". Empty when its description doesn't say."""
    about = skill["about"]
    for words, does in _CHANGES:
        if words.search(about):
            return does
    found = _CHANGES_THINGS.search(about)
    return f"change your {(found[1] or found[2]).lower()}" if found else ""


# ---- What fits this founder ----

OFFICIAL, ANTHROPIC = "claude-plugins-official", "anthropic-agent-skills"
FOR_APPS = {
    "github": "github", "stripe": "stripe", "slack": "slack", "notion": "notion", "linear": "linear", "jira": "atlassian", "sentry": "sentry",
    "vercel": "vercel", "hubspot": "hubspot-sales", "intercom": "intercom", "posthog": "posthog", "airtable": "airtable",
}
# Apps that are mostly for one job. The others come up for everyone who linked them.
ONLY_FOR = {"engineer": {"github", "linear", "jira", "sentry", "vercel"}, "gtm": {"hubspot", "intercom"}}
FOR_ROLES: dict[str, list[tuple[str, str]]] = {
    "ceo": [
        ("document-skills", "Makes Word, Excel, PowerPoint and PDF files"),
        ("intuit-quickbooks", "Cash flow and profit from your books"),
        ("carta-cap-table", "Answers questions about your cap table"),
        ("legalzoom", "First help with contracts and legal questions"),
        ("circleback", "Finds what was said in your meetings"),
    ],
    "engineer": [
        ("code-review", "Reviews pull requests with several agents"),
        ("feature-dev", "Takes a feature from plan to code"),
        ("security-guidance", "Warns about unsafe code as it is written"),
        ("context7", "Looks up current docs for your libraries"),
        ("playwright", "Tests your app in a real browser"),
        ("frontend-design", "Builds interfaces that don't look generic"),
    ],
    "gtm": [
        ("clay", "Builds and enriches lead lists"),
        ("canva", "Makes and edits your marketing designs"),
        ("apollo", "Finds prospects and sets up outreach"),
        ("postiz", "Schedules your social posts"),
        ("document-skills", "Makes decks, one-pagers and spreadsheets"),
    ],
}
FOR_BUSINESS = {
    "ecommerce": ("shopify-ai-toolkit", "Works with your Shopify store"),
    "ai": ("langfuse", "Traces and tests your AI calls"),
}
FOR_AGENTS = {"ceo": ("claude", "Runs Fix with AI and every skill here"), "engineer": ("codex", "A second opinion next to Claude Code"), "gtm": ("claude", "Runs every skill here")}
MOST = 9


def for_you(role: str, business: str | None, linked: list[str], everything: list[dict[str, Any]], stack: set[str]) -> list[dict[str, str]]:
    """What to look at first, each with the reason. Nothing that is in the stack already."""
    have = {s["id"] for s in everything}
    out: dict[str, str] = {}

    def add(name: str, why: str) -> None:
        full = next((f"{name}@{c}" for c in (OFFICIAL, ANTHROPIC) if f"{name}@{c}" in have), None)
        if full and full not in stack:
            out.setdefault(full, why)

    agent, why = FOR_AGENTS[role]
    if agent not in stack:
        out[agent] = why
    other = {app for who, apps in ONLY_FOR.items() if who != role for app in apps}
    for app in linked:
        if app in FOR_APPS and app not in other:
            add(FOR_APPS[app], "Works with an app you linked")
    if business in FOR_BUSINESS:
        add(*FOR_BUSINESS[business])
    for name, why in FOR_ROLES[role]:
        add(name, why)
    return [{"id": i, "why": w} for i, w in list(out.items())[:MOST]]
