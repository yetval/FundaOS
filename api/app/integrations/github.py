from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

from ..config import get_settings
from .client import ProviderClient, get_client

MAX_PAGES = 5


async def _repos(client: ProviderClient, configured: list[str]) -> list[str]:
    if configured:
        return configured[:5]
    repos = await client.get("/user/repos", params={"sort": "pushed", "per_page": 3})
    return [r["full_name"] for r in repos or []]


async def recent_activity(user_id: str, repos: list[str], days: int = 7) -> dict[str, Any]:
    if get_settings().demo_mode:
        from .demo import demo_github_activity

        return demo_github_activity()
    client = await get_client(user_id, "github")
    since = datetime.now(timezone.utc) - timedelta(days=days)
    out: dict[str, Any] = {"since": since.isoformat(), "repos": []}
    for repo in await _repos(client, repos):
        commits = await client.get(f"/repos/{repo}/commits", params={"since": since.isoformat(), "per_page": 30})
        pulls: list[dict[str, Any]] = []
        for page in range(1, MAX_PAGES + 1):  # they are counted, so stopping at the first page would be a wrong number
            rows = await client.get(
                f"/repos/{repo}/pulls",
                params={"state": "closed", "sort": "updated", "direction": "desc", "per_page": 100, "page": page},
            )
            pulls += rows or []
            if len(rows or []) < 100 or (rows[-1].get("updated_at") or "") < since.isoformat():
                break
        merged = [
            {"number": p["number"], "title": p["title"], "merged_at": p["merged_at"], "url": p["html_url"]}
            for p in pulls
            if p.get("merged_at") and p["merged_at"] >= since.isoformat()
        ]
        out["repos"].append(
            {
                "repo": repo,
                "commits": [
                    {
                        "sha": c["sha"][:7],
                        "message": (c["commit"]["message"] or "").splitlines()[0],
                        "author": (c["commit"].get("author") or {}).get("name"),
                        "date": (c["commit"].get("author") or {}).get("date"),
                        "url": c.get("html_url"),
                    }
                    for c in commits or []
                ],
                "merged_pull_requests": merged,
            }
        )
    return out


async def search_pull_requests(user_id: str, repos: list[str], query: str) -> list[dict[str, Any]]:
    if get_settings().demo_mode:
        from .demo import demo_github_search

        return demo_github_search(query)
    client = await get_client(user_id, "github")
    scope = " ".join(f"repo:{r}" for r in await _repos(client, repos))
    result = await client.get("/search/issues", params={"q": f"{query} is:pr {scope}".strip(), "per_page": 10})
    return [
        {
            "number": i["number"],
            "title": i["title"],
            "state": i["state"],
            "merged": bool((i.get("pull_request") or {}).get("merged_at")),
            "url": i["html_url"],
            "updated_at": i["updated_at"],
        }
        for i in (result or {}).get("items", [])
    ]


async def open_issues(user_id: str, repos: list[str], limit: int = 20) -> list[dict[str, Any]]:
    """Open issues across the repos, newest first. GitHub lists pull requests as issues too, so those are left out."""
    if get_settings().demo_mode:
        from .demo import demo_github_issues

        return demo_github_issues()
    client = await get_client(user_id, "github")
    out = []
    for repo in await _repos(client, repos):
        found: list[dict[str, Any]] = []
        for page in range(1, MAX_PAGES + 1):  # a page can be all pull requests, with the issues behind them
            rows = await client.get(f"/repos/{repo}/issues", params={"state": "open", "sort": "created", "direction": "desc", "per_page": 100, "page": page})
            found += [i for i in rows or [] if "pull_request" not in i]
            if len(rows or []) < 100 or len(found) >= limit:
                break
        out += [
            {
                "repo": repo,
                "number": i["number"],
                "title": i["title"],
                "labels": [label["name"] for label in i.get("labels") or [] if isinstance(label, dict) and label.get("name")],
                "assignee": (i.get("assignee") or {}).get("login"),
                "comments": i.get("comments") or 0,
                "created_at": i["created_at"],
                "url": i["html_url"],
            }
            for i in found
        ]
    return sorted(out, key=lambda i: i["created_at"], reverse=True)[:limit]


# What can be wrong with something, by the words people use for it. The first one in a text is what it is about,
# and BROKEN says nothing about what. app/src/lib/day.ts has the same rules, and tests/issue_matches.json checks both.
TROUBLES = {
    "timeout": r"tim(?:e|es|ed|ing)[ -]?outs?",
    "crash": r"crash(?:es|ed|ing)?",
    "slow": r"slow(?:ly|er|ness)?|lag(?:s|gy|ging)?",
    "lost": r"missing|lost|los(?:es|ing)|disappear(?:s|ed|ing)?|vanish(?:es|ed)?|blank|empty",
    "wrong": r"wrong|incorrect(?:ly)?",
    "twice": r"twice|duplicat(?:e|es|ed|ing)|double",
    "stuck": r"stuck|hang(?:s|ing)?|fr(?:eezes|eezing|ozen)|spinning",
    "down": r"down|outage|offline|50[234]",
}
_BROKEN = r"fail(?:s|ed|ing|ures?)?|errors?|broken?|breaks?|not work(?:ing)?|(?:do|does|did|is|are|ca|wo)n'?t(?: work)?|cannot|unable"
_TROUBLE = re.compile(r"\b(?:" + "|".join(f"(?P<{name}>{words})" for name, words in {**TROUBLES, "broken": _BROKEN}.items()) + r")\b", re.ASCII)
_JOINED = re.compile(r"\b(sign|log|set|check)(?:s|ged|ging|ing)?[ -](up|in|on|off|out)\b", re.ASCII)
_FILLER = frozenset(
    "a an the and or of on in to for from with when while after before over under at by as if but so is are was be been has have it its this that "
    "we our us you your my not no still again very please help urgent hi hey hello re fw fwd issue issues problem problems bug bugs report question "
    "since today yesterday morning week keeps keep getting get gets got can will all any some just now every each app site website".split()
)


def _stem(word: str) -> str:
    if len(word) > 3:
        word = re.sub(r"^(.{3,})(?:ing|ed|es)$|^(.{2,}[^s])s$", lambda m: m[1] or m[2], word)
    return re.sub("e$", "", re.sub("y$", "i", word))


def _about(text: str | None) -> tuple[set[str], str | None]:
    """The things a title is about, and what is wrong with them."""
    plain = re.sub("[\u2018\u2019`\u00b4]", "'", (text or "").lower())
    found = [m.lastgroup for m in _TROUBLE.finditer(plain)]
    trouble = next((t for t in found if t != "broken"), found[0] if found else None)
    words = re.findall(r"[^\W_]+", _JOINED.sub(r"\1\2", _TROUBLE.sub(" ", plain)))
    return {_stem(w) for w in words if len(w) > 1 and w not in _FILLER and not w.isdigit()}, trouble


def matching_issues(subject: str | None, issues: list[dict[str, Any]], limit: int = 3) -> list[dict[str, Any]]:
    """The issues that look like what an email's subject is about. Ones someone is on come first.

    It would rather miss one than send the founder to the wrong place: most of what the subject names has to be in the
    issue's title, at least two things, and the same has to be wrong with them.
    """
    things, trouble = _about(subject)
    scored = []
    for issue in issues:
        theirs, their_trouble = _about(issue["title"])
        both = len(things & theirs)
        if trouble == their_trouble and both >= (2 if trouble else 3) and both > 2 * len(things - theirs):
            scored.append((not issue.get("assignee"), -both, issue))
    return [issue for *_, issue in sorted(scored, key=lambda s: s[:2])[:limit]]
