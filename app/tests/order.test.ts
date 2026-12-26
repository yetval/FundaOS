import assert from "node:assert/strict";
import { test } from "node:test";
import { inOrder } from "../src/lib/appOrder.ts";
import type { Fact } from "../src/lib/day.ts";
import { ranked } from "../src/lib/facts.ts";

test("that someone is already on it is the first thing said about a bug", () => {
  const fact = (kind: Fact["kind"], value = kind): Fact => ({ kind, value, note: "" });
  assert.deepEqual(ranked([fact("customer"), fact("code"), fact("issue"), fact("meeting")]).map((f) => f.kind), ["issue", "customer", "meeting", "code"]);
});

test("mail is the first app to link, and one that needs a token made elsewhere comes after the five the brief uses", () => {
  const apps = ["slack", "gmail", "notion", "github", "stripe", "calendar", "mercury"].map((id) => ({ id }));
  assert.deepEqual(inOrder(apps).map((a) => a.id), ["gmail", "calendar", "stripe", "mercury", "github", "slack", "notion"]);
});
