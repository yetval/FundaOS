import assert from "node:assert/strict";
import { test } from "node:test";
import { current, dismiss, notify } from "../src/lib/notices.ts";

test("good news leaves by itself, bad news stays, and one key shows once", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  notify({ key: "a", text: "Sent to Dana", tone: "good" });
  notify({ key: "b", text: "Your reply to Priya wasn't sent", tone: "bad" });
  notify({ key: "a", text: "Sent to Dana again", tone: "good" });
  assert.deepEqual(current().map((n) => n.text), ["Your reply to Priya wasn't sent", "Sent to Dana again"]);
  t.mock.timers.tick(6000);
  assert.deepEqual(current().map((n) => n.key), ["b"]);
  dismiss("b");
  assert.equal(current().length, 0);
});
