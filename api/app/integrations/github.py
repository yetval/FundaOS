from __future__ import annotations

import asyncio
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from ..config import get_settings
from .client import NotConnected, ProviderClient, ProviderError, get_client

MAX_PAGES = 5
ISSUES = 100  # one number for every screen, or one would know an issue that another doesn't


async def _repos(client: ProviderClient, configured: list[str]) -> list[str]:
    if configured:
        return configured[:5]
    repos = await client.get("/user/repos", params={"sort": "pushed", "per_page": 3})
    return [r["full_name"] for r in repos or []]


def _into_default(pull: dict[str, Any]) -> bool:
    """Whether it was merged into the branch the product is built from. One merged into develop, or into another pull request, isn't out."""
    base = pull.get("base") or {}
    default = (base.get("repo") or {}).get("default_branch")
    return not default or base.get("ref") == default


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
            if p.get("merged_at") and p["merged_at"] >= since.isoformat() and _into_default(p)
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
            "by": (i.get("user") or {}).get("login"),
            "url": i["html_url"],
            "updated_at": i["updated_at"],
        }
        for i in (result or {}).get("items", [])
    ]


def _assignees(issue: dict[str, Any]) -> list[str]:
    people = issue.get("assignees") or [issue.get("assignee")]
    return [p["login"] for p in people if p and p.get("login")]


async def open_issues(user_id: str, repos: list[str], limit: int = ISSUES) -> list[dict[str, Any]]:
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
                "assignee": next(iter(_assignees(i)), None),
                "assignees": _assignees(i),
                "comments": i.get("comments") or 0,
                "created_at": i["created_at"],
                "url": i["html_url"],
            }
            for i in found
        ]
    return sorted(out, key=lambda i: i["created_at"], reverse=True)[:limit]


async def my_login(user_id: str) -> str | None:
    """Who the founder is on GitHub, or None when it doesn't say. Being assigned yourself is no reason to stop."""
    if get_settings().demo_mode:
        return None
    try:
        return (await (await get_client(user_id, "github")).get("/user") or {}).get("login")
    except (NotConnected, ProviderError):
        return None


def _names(number: int, text: str | None) -> bool:
    """Whether a branch is named after this issue: fix/151 is, and v1.151 or 1510 isn't."""
    return re.search(rf"(?<![0-9A-Za-z.]){number}(?![0-9A-Za-z.])", text or "") is not None


async def issue_now(user_id: str, repo: str, number: int) -> dict[str, Any]:
    """Who is on one issue at this moment: its state, everyone assigned, and the pull requests and branches that name it. Only reads."""
    if get_settings().demo_mode:
        from .demo import demo_github_issues

        found = next((i for i in demo_github_issues() if (i["repo"], i["number"]) == (repo, number)), None)
        return {"state": "open", "closed_at": None, "assignees": (found or {}).get("assignees", []), "pull_requests": [], "branches": []}
    client = await get_client(user_id, "github")

    async def pages(path: str, params: dict[str, Any]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for page in range(1, MAX_PAGES + 1):
            rows = await client.get(path, params={**params, "per_page": 100, "page": page}) or []
            out += rows
            if len(rows) < 100:
                break
        return out

    issue, pulls, branches = await asyncio.gather(
        client.get(f"/repos/{repo}/issues/{number}"),
        pages(f"/repos/{repo}/pulls", {"state": "open"}),
        pages(f"/repos/{repo}/branches", {}),
    )
    mention = re.compile(rf"(?<![\w/-])(?:{re.escape(repo)})?#{number}(?!\d)|/issues/{number}(?!\d)", re.I)
    on_it = [p for p in pulls if _names(number, p["head"]["ref"]) or mention.search(f"{p['title']}\n{p.get('body') or ''}")]
    theirs = {p["head"]["ref"] for p in on_it}
    return {
        "state": issue["state"],
        "closed_at": issue.get("closed_at"),
        "assignees": _assignees(issue),
        "pull_requests": [{"number": p["number"], "title": p["title"], "by": (p.get("user") or {}).get("login"), "url": p["html_url"]} for p in on_it][:3],
        "branches": [b["name"] for b in branches if b["name"] not in theirs and _names(number, b["name"])][:3],
    }


# Whether a report and an issue are about the same thing, by the words people use. It only ever suggests: the founder is
# asked before anything depends on it. app/src/lib/day.ts has the same rules, and tests/issue_matches.json checks both.
TROUBLES = {
    "timeout": r"tim(?:e|es|ed|ing)[ -]?outs?|never (?:finish|end|complete)(?:e?s|e?d)?",
    "crash": r"crash(?:es|ed|ing)?",
    "slow": r"slow(?:ly|er|ness)?|lag(?:s|gy|ging)?|takes (?:\w+ )?(?:\d+ ?s|seconds|minutes|forever|ages)",
    "lost": r"missing|lost|los(?:es|ing)|disappear(?:s|ed|ing)?|vanish(?:es|ed)?|blank|empty|cleared",
    "wrong": r"wrong|incorrect(?:ly)?",
    "twice": r"twice|duplicat(?:e|es|ed|ing)|doubled?",
    "stuck": r"stuck|hang(?:s|ing)?|fr(?:eezes|eezing|ozen)|spinning",
    "unsent": r"never (?:arriv|c[ao]me?|receiv|got|deliver)\w*|not (?:sent|sending|deliver(?:ed|ing)|arriv(?:ed|ing))|stopped",
    "down": r"down|outage|offline|50[234]s?",
}
_BROKEN = r"fail(?:s|ed|ing|ures?)?|errors?|broken?|breaks?|corrupt(?:ed|s)?|not work(?:ing)?|(?:do|does|did|is|are|ca|wo)n't(?: work)?|cannot|unable"
_TROUBLE = re.compile(r"\b(?:" + "|".join(f"(?P<{name}>{words})" for name, words in {**TROUBLES, "broken": _BROKEN}.items()) + r")\b", re.ASCII)
_WAITING = {"timeout", "slow", "stuck"}  # people say one for another
_ALIKE = [
    (re.compile(r"\b(?:log|sign)(?:s|ged|ging|ing)?[ -]?(?:in|on)\b", re.ASCII), " login "),
    (re.compile(r"\b(?:sign(?:s|ed|ing)?[ -]?up|regist(?:er|ration)\w*)\b", re.ASCII), " signup "),
    (re.compile(r"\b(set|check)(?:s|ting|ing)?[ -](up|out)\b", re.ASCII), r" \1\2 "),
    (re.compile(r"\bdownload", re.ASCII), " export"),
    (re.compile(r"\b(?:billed|billing|invoices?|invoiced)\b", re.ASCII), " bill "),
]
_CODE = re.compile(r"\b(50[0-4])s?\b", re.ASCII)
# What comes after one of these says where or when, and not what.
_WHERE = re.compile(r"\b(?:for|when|on|after|in|over|if|before|since|while|during|at|to)\b", re.ASCII)
_FILLER = frozenset(
    "a an the and or of on in to for from with when while after before over under at by as if but so is are was be been has have it its this that "
    "we our us you your my not no still again very please help urgent hi hey hello re fw fwd issue issues problem problems bug bugs report question "
    "since today yesterday morning week keeps keep getting get gets got can will all any some just now every each app site website only really me were "
    "never load loads look looks show shown everything".split()
)


def _stem(word: str) -> str:
    if len(word) > 3:
        word = re.sub(r"^(.{3,})(?:ing|ed|es)$|^(.{2,}[^s])s$", lambda m: m[1] or m[2], word)
    return re.sub("e$", "", re.sub("y$", "i", word))


def _things(text: str) -> set[str]:
    words = re.findall(r"[^\W_]+", _TROUBLE.sub(" ", text))
    return {_stem(w) for w in words if len(w) > 1 and w not in _FILLER and not w.isdigit()}


def _about(text: str | None) -> tuple[set[str], set[str], str | None]:
    """What a sentence is about, where or when it happens, and what is wrong."""
    plain = re.sub("[\u2018\u2019`\u00b4]", "'", (text or "").lower())
    found = [m.lastgroup for m in _TROUBLE.finditer(plain)]
    trouble = next((t for t in found if t != "broken"), found[0] if found else None)
    codes = set(_CODE.findall(plain))
    for pattern, word in _ALIKE:
        plain = pattern.sub(word, plain)
    cut = _WHERE.search(plain)
    what, where = (_things(plain[: cut.start()]), _things(plain[cut.end() :])) if cut else (_things(plain), set())
    if not what:
        what, where = where, set()
    return what | codes, where - what, trouble


def _same(a: tuple[set[str], set[str], str | None], b: tuple[set[str], set[str], str | None]) -> int:
    """How many things two sentences share when they are about the same problem, or 0."""
    (what, where, trouble), (their_what, their_where, their_trouble) = a, b
    mine, theirs = what | where, their_what | their_where
    both = len(mine & theirs)
    if trouble is None or their_trouble is None:  # nothing is wrong, so nearly every word has to agree
        return both if trouble == their_trouble and both >= 3 and both > 2 * len(mine - theirs) else 0
    if trouble != their_trouble and "broken" not in (trouble, their_trouble) and not {trouble, their_trouble} <= _WAITING:
        return 0
    if where and their_where and not where & theirs and not their_where & mine:
        return 0  # Safari only, and the EU server
    if both < 2 or len(what & their_what) < min(2, len(what)):
        return 0
    only, only_theirs, apart = what - theirs, their_what - mine, where - theirs
    if only and only_theirs:  # the CSV and the PDF
        return 0
    return both if 2 * len(only) <= both and 2 * len(only_theirs) <= both and 2 * len(apart) < both + (both > 2) else 0


SENTENCES = 8
READ = 4000  # characters. What is broken is said near the top


def matching(subject: str | None, body: str | None, titles: list[str | None]) -> dict[int, int]:
    """Which titles look like what an email is about, by their place in the list, with how much they share."""
    reports = [_about(t) for t in [subject, *re.findall(r"[^.!?\n]+", (body or "")[:READ])[:SENTENCES]]]
    scores = {n: max(_same(r, theirs) for r in reports) for n, theirs in enumerate(map(_about, titles))}
    return {n: score for n, score in scores.items() if score}


def matching_issues(subject: str | None, issues: list[dict[str, Any]], limit: int = 3, body: str | None = None) -> list[dict[str, Any]]:
    """The issues that look like what an email is about. Ones someone is on come first."""
    found = matching(subject, body, [i["title"] for i in issues])
    return [issues[n] for n in sorted(found, key=lambda n: (not issues[n].get("assignee"), -found[n], n))[:limit]]
