import os
import tempfile

_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ.update(
    {
        "DATABASE_URL": f"sqlite+aiosqlite:///{_db.name}",
        "DEMO_MODE": "true",
        "RUN_WORKER": "false",
        "AUTH_MODE": "dev",
        "DEV_TOKEN": "test-token",
        "ANTHROPIC_API_KEY": "",
        "NANGO_HOST": "",
        "STRIPE_API_KEY": "",
        "GITHUB_TOKEN": "",
    }
)
os.environ.pop("ANTHROPIC_API_KEY", None)

import pytest
from fastapi.testclient import TestClient

from app.main import app

AUTH = {"Authorization": "Bearer test-token"}


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c
