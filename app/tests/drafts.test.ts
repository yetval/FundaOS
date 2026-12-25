import assert from "node:assert/strict";
import { test } from "node:test";
import { autosaveIn, createDrafts, draftLabels, NO_AI_SOURCE, sendProblem, sourcesAfter, templateOf, withTyped, type Typed } from "../src/lib/drafts.ts";
import { problemText, settingsFor } from "../src/lib/mailErrors.ts";

const settle = () => new Promise<void>((r) => setImmediate(r));
const failure = (message: string, extra: object = {}) => Object.assign(new Error(message), extra);
const typed = (text: string, sources: string[] = []): Typed => ({ text, sources });

/** A server that answers when told to. */
function server() {
  const calls: { id: string; text: string; sources: string[]; ok: () => Promise<void>; fail: (status?: number) => Promise<void> }[] = [];
  const put = (id: string, { text, sources }: Typed) =>
    new Promise<void>((resolve, reject) => {
      calls.push({ id, text, sources, ok: () => (resolve(), settle()), fail: (status = 500) => (reject(failure("no", { status })), settle()) });
    });
  return { calls, put };
}

test("typed text is kept through any failed save, tried again by itself, and only then counts as saved", async (t) => {
  for (const status of [0, 500, 502, 429]) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { calls, put } = server();
    const drafts = createDrafts(put);
    const saving = drafts.save("a", typed("Hello"));
    await settle();
    assert.equal(drafts.state("a"), "saving");
    const failed = assert.rejects(saving);
    await calls[0].fail(status);
    await failed;
    assert.deepEqual([drafts.state("a"), drafts.get("a")?.text], ["failed", "Hello"]);
    t.mock.timers.tick(3000);
    await settle();
    assert.deepEqual([calls.length, calls[1].text, drafts.state("a")], [2, "Hello", "failed"]);
    await calls[1].ok();
    assert.deepEqual([drafts.state("a"), drafts.get("a")], [null, undefined]);
    t.mock.timers.reset();
  }
});

test("text the server refuses is kept, but not sent over and over", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { calls, put } = server();
  const drafts = createDrafts(put);
  const failed = assert.rejects(drafts.save("a", typed("Too long")));
  await settle();
  await calls[0].fail(422);
  await failed;
  t.mock.timers.tick(120_000);
  await settle();
  assert.deepEqual([calls.length, drafts.get("a")?.text], [1, "Too long"]);
  drafts.retryAll();
  await settle();
  assert.equal(calls.length, 2);
  await calls[1].ok();
});

test("saves of one email go out one at a time, and the newest text lands last", async () => {
  const { calls, put } = server();
  const drafts = createDrafts(put);
  void drafts.save("a", typed("one", ["Stripe"]));
  await settle();
  void drafts.save("a", typed("two"));
  const last = drafts.save("a", typed("three"));
  void drafts.save("b", typed("other"));
  await settle();
  assert.deepEqual(calls.map((c) => c.text), ["one", "other"]);
  assert.deepEqual(calls[0].sources, ["Stripe"]);
  await calls[0].ok();
  assert.deepEqual(calls.map((c) => c.text), ["one", "other", "three"]);
  assert.equal(drafts.state("a"), "saving");
  await calls[2].ok();
  await last;
  assert.equal(drafts.state("a"), null);
});

test("a sent reply forgets what was typed, and later text waits for the save still under way", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { calls, put } = server();
  const drafts = createDrafts(put);
  void drafts.save("a", typed("old"));
  await settle();
  drafts.drop("a");
  assert.equal(drafts.state("a"), null);
  void drafts.save("a", typed("new"));
  await settle();
  assert.equal(calls.length, 1);
  await calls[0].ok();
  assert.equal(calls[1].text, "new");
  await calls[1].ok();
  t.mock.timers.tick(120_000);
  await settle();
  assert.equal(calls.length, 2);
});

test("an email read again never replaces unsaved text, unless the reply went out", () => {
  const email = { status: "drafted", draft: "older", draft_sources: ["Stripe"], has_draft: true };
  assert.deepEqual(withTyped(email, typed("mine")), { ...email, draft: "mine", draft_sources: [] });
  assert.equal(withTyped(email, typed("")).has_draft, false);
  assert.equal(withTyped(email, undefined), email);
  const sent = { ...email, status: "sent" };
  assert.equal(withTyped(sent, typed("mine")), sent);
});

const wrap = (text: string) => `Hi Dana,\n\n${text}\n\nBest,\nAlex`;
const GENERAL = wrap("Thanks for reaching out. I'm on it and will get back to you shortly.");
const FIX = wrap("Thanks for reporting this. We found the cause and have a fix ready. I'll write again as soon as it's live.");
const NUMBERS = wrap("Here are our numbers as of December 24: MRR is $18,420 (+4.1% this week) and runway is 15.5 months. Happy to go deeper on any of it.");

test("a fixed reply says so, and stops once it is rewritten", () => {
  assert.deepEqual([GENERAL, FIX, NUMBERS].map(templateOf), ["general", "fix", "numbers"]);
  assert.equal(templateOf(GENERAL.replace("Alex", "")), "general");
  for (const changed of [GENERAL.replace("shortly", "tomorrow"), `${FIX}\n\nPS: call me`, "My own words"]) assert.equal(templateOf(changed), null);
  assert.deepEqual(draftLabels("My own words", []), []);
});

test("a reply about a fix is a template to check, and never claims numbers", () => {
  for (const sources of [["Your fix"], ["Your fix", NO_AI_SOURCE]]) {
    const labels = draftLabels(FIX, sources).join(" ");
    assert.match(labels, /Check that it's true/);
    assert.doesNotMatch(labels, /number/i);
  }
  assert.match(draftLabels(NUMBERS, ["Stripe"]).join(), /Stripe,Fixed wording/);
  // The server's own label is enough.
  assert.deepEqual(draftLabels(NUMBERS, ["Stripe", NO_AI_SOURCE]), ["Stripe", NO_AI_SOURCE]);
});

test("small AI rewrites keep the sources, a change of the founder's own doesn't", () => {
  assert.deepEqual(sourcesAfter("shorter", ["Stripe", NO_AI_SOURCE]), ["Stripe"]);
  assert.deepEqual(sourcesAfter("custom", ["Stripe"]), []);
});

test("a failed send names who and why, and a lost answer isn't called a failure", () => {
  assert.equal(sendProblem(failure("Not sent. Gmail turned the email down (550)."), "Dana"), "Your reply to Dana wasn't sent. Gmail turned the email down (550).");
  assert.equal(sendProblem(failure("gmail is not connected", { code: "not_connected", provider: "gmail" }), "Dana"), "Your reply to Dana wasn't sent. Gmail isn't linked.");
  for (const unsure of [failure("Too long", { code: "timeout" }), failure("The connection dropped while sending, so this email may or may not have gone out. Look in Sent in Gmail before you send it again.")]) {
    assert.match(sendProblem(unsure, "Dana"), /may have been sent\. Look in Sent/);
  }
});

test("an error leads to the account that fixes it, or to nothing", () => {
  const part = (message: string, code: string, provider?: string) => settingsFor(failure(message, { code, provider }))?.part ?? null;
  assert.equal(part("gmail is not connected", "not_connected", "gmail"), "gmail");
  assert.equal(problemText(failure("stripe is not connected", { code: "not_connected", provider: "stripe" })), "Stripe isn't linked.");
  assert.equal(part("Stripe ended your sign-in. Sign in again in Settings.", "provider_error"), "stripe");
  assert.equal(part("Google didn't accept this address and app password. Check the address.", "provider_error"), "gmail");
  assert.equal(part("Couldn't reach Gmail. Check your internet connection.", "provider_error"), null);
  assert.equal(part("Add an AI key in Settings", "ai_unavailable"), "ai");
  assert.equal(part("Your Claude sign-in has ended. Sign in again under AI models.", "ai_error"), "ai");
  assert.equal(part("The AI took too long to answer. Try again.", "ai_error"), null);
  assert.equal(settingsFor(null), null);
});

function disk() {
  const items = new Map<string, string>();
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    key: (i: number) => [...items.keys()][i] ?? null,
    get length() {
      return items.size;
    },
  };
  return { items, storage };
}

test("text the server never got is back after the app closed, and leaves the disk once it is saved", async () => {
  const { items, storage } = disk();
  const first = server();
  void createDrafts(first.put, { storage, place: () => "home" }).save("a", typed("Hello", ["Stripe"]));
  await settle(); // the app closes before an answer

  const { calls, put } = server();
  const drafts = createDrafts(put, { storage, place: () => "home" });
  drafts.restore();
  await settle();
  assert.deepEqual([drafts.get("a"), drafts.state("a"), calls[0].text], [typed("Hello", ["Stripe"]), "failed", "Hello"]);
  await calls[0].ok();
  assert.deepEqual([drafts.state("a"), items.size], [null, 0]);
});

test("text on disk never reaches another account, or an email whose reply went out", async () => {
  const { items, storage } = disk();
  let place = "home";
  void createDrafts(server().put, { storage, place: () => place }).save("a", typed("Hello"));
  const { calls, put } = server();
  const drafts = createDrafts(put, { storage, place: () => place });
  place = "other";
  drafts.restore();
  await settle();
  assert.deepEqual([calls.length, drafts.get("a"), items.size], [0, undefined, 1]);
  place = "home";
  drafts.restore();
  drafts.drop("a");
  await settle();
  assert.equal(items.size, 0);
});

test("an old copy from disk never lands on what another window saved since", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { storage } = disk();
  const one = server();
  const first = createDrafts(one.put, { storage, place: () => "" });
  void first.save("a", typed("old"));
  await settle();
  const two = server();
  const second = createDrafts(two.put, { storage, place: () => "" });
  second.restore();
  await settle();
  await two.calls[0].fail();
  await one.calls[0].ok(); // the first window got through
  t.mock.timers.tick(3000);
  await settle();
  assert.deepEqual([two.calls.length, second.get("a")], [1, undefined]);
});

test("a disk that is full or broken changes nothing for typing", async () => {
  const broken = { ...disk().storage, setItem: () => assert.fail("full"), getItem: () => "{" };
  const { calls, put } = server();
  const drafts = createDrafts(put, { storage: broken, place: () => "" });
  drafts.restore();
  void drafts.save("a", typed("Hello"));
  await settle();
  await calls[0].ok();
  assert.equal(drafts.state("a"), null);
});

test("typing without a pause is saved every few seconds", () => {
  assert.equal(autosaveIn(1000, 1000), 1500);
  assert.equal(autosaveIn(1000, 5200), 800);
  assert.equal(autosaveIn(1000, 9000), 0);
});

test("the fixed follow-up says that it has to be checked", () => {
  const text = "Hi Priya,\n\nThe fix for this is live now. Could you try it again and tell me if anything is still off?\n\nBest,\nAda";
  assert.equal(templateOf(text), "live");
  assert.deepEqual(draftLabels(text, ["Your fix"]), ["Your fix", "Template. Check that it's true before you send"]);
});
