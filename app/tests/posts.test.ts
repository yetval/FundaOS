import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk, heldBack } from "../src/lib/posts.ts";

function disk() {
  const items = new Map<string, string>();
  return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) };
}
const draft = (network: string, text = "Hi") => ({ network, text, added: [] });
const to = (...networks: string[]) => networks.map((network) => ({ network, channel: `c-${network}` }));
const yes = (channel: string) => ({ channel, ok: true, error: null });

test("a post on its way is written down first, and can't be sent again", async () => {
  const store = disk();
  const desk = createDesk("k", store);
  desk.change({ drafts: [draft("x"), draft("linkedin"), draft("instagram")] });
  let answer!: (v: { results: ReturnType<typeof yes>[] }) => void;
  let sent = 0;
  const send = () => (sent++, new Promise<{ results: ReturnType<typeof yes>[] }>((r) => (answer = r)));
  const first = desk.post(to("x", "linkedin"), false, send);
  assert.deepEqual(desk.get().drafts.map((d) => Boolean(d.posting)), [true, true, false]);
  assert.match(store.getItem("k")!, /"posting":true/);
  assert.equal(await desk.post(to("x"), false, send), null);
  assert.equal(sent, 1);
  answer({ results: [yes("c-x"), { channel: "c-linkedin", ok: false, error: "Too long" }] as ReturnType<typeof yes>[] });
  assert.deepEqual(await first, { ok: 1, failed: 1 });
  const [x, linkedin, instagram] = desk.get().drafts;
  assert.deepEqual([x.done, x.posting, linkedin.done, linkedin.error, instagram.done], [true, false, undefined, "Too long", undefined]);
});

test("no answer isn't called a failure, also when the app closed meanwhile", async () => {
  const store = disk();
  const desk = createDesk("k", store);
  desk.change({ drafts: [draft("x")] });
  await desk.post(to("x"), false, () => Promise.reject(Object.assign(new Error("slow"), { code: "timeout" })));
  assert.match(desk.get().drafts[0].error!, /may have been posted\. Look in Buffer/);
  void desk.post(to("x"), false, () => new Promise(() => undefined));
  const [after] = createDesk("k", store).get().drafts;
  assert.equal(after.posting, false);
  assert.match(after.error!, /closed while this was being posted/);
});

test("posts that were replaced can come back", () => {
  const desk = createDesk("k", disk());
  desk.write([draft("x", "by the AI")]);
  assert.equal(desk.replaced(), null);
  desk.edit("x", { text: "mine" });
  desk.write([draft("x", "note")]);
  desk.bringBack();
  assert.equal(desk.get().drafts[0].text, "mine");
  assert.equal(desk.replaced(), null);
});

test("when posts go out and their picture stay when the page is left, and are never forgotten in silence", () => {
  const store = disk();
  const desk = createDesk("k", store);
  desk.change({ drafts: [draft("x")], when: "at", at: "2099-03-01T10:00" });
  desk.setPicture({ name: "a.png", url: "data:image/png;base64,AAAA" });
  assert.equal(heldBack(desk.get()), null);
  // The page reads the same desk when it opens again.
  assert.deepEqual([desk.get().when, desk.get().at, desk.get().picture?.name], ["at", "2099-03-01T10:00", "a.png"]);
  assert.doesNotMatch(store.getItem("k")!, /base64/, "a picture is too big to write down");

  // After a restart the time is still there, and the posts wait for the picture.
  const later = createDesk("k", store);
  assert.deepEqual([later.get().when, later.get().at, later.get().picture, later.get().lostPicture], ["at", "2099-03-01T10:00", null, "a.png"]);
  assert.match(heldBack(later.get())!, /“a\.png” wasn't kept/);
  later.change({ note: "More" });
  assert.equal(createDesk("k", store).get().lostPicture, "a.png", "still known after another change");
  later.setPicture(null);
  assert.equal(heldBack(later.get()), null);
  assert.equal(createDesk("k", store).get().lostPicture, null);

  later.clear();
  assert.deepEqual([later.get().when, later.get().picture, later.get().drafts.length], ["now", null, 0]);
});

test("a time that has passed, or none, holds the posts back", () => {
  const now = new Date(2026, 11, 25, 10, 0).getTime();
  const held = (when: "now" | "queue" | "at", at = "") => heldBack({ when, at, lostPicture: null }, now);
  assert.equal(held("now"), null);
  assert.equal(held("queue"), null);
  assert.equal(held("at", "2026-12-25T10:05"), null);
  assert.match(held("at", "2026-12-25T09:59")!, /has passed/);
  assert.match(held("at", "2026-12-25T10:00")!, /has passed/);
  assert.match(held("at")!, /Pick a date/);
});

test("an answer that says nothing about the posts doesn't leave them on their way", async () => {
  const desk = createDesk("k", disk());
  desk.change({ drafts: [draft("x")] });
  assert.deepEqual(await desk.post(to("x"), false, async () => ({}) as { results: [] }), { ok: 0, failed: 1 });
  assert.deepEqual([desk.get().drafts[0].posting, desk.get().drafts[0].error?.includes("Look in Buffer")], [false, true]);
});
