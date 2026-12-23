"""The logos of the apps and AI companies FundaOS works with, each a trademark of its owner.

They come from svgl.app, Simple Icons, and Mercury's and Ramp's own sites. The app and the sign-in pages in the
browser both show these files, sent as data URIs, so nothing is loaded from anyone else's server.
"""

from __future__ import annotations

import base64
from functools import cache
from importlib.resources import files

TYPES = {"svg": "image/svg+xml", "png": "image/png"}


@cache
def logo(name: str) -> str:
    """An image address for one logo, or "" when there is none."""
    for ending, kind in TYPES.items():
        file = files(__name__) / f"{name}.{ending}"
        if file.is_file():
            return f"data:{kind};base64,{base64.b64encode(file.read_bytes()).decode()}"
    return ""
