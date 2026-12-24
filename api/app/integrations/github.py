from __future__ import annotations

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
