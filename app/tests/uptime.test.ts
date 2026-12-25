import assert from "node:assert/strict";
import { test } from "node:test";
import { downFirst, notCheckedSince, statusNow, uptimeText, watchedBriefly } from "../src/lib/uptime.ts";
import { clock } from "../src/lib/format.ts";

test("uptime says how long somebody was looking when that wasn't the whole day", () => {
  const text = (uptime_24h: number | null, watched_24h_minutes?: number) => uptimeText({ uptime_24h, watched_24h_minutes });
  assert.equal(text(99.51, 1440), "99.51% in 24 h");
  assert.equal(text(100, 190), "100% in the 3 h watched");
  assert.equal(text(100, 40), "100% in the 40 min watched");
  assert.equal(text(100, 4), null);
  assert.equal(text(null, 0), null);
  assert.equal(text(100), "100% in 24 h"); // an older server
  assert.equal(watchedBriefly({ uptime_24h: null, watched_24h_minutes: 0 }), false);
});

test("a site nobody has looked at for a while says since when, and never that it is up", () => {
  const now = new Date(2026, 11, 25, 12, 0);
  const said = (at: Date | null, stale?: boolean) => notCheckedSince({ stale, last_checked_at: at && at.toISOString() }, now);
  assert.equal(said(new Date(2026, 11, 25, 10, 42), true), `Not checked since ${clock(new Date(2026, 11, 25, 10, 42))}`);
  assert.equal(said(new Date(2026, 11, 24, 22, 5), true), `Not checked since yesterday ${clock(new Date(2026, 11, 24, 22, 5))}`);
  assert.equal(said(new Date(2026, 11, 2, 9, 0), true), "Not checked since Dec 2");
  assert.equal(said(new Date(2026, 11, 25, 11, 59), false), null);
  assert.equal(said(new Date(2026, 11, 25, 11, 59)), null); // an older server
  assert.equal(said(null, true), null);
});

test("a site that was down when nobody looked any more isn't said to be down now", () => {
  const sites = [{ status: "up" as const }, { status: "down" as const, stale: true }, { status: "down" as const }];
  assert.deepEqual(downFirst(sites).map(statusNow), ["down", "unknown", "up"]);
});
