import assert from "node:assert/strict";
import { test } from "node:test";
import { keepsMenu, mayReload, running } from "../src/lib/quit.ts";

test("the question before quitting says how many terminals it stops", () => {
  assert.equal(running(1), "A terminal is still working. Quitting stops it.");
  assert.equal(running(3), "3 terminals are still working. Quitting stops them.");
});

test("a reload and what ends with one say what they stop, too", () => {
  assert.equal(running(1, "reload"), "A terminal is still working. Reloading stops it.");
  assert.equal(running(2, "go on"), "2 terminals are still working. This stops them.");
});

test("the system's menu is there for text, and nowhere else", () => {
  const on = (within: string) => ({ closest: (parts: string) => (parts.split(", ").includes(within) ? ({} as Element) : null) });
  assert.ok(keepsMenu(on("input"), "") && keepsMenu(on("textarea"), "") && keepsMenu(on(".selectable"), "") && keepsMenu(on(".xterm"), ""));
  assert.ok(keepsMenu(on("div"), "a selected word"));
  assert.ok(!keepsMenu(on("div"), "") && !keepsMenu(on("button"), " ") && !keepsMenu(null, ""));
});

test("in a browser there is no terminal to ask about", async () => {
  assert.equal(await mayReload(), true);
});
