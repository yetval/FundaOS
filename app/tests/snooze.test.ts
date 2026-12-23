import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldValue, readField, snoozeOptions, whenLabel } from "../src/lib/snooze.ts";

process.env.TZ = "America/New_York";
const pick = (now: Date) => Object.fromEntries(snoozeOptions(now).map((o) => [o.label, fieldValue(o.at)]));

test("snooze times are in the founder's own time", () => {
  assert.deepEqual(pick(new Date(2026, 11, 22, 9, 10)), {
    "Later today": "2026-12-22T12:30",
    "Tomorrow morning": "2026-12-23T08:00",
    "Next week": "2026-12-28T08:00",
  });
});

test("late in the day there is no later today, and before dawn it waits for the morning", () => {
  assert.deepEqual(Object.keys(pick(new Date(2026, 11, 22, 19, 30))), ["Tomorrow morning", "Next week"]);
  assert.equal(pick(new Date(2026, 11, 22, 1, 0))["Later today"], "2026-12-22T08:00");
});

test("next week is always the Monday ahead, even on a Monday or a Sunday", () => {
  assert.equal(pick(new Date(2026, 11, 28, 9))["Next week"], "2027-01-04T08:00");
  assert.equal(pick(new Date(2026, 11, 27, 9))["Next week"], "2026-12-28T08:00");
});

test("8:00 stays 8:00 when the clocks change overnight", () => {
  const before = new Date(2027, 2, 13, 12); // clocks go forward on March 14
  const at = snoozeOptions(before).find((o) => o.label === "Tomorrow morning")!.at;
  assert.equal(at.getHours(), 8);
  assert.equal(at.toISOString(), "2027-03-14T12:00:00.000Z");
});

test("a chosen date has to be ahead and real", () => {
  const now = new Date(2026, 11, 22, 9);
  assert.equal(readField("2026-12-24T07:15", now).getHours(), 7);
  assert.throws(() => readField("", now), /Choose a date/);
  assert.throws(() => readField("2026-12-22T08:59", now), /still ahead/);
  assert.throws(() => readField("20261-12-22T08:59", now), /Choose/);
});

test("times read the way people say them", () => {
  const now = new Date(2026, 11, 22, 9);
  assert.match(whenLabel(new Date(2026, 11, 22, 16, 30), now), /^today 4:30/);
  assert.match(whenLabel(new Date(2026, 11, 23, 8), now), /^tomorrow 8:00/);
  assert.match(whenLabel(new Date(2027, 0, 4, 8), now), /2027/);
});
