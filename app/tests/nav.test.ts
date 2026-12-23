import assert from "node:assert/strict";
import { test } from "node:test";
import { shortcutTarget } from "../src/lib/nav.ts";

test("number shortcuts follow the order of the top bar", () => {
  assert.deepEqual(["1", "2", "3", "4", ","].map(shortcutTarget), ["/", "/inbox", "/systems", "/updates", "/settings"]);
  for (const key of ["0", "5", "k", "Enter"]) assert.equal(shortcutTarget(key), null);
});
