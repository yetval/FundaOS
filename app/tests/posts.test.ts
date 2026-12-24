import assert from "node:assert/strict";
import { test } from "node:test";
import { createDesk } from "../src/lib/posts.ts";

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
