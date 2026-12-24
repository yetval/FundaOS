import assert from "node:assert/strict";
import { test } from "node:test";
import { uptimeText, watchedBriefly } from "../src/lib/uptime.ts";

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
