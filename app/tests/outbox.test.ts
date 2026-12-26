import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createOutbox, HOLD_MS, OUTBOX_KEY, type Outgoing } from "../src/lib/outbox.ts";

function disk() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}
type Disk = ReturnType<typeof disk>;

const priya: Outgoing = { key: "1", email: { id: "1", subject: "Export", from_name: "Priya", from_email: "p@b.io" }, promiseId: null, text: "On it", name: "Priya", bug: true, demo: false };
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** A window. `gone` holds the names of windows that were closed. */
function open(storage: Disk, me: string, gone = new Set<string>(), more: Partial<Parameters<typeof createOutbox>[0]> = {}) {
  const sent: string[] = [];
  const said: string[] = [];
  const box = createOutbox({
    deliver: async (o) => void sent.push(o.text),
    wentOut: async () => false,
    tell: (_o, news) => void said.push(news.kind),
    place: () => "server:me",
    storage,
    ifGone: async (owner, take) => gone.has(owner) && take(),
    me,
    ...more,
  });
  return { box, sent, said };
}
const clock = (t: TestContext) => t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });

test("a reply goes out after the time to undo it, once, however often Send is pressed", async (t) => {
  clock(t);
  const storage = disk();
  const { box, sent, said } = open(storage, "a");
  assert.equal(box.send(priya), true);
  assert.equal(box.send(priya), false);
  t.mock.timers.tick(HOLD_MS - 1);
  await settle();
  assert.deepEqual(sent, []);
  t.mock.timers.tick(1);
  assert.equal(box.send(priya), false); // on its way
  await settle();
  t.mock.timers.tick(HOLD_MS * 5);
  await settle();
  assert.deepEqual([sent, said, storage.map.size, box.all().length], [["On it"], ["held", "sending", "sent"], 0, 0]);
});

test("nothing goes out after Undo, and Undo comes too late once it is on its way", async (t) => {
  clock(t);
  const storage = disk();
  let done = () => {};
  const sent: string[] = [];
  const { box } = open(storage, "a", new Set(), { deliver: (o) => (sent.push(o.text), new Promise((r) => (done = r))) });
  box.send(priya);
  t.mock.timers.tick(HOLD_MS - 1);
  assert.equal(box.undo("1"), true);
  assert.equal(storage.map.size, 0);
  t.mock.timers.tick(HOLD_MS * 9);
  await settle();
  assert.deepEqual(sent, []);
  box.send({ ...priya, text: "Better words" });
  t.mock.timers.tick(HOLD_MS);
  assert.equal(box.undo("1"), false);
  done();
  await settle();
  assert.deepEqual(sent, ["Better words"]);
});

test("a reply the app closed on is held again when it opens, and never by a window next to it", async (t) => {
  clock(t);
  const storage = disk();
  const gone = new Set<string>();
  const first = open(storage, "a", gone);
  first.box.send(priya);
  const beside = open(storage, "b", gone);
  await beside.box.restore();
  await settle();
  assert.equal(beside.box.all().length, 0);

  // Both the window beside it and a new one find it left behind. One of them takes it.
  gone.add("a");
  first.box.send = () => false;
  const next = open(storage, "c", gone);
  await Promise.all([beside.box.restore(), next.box.restore()]);
  await settle();
  assert.equal(beside.box.all().length + next.box.all().length, 1);
  t.mock.timers.tick(HOLD_MS);
  await settle();
  // The first window's timer is still there in this test. It sees that the reply isn't its own any more.
  assert.equal(first.sent.length + beside.sent.length + next.sent.length, 1);
  assert.equal(storage.map.size, 0);
});

test("a reply from long ago isn't sent by surprise, and one that was on its way is looked up", async (t) => {
  clock(t);
  const storage = disk();
  open(storage, "a").box.send(priya);
  t.mock.timers.setTime(1_000_000 + 11 * 60_000);
  const late = open(storage, "b", new Set(["a"]));
  await late.box.restore();
  await settle();
  assert.deepEqual([late.said, late.sent, storage.map.size], [["late"], [], 0]);

  for (const [answer, kind, left] of [[async () => true, "sent", 0], [async () => false, "lost", 0], [async () => Promise.reject(new Error("offline")), undefined, 1]] as const) {
    const s = disk();
    s.setItem(`${OUTBOX_KEY}server:me|1`, JSON.stringify({ ...priya, due: Date.now(), going: "sending", owner: "a", at: "server:me" }));
    const w = open(s, "b", new Set(["a"]), { wentOut: answer });
    await w.box.restore();
    await settle();
    assert.deepEqual([w.said[0], w.sent.length, s.map.size], [kind, 0, left]);
  }
});

test("a computer that slept through the time doesn't send in the morning", async (t) => {
  clock(t);
  const { box, sent, said } = open(disk(), "a");
  box.send(priya);
  t.mock.timers.setTime(1_000_000 + 9 * 3_600_000);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual([sent, said.at(-1)], [[], "late"]);
});

test("a reply never goes out from another account, and waits for its own", async (t) => {
  clock(t);
  const storage = disk();
  let place = "server:me";
  const { box, sent } = open(storage, "a", new Set(), { place: () => place });
  box.send(priya);
  place = "demo:";
  t.mock.timers.tick(HOLD_MS);
  await settle();
  assert.deepEqual([sent, storage.map.size], [[], 1]);
  place = "server:me";
  await box.restore();
  t.mock.timers.tick(HOLD_MS);
  await settle();
  assert.deepEqual([sent, storage.map.size], [["On it"], 0]);
});

test("a failure is told with its reason, and the reply can be sent again", async (t) => {
  clock(t);
  let fail = true;
  const sent: string[] = [];
  const { box, said } = open(disk(), "a", new Set(), { deliver: async (o) => (fail ? Promise.reject(new Error("offline")) : void sent.push(o.text)) });
  box.send(priya);
  t.mock.timers.tick(HOLD_MS);
  await settle();
  assert.deepEqual(said, ["held", "sending", "failed"]);
  fail = false;
  assert.equal(box.send(priya), true);
  t.mock.timers.tick(HOLD_MS);
  await settle();
  assert.deepEqual(sent, ["On it"]);
});

test("a demo that starts over takes its held reply with it, and a full disk changes nothing", async (t) => {
  clock(t);
  const storage = disk();
  const a = open(storage, "a");
  a.box.send(priya);
  storage.map.clear();
  t.mock.timers.tick(HOLD_MS);
  await settle();
  assert.deepEqual([a.sent, a.said.at(-1)], [[], "gone"]);

  const full = { ...disk(), setItem: () => { throw new Error("QuotaExceeded"); } } as unknown as Disk;
  const b = open(full, "b");
  b.box.send(priya);
  t.mock.timers.tick(HOLD_MS);
  await settle();
  assert.deepEqual(b.sent, ["On it"]);
});

test("closing the app sends what is held first, or keeps it, and says when one couldn't go out", async (t) => {
  clock(t);
  const storage = disk();
  const { box, sent, said } = open(storage, "a");
  box.send(priya);
  box.send({ ...priya, key: "2", text: "Two" });
  assert.equal(await box.sendNow(), true);
  t.mock.timers.tick(HOLD_MS * 2);
  await settle();
  assert.deepEqual([sent, storage.map.size, box.all().length], [["On it", "Two"], 0, 0]);
  assert.equal(await box.sendNow(), true); // nothing left

  box.send({ ...priya, text: "Changed my mind" });
  box.takeBack();
  t.mock.timers.tick(HOLD_MS * 2);
  await settle();
  assert.deepEqual([sent.length, said.at(-1), storage.map.size], [2, "undone", 0]);

  const bad = open(disk(), "b", new Set(), { deliver: async () => Promise.reject(new Error("offline")) });
  bad.box.send(priya);
  assert.equal(await bad.box.sendNow(), false);
  assert.equal(bad.said.at(-1), "failed");

  // One that is on its way already is waited for.
  let done = () => {};
  const slow = open(disk(), "c", new Set(), { deliver: () => new Promise((r) => (done = r)) });
  slow.box.send(priya);
  t.mock.timers.tick(HOLD_MS);
  const all = slow.box.sendNow();
  done();
  assert.equal(await all, true);
});

test("while the founder is asked, nothing goes out, however long that takes, and Cancel gives the whole time to undo", async (t) => {
  clock(t);
  const storage = disk();
  const { box, sent, said } = open(storage, "a");
  box.send(priya);
  t.mock.timers.tick(HOLD_MS - 1);
  box.pause();
  box.pause(); // asked again meanwhile
  t.mock.timers.tick(5 * 60_000);
  await settle();
  assert.deepEqual([sent, said, box.all()[0].going], [[], ["held"], "held"]);
  box.resume();
  t.mock.timers.tick(HOLD_MS - 1);
  await settle();
  assert.deepEqual(sent, []);
  assert.equal(box.undo("1"), true);
  box.send(priya);
  t.mock.timers.tick(HOLD_MS);
  await settle();
  assert.deepEqual([sent, storage.map.size], [["On it"], 0]);
});

test("a window that crashes while it asks leaves the reply to the next one, and no other window sends it before", async (t) => {
  for (const ask of ["with a way to ask", "without one"]) {
    const storage = disk();
    clock(t);
    const gone = new Set<string>();
    const more = ask === "without one" ? { ifGone: null } : {};
    const first = open(storage, "a", gone, more);
    first.box.send(priya);
    const beside = open(storage, "b", gone, more);
    await beside.box.restore();
    first.box.pause();
    t.mock.timers.tick(20 * 60_000);
    await settle();
    assert.deepEqual([beside.sent, beside.said, first.sent, storage.map.size], [[], [], [], 1], ask);
    // Gone, with its timers.
    const left = new Map(storage.map);
    first.box.takeBack();
    left.forEach((v, k) => storage.map.set(k, v));
    gone.add("a");
    const next = open(storage, "c", gone, more);
    await next.box.restore();
    t.mock.timers.tick(ask === "without one" ? 4 * 60_000 : 0);
    await settle();
    assert.equal([...beside.said, ...next.said].filter((k) => k === "held").length, 1, ask);
    t.mock.timers.tick(HOLD_MS);
    await settle();
    assert.deepEqual([...beside.sent, ...next.sent], ["On it"], ask);
    t.mock.timers.reset();
  }
});

test("a question that was open for long leaves a draft, unless the answer is to send", async (t) => {
  clock(t);
  for (const answer of ["cancel", "send"]) {
    const { box, sent, said } = open(disk(), "a");
    box.send(priya);
    box.pause();
    t.mock.timers.tick(11 * 60_000);
    if (answer === "send") assert.equal(await box.sendNow(), true);
    box.resume();
    t.mock.timers.tick(HOLD_MS * 2);
    await settle();
    assert.deepEqual([sent, said.at(-1)], answer === "send" ? [["On it"], "sent"] : [[], "late"]);
  }
});

test("taking everything back says so when one is on its way already", async (t) => {
  clock(t);
  let done = () => {};
  const { box, said } = open(disk(), "a", new Set(), { deliver: () => new Promise((r) => (done = r)) });
  box.send(priya);
  t.mock.timers.tick(HOLD_MS);
  box.send({ ...priya, key: "2", text: "Two" });
  assert.equal(box.takeBack(), false);
  assert.deepEqual([said.at(-1), box.all().map((o) => o.key)], ["undone", ["1"]]);
  done();
  await settle();
  assert.equal(box.takeBack(), true);
});

test("each of two windows holds its own reply to one email, and Undo in one leaves the other's", async (t) => {
  clock(t);
  const storage = disk();
  const a = open(storage, "a");
  const b = open(storage, "b");
  a.box.send(priya);
  t.mock.timers.tick(1000);
  b.box.send({ ...priya, text: "Second" });
  assert.equal(storage.map.size, 2);
  assert.equal(b.box.undo("1"), true);
  t.mock.timers.tick(HOLD_MS);
  await settle();
  assert.deepEqual([a.sent, a.said, b.sent, b.said, storage.map.size], [["On it"], ["held", "sending", "sent"], [], ["held", "undone"], 0]);
});

test("a reply left behind isn't lost to another one to the same email", async (t) => {
  clock(t);
  const storage = disk();
  const gone = new Set<string>();
  const a = open(storage, "a", gone);
  a.box.send({ ...priya, text: "Left behind" });
  const left = new Map(storage.map);
  a.box.takeBack();
  left.forEach((v, k) => storage.map.set(k, v));
  gone.add("a");
  const b = open(storage, "b", gone);
  b.box.send(priya);
  await b.box.restore();
  await settle();
  assert.deepEqual(b.box.all().map((o) => o.text), ["On it"]);
  b.box.undo("1");
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual([b.box.all().map((o) => o.text), b.said], [["Left behind"], ["held", "undone", "held"]]);
});

test("what the server knows about a reply the app closed on is told", async (t) => {
  clock(t);
  const error = new Error("Not sent");
  const s = disk();
  s.setItem(`${OUTBOX_KEY}server:me|1`, JSON.stringify({ ...priya, due: Date.now(), going: "sending", owner: "a", at: "server:me" })); // as an earlier version wrote it
  const news: unknown[] = [];
  const w = open(s, "b", new Set(["a"]), { wentOut: async () => ({ kind: "failed", error }), tell: (_, n) => void news.push(n) });
  await w.box.restore();
  await settle();
  assert.deepEqual([news, s.map.size], [[{ kind: "failed", error }], 0]);
});

test("a reply that waits for its account isn't overwritten by one that is taken over", async (t) => {
  clock(t);
  const storage = disk();
  let where = "server:me";
  const gone = new Set<string>();
  const a = open(storage, "a", gone);
  a.box.send({ ...priya, text: "First" });
  const left = new Map(storage.map);
  a.box.takeBack();
  left.forEach((v, k) => storage.map.set(k, v));
  const b = open(storage, "b", gone, { place: () => where });
  b.box.send({ ...priya, text: "Second" });
  where = "demo:";
  t.mock.timers.tick(HOLD_MS);
  await settle();
  gone.add("a");
  where = "server:me";
  await b.box.restore();
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(HOLD_MS);
    await settle();
  }
  assert.deepEqual([b.sent, storage.map.size], [["First", "Second"], 0]);
});

test("a reply nobody could be asked about stays on the disk, for a page that is being reloaded, until it is settled", async (t) => {
  clock(t);
  const lost = Object.assign(new Error("offline"), { unsettled: true });
  const cut = async (s: Disk) => {
    const w = open(s, "a", new Set(), { deliver: () => Promise.reject(lost) });
    w.box.send(priya);
    t.mock.timers.tick(HOLD_MS);
    await settle();
    assert.deepEqual([w.box.all().length, s.map.size, w.said], [0, 1, ["held", "sending", "failed"]]);
    return w;
  };
  // The page that comes after it asks what became of it, and never sends it again by itself.
  const reloaded = disk();
  await cut(reloaded);
  const next = open(reloaded, "b", new Set(["a"]), { wentOut: async () => true });
  await next.box.restore();
  await settle();
  assert.deepEqual([next.said, next.sent, reloaded.map.size], [["sent"], [], 0]);
  // The same window looks into it by itself, so it isn't told twice.
  const stayed = disk();
  const w = await cut(stayed);
  await w.box.restore();
  await settle();
  assert.deepEqual([w.said.length, stayed.map.size], [3, 1]);
  w.box.settled(priya.key);
  assert.equal(stayed.map.size, 0);
  // Sent again: only the new one is left to pick up.
  const again = disk();
  const x = await cut(again);
  x.box.send({ ...priya, text: "Second" });
  assert.deepEqual([...again.map.values()].map((v) => JSON.parse(v).text), ["Second"]);
});
