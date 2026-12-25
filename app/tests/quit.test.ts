import assert from "node:assert/strict";
import { test } from "node:test";
import { running } from "../src/lib/quit.ts";

test("the question before quitting says how many terminals it stops", () => {
  assert.equal(running(1), "A terminal is still working. Quitting stops it.");
  assert.equal(running(3), "3 terminals are still working. Quitting stops them.");
});
