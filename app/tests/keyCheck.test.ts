import assert from "node:assert/strict";
import { test } from "node:test";
import { afterCheck } from "../src/lib/keyCheck.ts";

const ok = { status: "ok", detail: "" } as const;
const full = { ...ok, warning: "It can move money." };

test("a key that can do more than read is only saved after it was said", () => {
  assert.equal(afterCheck({ GITHUB_TOKEN: ok }, false), "save");
  assert.equal(afterCheck({ GITHUB_TOKEN: ok, STRIPE_API_KEY: full }, false), "ask");
  assert.equal(afterCheck({ STRIPE_API_KEY: full }, true), "save");
  assert.equal(afterCheck({ STRIPE_API_KEY: { status: "unchecked", detail: "", warning: full.warning } }, false), "ask");
  // A wrong key can't be saved anyway.
  assert.equal(afterCheck({ STRIPE_API_KEY: full, GITHUB_TOKEN: { status: "rejected", detail: "No." } }, true), "fix");
});
