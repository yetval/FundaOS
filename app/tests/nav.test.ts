import assert from "node:assert/strict";
import { test } from "node:test";
import { navFor, PAGES, shortcutTarget } from "../src/lib/nav.ts";

test("number shortcuts follow the order of the top bar", () => {
  assert.deepEqual(["1", "2", "3", "4", "5", "6", "7", "8", ","].map((k) => shortcutTarget(k)), ["/", "/inbox", "/systems", "/updates", "/runway", "/raise", "/media", "/market", "/settings"]);
  for (const key of ["0", "9", "k", "Enter"]) assert.equal(shortcutTarget(key), null);
});

test("each role has its own top bar, and its shortcuts follow it", () => {
  assert.equal(shortcutTarget("3", "gtm"), "/media");
  assert.equal(shortcutTarget("4", "engineer"), "/models");
  assert.equal(shortcutTarget("5", "engineer"), "/market");
  assert.equal(shortcutTarget("6", "engineer"), null);
  for (const role of ["ceo", "engineer", "gtm"] as const) {
    assert.equal(navFor(role)[0].to, "/");
    assert.ok(navFor(role).every((p) => PAGES.includes(p)));
  }
});
