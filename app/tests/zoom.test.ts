import assert from "node:assert/strict";
import { test } from "node:test";
import { kept, LEVELS, stepOf, stepped } from "../src/lib/zoom.ts";

test("zoom goes up and down through its levels, stops at the ends, and back to the usual size", () => {
  const up = [1];
  while (stepped(up.at(-1)!, "in") !== up.at(-1)) up.push(stepped(up.at(-1)!, "in"));
  assert.deepEqual(up, [1, 1.1, 1.25, 1.5, 1.75, 2]);
  assert.deepEqual([stepped(1, "out"), stepped(0.8, "out"), stepped(1.75, "reset"), stepped(1.3, "in"), stepped(1.3, "out")], [0.9, 0.8, 1, 1.5, 1.25]);
});

test("the level is there the next time, and nonsense isn't", () => {
  for (const level of LEVELS) assert.equal(kept(String(level)), level);
  for (const saved of [null, "", "0", "9", "NaN", "1.3"]) assert.equal(kept(saved), 1);
});

test("the keys are the usual ones, and nothing else", () => {
  const key = (k: string, held: Partial<KeyboardEvent> = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, ...held });
  const cmd = { metaKey: true };
  assert.deepEqual(["=", "+", "-", "_", "0"].map((k) => stepOf(key(k, cmd), true)), ["in", "in", "out", "out", "reset"]);
  assert.equal(stepOf(key("=", { ctrlKey: true }), false), "in");
  for (const e of [key("="), key("k", cmd), key("1", cmd), key("=", { ...cmd, altKey: true }), key("=", { ctrlKey: true })]) assert.equal(stepOf(e, true), null);
  assert.equal(stepOf(key("=", cmd), false), null);
});
