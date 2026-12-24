"""Which skills work with any coding agent, and not only with Claude Code.

Only `python -m app.market` uses this. It looks into every plugin's repository, at the commit the catalog names, and
writes app/src/workspace/skills.json. The app builds its commands from that file, which people read before it ships,
and never from what a server sends.

A plugin goes on the list when all of it is Agent Skills (https://agentskills.io): folders with a SKILL.md. One that
also brings hooks, commands, agents or MCP servers would arrive half, so it stays with Claude Code.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import httpx

REPO = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9][A-Za-z0-9._-]{0,99}")
FOLDER = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._-]*(?:/[A-Za-z0-9_][A-Za-z0-9._-]*)*")
SKILL = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
SHA = re.compile(r"[0-9a-f]{40}")

# What only Claude Code knows how to use, as folders, as files, and as keys in a manifest.
FOLDERS = {"hooks", "commands", "agents", "output-styles", "bin", "monitors", "themes", "workflows"}
FILES = {".mcp.json", ".lsp.json", "settings.json"}
KEYS = ("mcpServers", "lspServers", "hooks", "commands", "agents", "outputStyles", "monitors", "themes", "workflows", "dependencies")
# Text in a SKILL.md that only Claude Code understands: its variables, arguments, output of commands, MCP tool names,
# its own program and folder. Also a path that leaves the skills folder, which isn't there after installing.
ONLY_CLAUDE = re.compile(
    r"\$\{?CLAUDE_|\$\{?ARGUMENTS\b|(?:^|\s)!`|\bmcp__|\bclaude (?:-p|plugin|mcp)\b|~/\.claude/(?!skills)|\.\./\.\./|^(?:context|hooks|agent)\s*:", re.M
)

# Plain skills that are about Claude Code itself, or run it. Found by reading them.
NOT_ELSEWHERE = {"academy-guide", "claude-code-setup", "example-skills", "project-artifact", "receipts", "session-report", "skill-creator"}


def _git(folder: str, *args: str, given: str | None = None) -> bytes:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    done = subprocess.run(["git", "-C", folder, "-c", "credential.helper=", *args], input=given and given.encode(), capture_output=True, env=env, timeout=300)
    if done.returncode:
        raise OSError(done.stderr.decode(errors="replace")[-200:])
    return done.stdout


class Repo:
    """The list of files at one commit, and the few that are read. Nothing is checked out, and nothing runs."""

    def __init__(self, name: str, commit: str):
        self._temp = tempfile.TemporaryDirectory()
        self._dir = self._temp.name
        _git(self._dir, "init", "-q")
        _git(self._dir, "remote", "add", "origin", f"https://github.com/{name}.git")
        _git(self._dir, "fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", commit)
        self.commit = _git(self._dir, "rev-parse", "FETCH_HEAD").decode().strip()
        lines = _git(self._dir, "ls-tree", "-r", "-z", "FETCH_HEAD").decode(errors="replace").split("\0")
        # Links are left out: a skill that is a link has its files somewhere else.
        self.files = {path: info.split()[2] for info, _, path in (line.partition("\t") for line in lines if line) if info.startswith("100")}

    def read(self, paths: list[str]) -> dict[str, str]:
        wanted = [p for p in paths if p in self.files]
        if not wanted:
            return {}
        ids = "\n".join(sorted({self.files[p] for p in wanted})) + "\n"
        _git(self._dir, "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--stdin", "origin", given=ids)
        return {p: _git(self._dir, "cat-file", "blob", self.files[p]).decode(errors="replace") for p in wanted}


def _called_now(name: str) -> str:
    """The name of a repository today. A renamed one is written down by its new name when a skill is installed."""
    answer = httpx.head(f"https://github.com/{name}", follow_redirects=True, timeout=30)
    now = answer.url.path.strip("/")
    if answer.is_error or not REPO.fullmatch(now):
        raise OSError(f"GitHub says {answer.status_code}")
    return now


def _inside(folder: str, path: str) -> str:
    return "/".join(x for x in (*folder.split("/"), *path.split("/")) if x not in ("", "."))


def _name(text: str) -> str:
    """The name at the top of a SKILL.md."""
    head = re.match(r"---\r?\n(.*?)\r?\n---", text, re.S)
    name = re.search(r"^name:\s*[\"']?([^\"'\r\n]+?)[\"']?\s*$", head[1], re.M) if head else None
    return name[1] if name else ""


def skills_in(plugin: dict[str, Any], folder: str, repo: Repo) -> list[str]:
    """The names of the skills when the plugin is nothing else, and [] when any part of it needs Claude Code."""
    start = f"{folder}/" if folder else ""
    here = {p.removeprefix(start) for p in repo.files if p.startswith(start)}
    manifest: dict[str, Any] = {}
    # A plugin the catalog itself describes ("strict": false) has no say over what else is in its folder.
    if plugin.get("strict", True):
        if {p.split("/")[0] for p in here if "/" in p} & FOLDERS or here & FILES:
            return []
        try:
            manifest = json.loads(repo.read([f"{start}.claude-plugin/plugin.json"]).get(f"{start}.claude-plugin/plugin.json", "{}"))
        except ValueError:
            return []
    if any(source.get(key) for source in (plugin, manifest) for key in KEYS):
        return []
    said = [*_list(plugin.get("skills")), *_list(manifest.get("skills"))]
    roots = [_inside("", s) for s in said] or ["skills"]
    found = sorted(p for p in here if p.endswith("SKILL.md") and any(p in (_inside(r, "SKILL.md"),) or re.fullmatch(rf"{re.escape(r)}/[^/]+/SKILL\.md", p) for r in roots))
    if not found and "SKILL.md" in here:
        found = ["SKILL.md"]
    names = []
    for text in repo.read([start + p for p in found]).values():
        name = _name(text)
        if not SKILL.fullmatch(name) or ONLY_CLAUDE.search(text):
            return []
        names.append(name)
    return sorted(names) if len(set(names)) == len(names) else []


def _list(said: Any) -> list[str]:
    return [said] if isinstance(said, str) else [s for s in said if isinstance(s, str)] if isinstance(said, list) else []


def _where(plugin: dict[str, Any], home: str) -> tuple[str, str, str] | None:
    """The repository, commit and folder of a plugin. None for one that isn't on GitHub at a fixed commit."""
    source = plugin.get("source")
    if isinstance(source, str):
        repo, commit, folder = home, "HEAD", source
    elif isinstance(source, dict) and isinstance(source.get("url"), str):
        repo = re.sub(r"^https://github\.com/|(\.git)?/?$", "", source["url"])
        commit, folder = str(source.get("sha")), str(source.get("path") or "")
        if not SHA.fullmatch(commit):
            return None
    else:
        return None
    folder = _inside("", folder)
    return (repo, commit, folder) if REPO.fullmatch(repo) and (not folder or FOLDER.fullmatch(folder)) else None


def check(catalogs: dict[str, tuple[str, dict[str, Any]]]) -> dict[str, dict[str, Any]]:
    """For {catalog: (its repository, what it says)}, every skill that works anywhere and where its files are."""
    places: dict[tuple[str, str], list[tuple[str, dict[str, Any], str]]] = {}
    for catalog, (home, data) in catalogs.items():
        for plugin in data["plugins"]:
            place = _where(plugin, home)
            if place and SKILL.fullmatch(plugin["name"]) and plugin["name"] not in NOT_ELSEWHERE:
                places.setdefault(place[:2], []).append((f"{plugin['name']}@{catalog}", plugin, place[2]))

    def look(place: tuple[str, str]) -> dict[str, dict[str, Any]]:
        out = {}
        try:
            name = _called_now(place[0])
            repo = Repo(name, place[1])
            for full, plugin, folder in places[place]:
                if names := skills_in(plugin, folder, repo):
                    out[full] = {"repo": name, "commit": repo.commit, "folder": folder, "skills": names}
        except (OSError, httpx.HTTPError, subprocess.TimeoutExpired) as exc:
            print(f"{place[0]} left out: {exc}")
        return out

    with ThreadPoolExecutor(8) as pool:
        found = [item for part in pool.map(look, places) for item in part.items()]
    return dict(sorted(found))
