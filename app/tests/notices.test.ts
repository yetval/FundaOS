import assert from "node:assert/strict";
import { test } from "node:test";
import { current, dismiss, notify, screenOffers, undoNext } from "../src/lib/notices.ts";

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

test("a reply that wasn't sent is never pushed away by good news", () => {
  notify({ key: "bad", text: "Your reply to Priya wasn't sent", tone: "bad" });
  for (let i = 0; i < 6; i++) notify({ key: `good${i}`, text: "Sent", tone: "good" });
  assert.deepEqual(current().map((n) => n.key), ["bad", "good3", "good4", "good5"]);
  current().forEach((n) => dismiss(n.key));
});

test("Z undoes the newest thing, whether a notice or the screen offers it", () => {
  notify({ key: "send", text: "Sending to Priya", tone: "wait", undo: { run: () => undefined } });
  assert.equal(undoNext()?.key, "send");
  screenOffers(performance.now() + 1);
  assert.equal(undoNext(), null);
  screenOffers(null);
  assert.equal(undoNext()?.key, "send");
  notify({ key: "send", text: "Sending to Priya", tone: "wait" });
  assert.equal(undoNext(), null);
  dismiss("send");
});

test("what is still under way is never pushed away", () => {
  notify({ key: "send", text: "Sending to Priya", tone: "wait" });
  for (let i = 0; i < 6; i++) notify({ key: `n${i}`, text: "x", tone: i % 2 ? "good" : "bad" });
  assert.ok(current().some((n) => n.key === "send"));
  current().forEach((n) => dismiss(n.key));
});
