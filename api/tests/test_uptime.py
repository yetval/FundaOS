"""Looking at sites that misbehave. A small server on this computer plays them."""

import asyncio
import http.server
import threading
import time

import pytest

from app.config import get_settings
from app.db import SessionLocal
from app.models import Check, Incident, Monitor, utcnow
from app.services import uptime
from sqlalchemy import delete, func, select

from .conftest import AUTH


class Site(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    seen: list[str] = []

    def log_message(self, *_):
        pass

    def answer(self, status, **headers):
        self.send_response(status)
        for name, value in {"Content_Length": "0", **headers}.items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()

    def do_GET(self):
        self.seen.append(self.path)
        try:
            if self.path == "/drip":  # answers, and never stops
                self.answer(200, Content_Length="1000000")
                for _ in range(100):
                    self.wfile.write(b".")
                    time.sleep(0.1)
            elif self.path == "/slow":  # says something every now and then, but never the whole first line
                for _ in range(100):
                    self.wfile.write(b"H")
                    time.sleep(0.1)
            elif self.path == "/huge":
                self.answer(200, Content_Length=str(10**9))
                for _ in range(1000):
                    self.wfile.write(b"x" * 10**6)
                self.seen.append("all of it")
            elif self.path == "/once" and self.seen.count("/once") == 1:
                self.answer(503)
            elif self.path == "/down":
                self.answer(500)
            elif self.path == "/loop":
                self.answer(302, Location="/loop")
            elif self.path == "/moved":
                self.answer(301, Location="/ok")
            elif self.path == "/inside":
                self.answer(302, Location=f"http://127.0.0.1:{self.server.server_address[1]}/secret")
            else:
                self.answer(200)
        except OSError:
            pass


@pytest.fixture
def site(monkeypatch):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
    Site.seen.clear()
    monkeypatch.setattr(uptime, "AGAIN_SECONDS", 0)
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()
    server.server_close()


async def test_a_site_that_never_stops_sending_is_up_and_costs_nothing(site, monkeypatch):
    began = time.monotonic()
    assert (await uptime.probe(f"{site}/drip"))[:2] == (True, 200)
    assert (await uptime.probe(f"{site}/huge"))[:2] == (True, 200)
    assert time.monotonic() - began < 5 and "all of it" not in Site.seen
    # Each byte is in time, but the whole look isn't.
    monkeypatch.setattr(uptime, "TIMEOUT", 1.0)
    ok, status, _, why = await uptime.probe(f"{site}/slow")
    assert (ok, status, why) == (False, None, "No answer in 1 seconds")


async def test_redirects_are_followed_but_not_from_the_internet_into_this_network(site, monkeypatch):
    assert (await uptime.probe(f"{site}/moved"))[:2] == (True, 200)
    ok, status, _, why = await uptime.probe(f"{site}/loop")
    assert not ok and status is None and why == "It keeps sending visitors on to another address"
    # Typed by the founder: their own network is fine, wherever it goes from there.
    assert (await uptime.probe(f"{site.replace('127.0.0.1', 'localhost')}/inside"))[:2] == (True, 200) and "/secret" in Site.seen

    # The same, as if localhost were a site on the internet.
    Site.seen.clear()
    real = uptime._at_home

    async def at_home(host):
        return host != "localhost" and await real(host)

    monkeypatch.setattr(uptime, "_at_home", at_home)
    assert (await uptime.probe(f"{site.replace('127.0.0.1', 'localhost')}/inside"))[:2] == (True, 302)  # it did answer
    assert Site.seen == ["/inside"]


@pytest.mark.parametrize("host,inside", [("127.0.0.1", True), ("10.0.0.4", True), ("192.168.1.1", True), ("169.254.169.254", True), ("::1", True), ("fe80::1", True), ("0.0.0.0", True), ("1.1.1.1", False), ("2606:4700::1111", False)])
async def test_what_counts_as_this_network(host, inside):
    assert await uptime._at_home(host) is inside


async def _watch(url: str) -> int:
    async with SessionLocal() as db:
        m = Monitor(user_id="founder", name=url.rsplit("/", 1)[-1], url=url)
        db.add(m)
        await db.commit()
        return m.id


@pytest.fixture
async def watched(client):
    """Only the sites of one test, so the sample ones stay as they are."""
    client.get("/me", headers=AUTH)
    ids: list[int] = []

    async def add(url):
        ids.append(await _watch(url))
        return ids[-1]

    yield add
    async with SessionLocal() as db:
        for table in (Check, Incident):
            await db.execute(delete(table).where(table.monitor_id.in_(ids)))
        await db.execute(delete(Monitor).where(Monitor.id.in_(ids)))
        await db.commit()


async def _incidents(id: int) -> int:
    async with SessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(Incident).where(Incident.monitor_id == id))).scalar_one()


async def test_one_lost_answer_is_not_an_outage(site, watched):
    blip, down = await watched(f"{site}/once"), await watched(f"{site}/down")
    async with SessionLocal() as db:
        await uptime.run_all_checks(db)
        assert (await db.get(Monitor, blip)).last_status == "up" and (await db.get(Monitor, down)).last_status == "down"
        assert Site.seen.count("/down") == 2
        await uptime.run_all_checks(db)  # known to be down, so one look is enough
        assert Site.seen.count("/down") == 3
    assert await _incidents(blip) == 0 and await _incidents(down) == 1


async def test_one_stuck_site_doesnt_keep_the_others_waiting(site, watched, monkeypatch):
    monkeypatch.setattr(uptime, "TIMEOUT", 1.0)
    slow = [await watched(f"{site}/slow") for _ in range(4)]
    fine = await watched(f"{site}/ok")
    began = time.monotonic()
    async with SessionLocal() as db:
        await uptime.run_all_checks(db)
        assert time.monotonic() - began < 5  # one after the other they would take eight seconds
        assert (await db.get(Monitor, fine)).last_status == "up"
        assert (await db.get(Monitor, slow[0])).last_status == "down"


async def test_a_site_removed_while_it_is_looked_at_leaves_nothing_behind(site, watched, monkeypatch):
    id = await watched(f"{site}/ok")

    async def removed_meanwhile(url):
        async with SessionLocal() as other:
            await other.execute(delete(Monitor).where(Monitor.id == id))
            await other.commit()
        return True, 200, 1, None

    monkeypatch.setattr(uptime, "probe", removed_meanwhile)
    async with SessionLocal() as db:
        await uptime.run_all_checks(db)
        assert not (await db.execute(select(Check).where(Check.monitor_id == id))).first()


def test_adding_a_site_twice_at_once_watches_it_once(client, site):
    import httpx
    from app.main import app

    async def both():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1") as http:
            return await asyncio.gather(*(http.post("/systems/monitors", headers=AUTH, json={"url": f"{site}/twice"}) for _ in range(2)))

    one, two = (a.json() for a in asyncio.run(both()))
    try:
        assert one["id"] == two["id"]
    finally:
        client.delete(f"/systems/monitors/{one['id']}", headers=AUTH)


def test_an_old_look_is_told_apart_from_a_fresh_one():
    from datetime import timedelta

    now = utcnow()
    m = lambda **ago: Monitor(last_checked_at=now - timedelta(**ago) if ago else None)  # noqa: E731
    assert get_settings().uptime_interval_seconds == 60
    assert not uptime.is_stale(m(), now) and not uptime.is_stale(m(minutes=4), now) and uptime.is_stale(m(minutes=6), now)
