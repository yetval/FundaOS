import assert from "node:assert/strict";
import { test } from "node:test";
import { fits } from "../src/workspace/boards.ts";
import * as n from "../src/workspace/numbers.ts";

const number = (points: n.Point[], unit: n.Unit = "") => ({ id: "a", name: "Orders", unit, goal: null, points });

test("values are read the way people type them", () => {
  for (const [typed, value] of [["1,240", 1240], ["$12k", 12000], ["-5", -5], ["−3", -3], ["42%", 42], ["€9.50", 9.5], ["", null]] as const) {
    assert.equal(n.parseValue(typed, "Orders"), value);
  }
  for (const typed of ["lots", "--5", "1.2.3", "9999999999999999"]) assert.throws(() => n.parseValue(typed, "Orders"));
});

test("values stay in date order, and a second one on a day corrects the first", () => {
  let points: n.Point[] = [];
  for (const [d, v] of [["2026-12-15", 10], ["2026-12-01", 4], ["2026-12-15", 12]] as const) points = n.addPoint(points, d, v);
  assert.deepEqual(points, [["2026-12-01", 4], ["2026-12-15", 12]]);
});

test("the change is since the entry before, in the number's own unit", () => {
  assert.equal(n.change(number([])), null);
  assert.equal(n.change(number([["2026-12-01", 4]])), null);
  assert.deepEqual(n.change(number([["2026-12-01", 100], ["2026-12-08", 125]], "$")), { text: "+$25 (+25%)", since: "2026-12-01" });
  assert.equal(n.change(number([["2026-12-01", 40], ["2026-12-08", 38]], "%"))?.text, "−2 pts");
  assert.equal(n.change(number([["2026-12-01", 0], ["2026-12-08", 3]]))?.text, "+3");
  assert.equal(n.change(number([["2026-12-01", 3], ["2026-12-08", 3]]))?.text, "No change");
});

test("a flat or single-point trend still has a place to be drawn", () => {
  assert.deepEqual(n.trend([["2026-12-01", 3]]), [[50, 50]]);
  assert.deepEqual(n.trend([["2026-12-01", 3], ["2026-12-08", 3]]), [[0, 50], [100, 50]]);
});

test("old values are dropped, never the newest, when a panel gets too big to save", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({
    ...number(Array.from({ length: 260 }, (_, j): n.Point => [n.today(new Date(2020, 0, 1 + j * 7)), 123456.78 + j])),
    id: String(i),
  }));
  const kept = n.trim(many);
  assert.ok(fits({ numbers: kept }));
  assert.equal(kept.length, 12);
  for (const x of kept) assert.deepEqual(x.points.at(-1), many[0].points.at(-1));
  assert.deepEqual(n.trim(many.slice(0, 1)), many.slice(0, 1));
});

test("saved content that isn't a number is left out", () => {
  assert.deepEqual(n.readNumbers({}), []);
  assert.deepEqual(n.readNumbers({ numbers: [null, { id: "a", name: "Orders", unit: "?", points: [["2026-12-01", "x"], ["2026-12-02", 2]] }] }), [
    number([["2026-12-02", 2]]),
  ]);
});
