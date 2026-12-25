import assert from "node:assert/strict";
import { test } from "node:test";
import { aroundNow } from "../src/lib/meetings.ts";
import { downFirst } from "../src/lib/uptime.ts";

test("what is over is apart from what is on or still to come", () => {
  const at = (h: number) => new Date(2026, 11, 25, h).toISOString();
  const day = [{ id: "standup", start: at(9), end: at(10) }, { id: "no end", start: at(10) }, { id: "on now", start: at(11), end: at(13) }, { id: "later", start: at(15), end: null }];
  const { earlier, ahead } = aroundNow(day, new Date(2026, 11, 25, 12));
  assert.deepEqual([earlier.map((m) => m.id), ahead.map((m) => m.id)], [["standup", "no end"], ["on now", "later"]]);
  assert.deepEqual(aroundNow([], new Date()), { earlier: [], ahead: [] });
});

test("a site that is down comes first, and the others keep their order", () => {
  const sites = (["up", "unknown", "up", "down", "down"] as const).map((status, id) => ({ id, status }));
  assert.deepEqual(downFirst(sites).map((s) => s.id), [3, 4, 1, 0, 2]);
  assert.equal(sites[0].id, 0); // the list itself is left as it was
});
