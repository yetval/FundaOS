"""Writes skills.json again from the catalogs as they are now."""

import asyncio
import json
from datetime import date
from pathlib import Path

from . import _fetch

found = sorted(asyncio.run(_fetch()), key=lambda s: s["id"])
text = json.dumps({"saved": date.today().isoformat(), "skills": found}, indent=1, ensure_ascii=False)
Path(__file__).with_name("skills.json").write_text(text + "\n", encoding="utf-8")
print(f"{len(found)} skills saved")
