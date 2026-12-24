"""Writes both lists again from the catalogs as they are now. Needs git.

- skills.json next to this file: every skill, for when the catalogs can't be reached.
- app/src/workspace/skills.json: the ones that work with any agent. Read what changed in it before you commit it.
"""

import asyncio
import json
from datetime import date
from pathlib import Path

from . import CATALOGS, anywhere, catalogs, read

APP = Path(__file__).parents[3] / "app" / "src" / "workspace"

found = asyncio.run(catalogs())
skills = sorted((s for catalog, data in found.items() for s in read(catalog, data)), key=lambda s: s["id"])
text = json.dumps({"saved": date.today().isoformat(), "skills": skills}, indent=1, ensure_ascii=False)
Path(__file__).with_name("skills.json").write_text(text + "\n", encoding="utf-8")

shown = {s["id"] for s in skills}
free = {i: where for i, where in anywhere.check({c: (CATALOGS[c], data) for c, data in found.items()}).items() if i in shown}
lines = ",\n".join(f" {json.dumps(i)}: {json.dumps(where)}" for i, where in free.items())
(APP / "skills.json").write_text("{\n" + lines + "\n}\n", encoding="utf-8")
print(f"{len(skills)} skills saved, {len(free)} of them work with any agent")
