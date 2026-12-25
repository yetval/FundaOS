import assert from "node:assert/strict";
import { test } from "node:test";
import { downFrom } from "../src/lib/down.ts";
import { due, MINUTES } from "../src/lib/stale.ts";

const minute = 60_000;
const noon = new Date(2026, 11, 25, 12).getTime();
const at = (times: Record<string, number>) => (key: string) => times[key] ?? null;

test("nothing is asked for again before its time, and coming back to the window halves it", () => {
  const times = { meetings: noon - 4 * minute, metrics: noon - 8 * minute, github: noon - 14 * minute };
  const keys = Object.keys(times);
  assert.deepEqual(due(keys, at(times), noon, false), []);
  assert.deepEqual(due(keys, at(times), noon, true).map((d) => d.key), ["metrics"]);
  assert.deepEqual(due(keys, at(times), noon + 2 * minute, false).map((d) => d.key), ["meetings"]);
  // Looking at another window for a moment asks nobody.
  assert.deepEqual(due(Object.keys(MINUTES), () => noon - 2 * minute, noon, true), []);
});

test("on a new day everything from the day before is asked for, and says so when that fails", () => {
  const midnight = new Date(2026, 11, 26).getTime();
  const times = { metrics: midnight - 2 * minute, meetings: midnight - 1 * minute, leads: midnight + 1 };
  assert.deepEqual(due(Object.keys(times), at(times), midnight + minute, false), [
    { key: "metrics", otherDay: true },
    { key: "meetings", otherDay: true },
  ]);
});

test("what never arrived, and what nobody listed, is left to the card itself", () => {
  assert.deepEqual(due(["meetings", "ai"], at({ ai: 0 }), noon, false), []);
  // A clock set back an hour.
  assert.deepEqual(due(["github"], at({ github: noon + 60 * minute }), noon, false).map((d) => d.key), ["github"]);
});

test("what is down is read from the systems, open outages only", () => {
  const incident = { id: 1, monitor_id: 1, monitor: "API", started_at: "2026-12-25T10:00:00Z", resolved_at: null, cause: "HTTP 503", summary: null, minutes_down: 2, watched: true };
  assert.deepEqual(downFrom({ incidents: [incident, { ...incident, id: 2, resolved_at: "2026-12-25T10:05:00Z" }] }), [{ id: 1, name: "API", since: incident.started_at, cause: "HTTP 503" }]);
  assert.equal(downFrom(null), null); // not known yet
});
