import assert from "node:assert/strict";
import { test } from "node:test";
import { beforeQuitting, heldBack, keepsMenu, mayReload, onTheWay, running } from "../src/lib/quit.ts";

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

test("the question before quitting names who a held reply is for", () => {
  assert.equal(heldBack(["Priya"]), "Your reply to Priya hasn't gone out yet.");
  assert.equal(heldBack(["Priya", "Dana", "Tom"]), "Your replies to Priya, Dana and Tom haven't gone out yet.");
});

test("a reply that is on its way isn't called one that can be taken back", () => {
  assert.equal(onTheWay(["Priya"]), "Your reply to Priya is being sent right now.");
  assert.equal(onTheWay(["Priya", "Dana"]), "Your replies to Priya and Dana are being sent right now.");
});

test("opening another company asks nothing when no reply is held", async () => {
  beforeQuitting({ held: () => [], going: () => [], send: async () => true, drop: () => true, pause: () => undefined, resume: () => undefined }, () => () => undefined);
  assert.equal(await mayReload(), true);
});
