import assert from "node:assert/strict";
import { test } from "node:test";
import type { InvestorUpdate } from "../src/lib/api.ts";
import { createDrafts, IDLE_MS, textOf, unsettled, type Typed } from "../src/lib/updateDrafts.ts";

const settle = () => new Promise<void>((r) => setImmediate(r));
const row = (change: Partial<InvestorUpdate> = {}): InvestorUpdate => ({ id: 1, created_at: "", period: "", subject: "S", body: "old", metrics: {}, recipients: ["a@b.co"], status: "draft", sent_at: null, ...change });
const failure = (status: number, code?: string) => Object.assign(new Error("no"), { status, code });

/** A server that answers when told to, and the list of updates the page shows. */
function page() {
  const calls: { text: Partial<Typed>; was: string | null; ok: () => Promise<void>; fail: (e: Error) => Promise<void> }[] = [];
  const sends: { again: boolean; ok: () => Promise<void>; fail: (e: Error) => Promise<void> }[] = [];
  const it = { row: row(), told: new Map<string, string>(), refreshed: 0, place: "a", next: null as InvestorUpdate | null, away: false, calls, sends };
  const drafts = createDrafts({
    patch: (_, text, was) =>
      new Promise((resolve, reject) => calls.push({ text, was, ok: () => (resolve({ ...it.row, subject: text.subject ?? it.row.subject, body: text.body ?? it.row.body, recipients: text.to === undefined ? it.row.recipients : [text.to.split(",")[0]] }), settle()), fail: (e) => (reject(e), settle()) })),
    wentOut: async () => {
      if (it.away) throw failure(500);
      return row({ status: "sent" });
    },
    send: (_, again) => new Promise((resolve, reject) => sends.push({ again, ok: () => (resolve({ ...it.row, status: "sent" }), settle()), fail: (e) => (reject(e), settle()) })),
    onRow: (r) => (it.row = r),
    refresh: async () => {
      it.refreshed++;
      if (it.away) return false;
      if (it.next) it.row = it.next;
    },
    row: () => it.row,
    place: () => it.place,
    tell: (key, notice) => void (notice ? it.told.set(key, notice.text) : it.told.delete(key)),
  });
  return { it, drafts, body: () => textOf(it.row, drafts.get(1)).body };
}

test("text typed just before leaving is kept when the save fails, and saved later", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { it, drafts, body } = page();
  const leave = drafts.watch(1);
  drafts.type(it.row, { body: "new" });
  leave();
  await settle();
  await it.calls[0].fail(failure(0, "offline"));
  assert.equal(body(), "new");
  assert.equal(drafts.get(1).save, "waiting");
  assert.match([...it.told.values()][0], /isn't saved yet/);
  t.mock.timers.tick(3000);
  await settle();
  await it.calls[1].ok();
  assert.deepEqual([it.row.body, drafts.get(1).unsaved, it.told.size], ["new", false, 0]);
});

test("a slow, older save never lands on top of newer text", async () => {
  const { it, drafts, body } = page();
  drafts.type(it.row, { body: "one" });
  void drafts.save(1);
  await settle();
  drafts.type(it.row, { body: "two" });
  void drafts.save(1);
  await settle();
  assert.equal(it.calls.length, 1);
  await it.calls[0].ok();
  assert.equal(body(), "two");
  assert.equal(it.calls[1].text.body, "two");
  await it.calls[1].ok();
  assert.deepEqual([it.row.body, body(), drafts.get(1).save], ["two", "two", "saved"]);
});

test("addresses that can't be mailed stay as they were typed", async () => {
  const { it, drafts } = page();
  drafts.type(it.row, { to: "a@b.co, nope" });
  void drafts.save(1);
  await settle();
  await it.calls[0].ok();
  assert.equal(textOf(it.row, drafts.get(1)).to, "a@b.co, nope");
  // Changed on another computer since: the server's version wins.
  assert.equal(textOf({ ...it.row, body: "elsewhere" }, drafts.get(1)).body, "elsewhere");
});

test("sending goes on after leaving, saves first, and says how it ended", async () => {
  const { it, drafts, body } = page();
  const leave = drafts.watch(1);
  drafts.type(it.row, { body: "final" });
  void drafts.send(1);
  leave();
  await settle();
  assert.equal(it.sends.length, 0);
  await it.calls[0].ok();
  assert.equal(drafts.get(1).sending, true);
  void drafts.send(1);
  await settle();
  assert.equal(it.sends.length, 1);
  await it.sends[0].ok();
  assert.deepEqual([it.row.status, body(), drafts.get(1).sending], ["sent", "final", false]);
  assert.equal(it.told.get("update-send-1"), "Your investor update went to 1 investor");
});

test("nothing is sent while the last changes aren't saved, and no answer isn't called a failure", async () => {
  const { it, drafts } = page();
  const leave = drafts.watch(1);
  drafts.type(it.row, { body: "final" });
  void drafts.send(1);
  await settle();
  await it.calls[0].fail(failure(422));
  assert.equal(it.sends.length, 0);
  assert.match(drafts.get(1).sendError!.message, /wasn't sent, because/);
  assert.equal(it.told.size, 0); // it is on screen
  void drafts.send(1);
  await settle();
  await it.calls[1].ok();
  await it.sends[0].fail(failure(0, "timeout"));
  assert.match(drafts.get(1).sendError!.message, /may have been sent/);
  assert.equal(it.refreshed, 1);
  leave();
});

test("text never reaches another company's update", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { it, drafts } = page();
  drafts.type(it.row, { body: "mine" });
  void drafts.save(1);
  await settle();
  await it.calls[0].fail(failure(500));
  it.place = "b";
  t.mock.timers.tick(60_000);
  drafts.resume();
  await settle();
  assert.equal(it.calls.length, 1);
  assert.equal(drafts.get(1).text, null);
  it.place = "a";
  drafts.resume();
  await settle();
  assert.equal(it.calls[1].text.body, "mine");
});

test("typing is saved after a pause, without leaving the box", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { it, drafts, body } = page();
  drafts.watch(1);
  drafts.type(it.row, { body: "n" });
  t.mock.timers.tick(IDLE_MS / 2);
  drafts.type(it.row, { body: "new" });
  t.mock.timers.tick(IDLE_MS / 2);
  await settle();
  assert.equal(it.calls.length, 0);
  t.mock.timers.tick(IDLE_MS / 2);
  await settle();
  assert.deepEqual(it.calls.map((c) => c.text.body), ["new"]);
  drafts.type(it.row, { body: "newer" });
  await it.calls[0].ok();
  assert.equal(body(), "newer");
});

test("only what was typed is saved, so two windows don't undo each other's work", async () => {
  const { it, drafts, body } = page();
  drafts.type(it.row, { subject: "Mine" });
  void drafts.save(1);
  await settle();
  assert.deepEqual(it.calls[0].text, { subject: "Mine" });
  // The other window saved a new body meanwhile, and the answer has it.
  it.row = { ...it.row, body: "theirs" };
  await it.calls[0].ok();
  assert.deepEqual([it.row.subject, it.row.body, body()], ["Mine", "theirs", "theirs"]);
});

test("a body that was changed in both windows waits for the founder to say whose stays", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { it, drafts, body } = page();
  drafts.watch(1);
  drafts.type(it.row, { body: "mine" });
  void drafts.save(1);
  await settle();
  assert.equal(it.calls[0].was, "old");
  it.next = { ...it.row, body: "theirs" };
  await it.calls[0].fail(failure(409, "changed"));
  assert.deepEqual([body(), drafts.get(1).conflict, drafts.get(1).save], ["mine", true, "refused"]);
  // Typing on, pausing or leaving the box doesn't decide it.
  drafts.type(it.row, { body: "mine too" });
  t.mock.timers.tick(IDLE_MS * 5);
  await drafts.save(1);
  void drafts.send(1);
  await settle();
  assert.deepEqual([it.calls.length, it.sends.length], [1, 0]);
  assert.match(drafts.get(1).sendError!.message, /changed in another window/);
  void drafts.save(1, true);
  await settle();
  assert.deepEqual([it.calls[1].text.body, it.calls[1].was], ["mine too", null]);
  await it.calls[1].ok();
  assert.deepEqual([it.row.body, drafts.get(1).conflict, drafts.get(1).save], ["mine too", false, "saved"]);
});

test("an update another window sends is shown as sent, without a word about it not being sent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { it, drafts } = page();
  drafts.watch(1);
  void drafts.send(1);
  await settle();
  await it.sends[0].fail(failure(409)); // on its way in the other window
  assert.equal(drafts.get(1).sending, true);
  it.next = row({ status: "sent" });
  t.mock.timers.tick(2000);
  await settle();
  assert.deepEqual([it.row.status, drafts.get(1).sending, drafts.get(1).sendError], ["sent", false, null]);
});

test("the sample company never says that an update went out", async () => {
  const { it, drafts } = page();
  void drafts.send(1, true);
  await settle();
  await it.sends[0].ok();
  assert.equal(it.told.get("update-send-1"), "This is the sample company, so nothing was sent.");
});

const mark = (state: "sending" | "unknown" | "went_out") => ({ state, at: null, body: "old" });
const LOST = "The connection dropped while sending, so this email may or may not have gone out. Look in Sent in Gmail before you send it again.";
/** The page is open, and an update was sent to a server that answers like this and then says that. */
async function sentTo(t: { mock: typeof import("node:test").mock }, error: Error, next: Partial<InvestorUpdate>, away = false) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { it, drafts } = page();
  drafts.watch(1);
  void drafts.send(1);
  await settle();
  it.next = row(next);
  it.away = away;
  await it.sends[0].fail(error);
  const wait = async (ms: number) => {
    for (let i = 0; i < ms; i += 1000) {
      t.mock.timers.tick(1000);
      await settle();
    }
  };
  await wait(3000);
  return { it, drafts, wait, said: () => drafts.get(1).sendError?.message ?? null };
}

test("an update never says both that it wasn't sent and that it may have been", async (t) => {
  const { said, it, drafts } = await sentTo(t, Object.assign(failure(502, "provider_error"), { message: LOST }), { send: mark("unknown") });
  assert.equal(said(), "Your investor update may have been sent. Look in Sent in Gmail before you send it again.");
  assert.deepEqual(unsettled(it.row, drafts.get(1)), { how: "unknown", text: said() });
  void drafts.send(1, false, true);
  await settle();
  assert.deepEqual(it.sends.map((s) => s.again), [false, true]);
});

test("an update that went out and wasn't written down says that, until it is", async (t) => {
  const { said, it, drafts } = await sentTo(t, failure(500, "sent_not_saved"), { send: mark("went_out") });
  assert.equal(said(), "Your investor update went out, but FundaOS couldn't write that down.");
  it.away = true;
  await drafts.wentOut(1);
  assert.match(said()!, /^FundaOS couldn't write that down/);
  assert.equal(unsettled(it.row, drafts.get(1))!.how, "not_saved");
  it.away = false;
  await drafts.wentOut(1);
  assert.deepEqual([it.row.status, said(), unsettled(it.row, drafts.get(1))], ["sent", null, null]);
});

test("an error of the server's own is looked into before anything is said", async (t) => {
  const sent = await sentTo(t, failure(500, "trouble"), { status: "sent" });
  assert.deepEqual([sent.it.row.status, sent.said()], ["sent", null]);
  t.mock.timers.reset();
  const not = await sentTo(t, failure(500, "trouble"), { send: null });
  assert.equal(not.said(), "Your investor update wasn't sent. It's still a draft.");
});

test("while the server can't be asked nobody knows, and once it can the update says how it ended", async (t) => {
  const { said, it, wait } = await sentTo(t, failure(0, "offline"), { send: null }, true);
  assert.match(said()!, /may have been sent/); // the list from before says nothing
  it.away = false;
  await wait(30_000);
  assert.equal(said(), "Your investor update wasn't sent. It's still a draft.");
});

test("an update that another window is still sending is asked about until it is over", async (t) => {
  const busy = () => failure(409);
  for (const [end, words] of [[{ status: "sent" }, null], [{ send: null }, "Your investor update wasn't sent. It's still a draft."]] as const) {
    const { said, it, wait } = await sentTo(t, busy(), { send: mark("sending") });
    await wait(40_000);
    assert.match(said()!, /is still being sent/);
    it.next = row(end);
    await wait(60_000);
    assert.equal(said(), words);
    t.mock.timers.reset();
  }
});
