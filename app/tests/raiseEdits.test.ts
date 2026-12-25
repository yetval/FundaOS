import assert from "node:assert/strict";
import { test } from "node:test";
import type { Investor, Raise } from "../src/lib/api.ts";
import { createRaiseEdits, onList, withEdits, type Edit } from "../src/lib/raiseEdits.ts";

const settle = () => new Promise<void>((r) => setImmediate(r));
const person = (email: string, more: Partial<Investor> = {}): Investor => ({ email, name: null, firm: "", stage: "contacted", next_step: null, emails: 1, last: null, days_quiet: 1, score: 12, likelihood: "Early", ...more });
const raise = (more: Partial<Raise> = {}): Raise => ({
  round: { value: "Seed", from: { who: "Omar", subject: null, at: null }, by: "email" }, target: { value: 4e6, from: null, by: "email" }, committed: 50_000,
  investors: [person("grace@angel.co", { stage: "committed", amount: 50_000 }), person("ben@copperline.vc", { name: "Ben Ashworth", stage: "passed" })], scanned_at: null, read_by: "rules", stale: false, ...more,
});

function server() {
  const it = { up: true, place: "a", got: [] as Edit[], saved: raise(), refuse: null as Error | null };
  const edits = createRaiseEdits({
    send: async (edit) => {
      if (!it.up) throw Object.assign(new Error("Can't reach the FundaOS server"), { status: 0, code: "offline" });
      if (it.refuse) throw it.refuse;
      it.got.push(edit);
      return (it.saved = withEdits(it.saved, [edit]));
    },
    onSaved: () => undefined,
    place: () => it.place,
  });
  return { it, edits, shown: () => withEdits(it.saved, edits.get().waiting) };
}

test("a target typed while the server is away stays on screen, and is saved when it's back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { it, edits, shown } = server();
  it.up = false;
  assert.equal(await edits.edit({ raise: { target: 6e6 } }), true, "it's kept, so the form can close");
  assert.deepEqual([shown().target.value, edits.get().problem?.waits], [6e6, true]);
  assert.match(edits.get().problem!.text, /Not saved yet/);
  t.mock.timers.tick(3000);
  await settle();
  assert.equal(shown().target.value, 6e6, "still there after a second try");
  it.up = true;
  await edits.flush();
  assert.deepEqual([it.saved.target.value, edits.get().waiting.length, edits.get().problem], [6e6, 0, null]);
});

test("edits are saved in the order they were made", async () => {
  const { it, edits } = server();
  it.up = false;
  await edits.edit({ investor: { email: "grace@angel.co", stage: "passed" } });
  await edits.edit({ investor: { email: "grace@angel.co", stage: "committed", amount: 80_000 } });
  await edits.edit({ investor: { email: "ben@copperline.vc", hidden: true } });
  it.up = true;
  await edits.flush();
  assert.equal(it.got.length, 3);
  assert.deepEqual([it.saved.committed, it.saved.investors.map((i) => i.email)], [80_000, ["grace@angel.co"]]);
});

test("one the server turns down is taken back and said, and the others still go", async () => {
  const { it, edits, shown } = server();
  it.refuse = Object.assign(new Error("The target is too high."), { status: 422 });
  assert.equal(await edits.edit({ raise: { target: 9e12 } }), false);
  assert.deepEqual([shown().target.value, edits.get().problem], [4e6, { text: "The target is too high.", waits: false }]);
  it.refuse = null;
  assert.equal(await edits.edit({ raise: { target: 5e6 } }), true);
  assert.deepEqual([it.saved.target.value, edits.get().problem], [5e6, null]);
});

test("an edit never reaches another company", async () => {
  const { it, edits } = server();
  it.up = false;
  await edits.edit({ raise: { target: 6e6 } });
  [it.up, it.place] = [true, "b"];
  assert.equal(await edits.flush(), true);
  assert.deepEqual([edits.get().waiting.length, it.got.length], [0, 0]);
  it.place = "a";
  await edits.flush();
  assert.equal(it.got.length, 1);
});

test("what is on its way shows the way the server will have it", () => {
  const r = raise();
  assert.equal(withEdits(r, []), r);
  assert.deepEqual(withEdits(r, [{ raise: { round: "none" } }]).round, { value: null, from: null, by: "you" });
  assert.equal(withEdits(r, [{ raise: { round: null } }]).round.value, "Seed");
  const added = withEdits(r, [{ investor: { email: "Zoe@z.vc", name: "Zoe", hidden: false } }]).investors.at(-1)!;
  assert.deepEqual([added.email, added.name, added.stage], ["zoe@z.vc", "Zoe", "contacted"]);
  assert.equal(withEdits(r, [{ investor: { email: "gone@x.co", hidden: false } }]).investors.length, 2, "putting someone back is up to the server");
});

test("somebody who is on the list already is found, however the address is typed", () => {
  assert.equal(onList(raise(), " BEN@copperline.vc ")?.name, "Ben Ashworth");
  assert.equal(onList(raise(), "new@x.co"), null);
});
