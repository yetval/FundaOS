import assert from "node:assert/strict";
import { test } from "node:test";
import { heldBack, running } from "../src/lib/quit.ts";

test("the question before quitting says how many terminals it stops", () => {
  assert.equal(running(1), "A terminal is still working. Quitting stops it.");
  assert.equal(running(3), "3 terminals are still working. Quitting stops them.");
});

test("the question before quitting names who a held reply is for", () => {
  assert.equal(heldBack(["Priya"]), "Your reply to Priya hasn't gone out yet.");
  assert.equal(heldBack(["Priya", "Dana", "Tom"]), "Your replies to Priya, Dana and Tom haven't gone out yet.");
});
