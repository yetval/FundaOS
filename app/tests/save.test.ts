import assert from "node:assert/strict";
import { test } from "node:test";
import type { Workspace } from "../src/lib/api.ts";
import { createSaver } from "../src/workspace/save.ts";

function disk() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}

/** A server that answers when told to. */
function server() {
  const calls: { ws: Workspace; ok: () => Promise<void>; fail: () => Promise<void> }[] = [];
  const settle = () => new Promise<void>((r) => setImmediate(r));
  const put = (ws: Workspace) =>
    new Promise<{ workspace: Workspace }>((resolve, reject) =>
      calls.push({
        ws,
        ok: () => (resolve({ workspace: { boards: [], ...ws } }), settle()),
        fail: () => (reject(new Error("offline")), settle()),
      }),
    );
  return { calls, put };
}

const board = (name: string): Workspace => ({ name, panels: [], layout: [], boards: [] });
const quiet = { onSaved: () => undefined, onError: () => undefined };
const me = (workspace: Workspace | null = null) => ({ id: "u", workspace });

test("saves run one at a time and the newest lands last", async () => {
  const { calls, put } = server();
  const store = disk();
  const saver = createSaver(put, store);
  saver.schedule(me(), board("one"), quiet);
  void saver.flush();
  saver.schedule(me(), board("two"), quiet);
  saver.schedule(me(), board("three"), quiet);
  void saver.flush();
  assert.equal(calls.length, 1);
  await calls[0].ok();
  assert.deepEqual(calls.map((c) => c.ws.name), ["one", "three"]);
  await calls[1].ok();
  assert.equal(store.items.size, 0);
});

test("a change cut off by a reload is picked up again", async () => {
  const store = disk();
  createSaver(server().put, store).schedule(me({ ...board("saved"), rev: "r1" }), board("typed"), quiet);
  const { calls, put } = server();
  const saver = createSaver(put, store);
  const owner = me({ ...board("saved"), rev: "r1" });
  assert.equal(saver.current(owner)?.name, "typed");
  saver.resume(owner, quiet);
  assert.equal(calls[0].ws.name, "typed");
  await calls[0].ok();
  assert.equal(store.items.size, 0);
});

test("it is also picked up when the save arrived but the answer didn't", () => {
  const store = disk();
  const first = server();
  const before = createSaver(first.put, store);
  before.schedule(me(), board("one"), quiet);
  void before.flush();
  before.schedule(me(), board("two"), quiet);
  assert.equal(createSaver(server().put, store).current(me(first.calls[0].ws))?.name, "two");
});

test("it is dropped when the boards were changed elsewhere, or belong to someone else", () => {
  const store = disk();
  createSaver(server().put, store).schedule(me({ ...board("saved"), rev: "r1" }), board("typed"), quiet);
  const saver = createSaver(server().put, store);
  assert.equal(saver.current({ id: "other", workspace: null }), null);
  const elsewhere = me({ ...board("newer"), rev: "r9" });
  assert.equal(saver.current(elsewhere)?.name, "newer");
  saver.resume(elsewhere, quiet);
  assert.equal(store.items.size, 0);
});

test("a failed save is kept and goes out next time", async () => {
  const { calls, put } = server();
  const saver = createSaver(put, disk());
  const errors: string[] = [];
  saver.schedule(me(), board("one"), { ...quiet, onError: (e) => errors.push(e.message) });
  void saver.flush();
  await calls[0].fail();
  assert.deepEqual(errors, ["offline"]);
  assert.equal(saver.current(me())?.name, "one");
  void saver.flush();
  await calls[1].ok();
  assert.equal(saver.current(me()), null);
});

test("saving now waits for a save on its way, so the older one can't undo it", async () => {
  const { calls, put } = server();
  const saver = createSaver(put, disk());
  saver.schedule(me(), board("one"), quiet);
  void saver.flush();
  const now = saver.saveNow(board("fix"));
  await calls[0].ok();
  assert.equal(calls[1].ws.name, "fix");
  await calls[1].ok();
  assert.equal((await now).workspace.name, "fix");
});

test("a server that drops the other boards is reported, not believed", async () => {
  const errors: string[] = [];
  const saver = createSaver(async (ws) => ({ workspace: { panels: ws.panels, layout: ws.layout } }), disk());
  saver.schedule(me(), { ...board("one"), boards: [{ id: "b", name: "Two", panels: [], layout: [] }] }, { ...quiet, onError: (e) => errors.push(e.message) });
  await saver.flush();
  assert.match(errors[0], /older version/);
  assert.equal(saver.current(me())?.boards?.length, 1);
});

test("a change that isn't saved yet never reaches another company, and is there on the way back", async () => {
  const store = disk();
  // Both have the same founder, and boards from before they had versions.
  const mine = me(board("mine"));
  const sample = me(board("sample"));
  createSaver(server().put, store, () => "local-company").schedule(mine, board("mine, edited"), quiet);

  const demo = server();
  const inDemo = createSaver(demo.put, store, () => "local-demo");
  assert.equal(inDemo.current(sample)?.name, "sample");
  inDemo.resume(sample, quiet);
  assert.equal(demo.calls.length, 0);

  const back = server();
  createSaver(back.put, store, () => "local-company").resume(mine, quiet);
  assert.equal(back.calls[0].ws.name, "mine, edited");
});

test("a save that was waiting doesn't go to the next account", async () => {
  let who = "a";
  const { calls, put } = server();
  const saver = createSaver(put, disk(), () => who);
  const saved: string[] = [];
  saver.schedule(me(), board("one"), { ...quiet, onSaved: () => saved.push("a") });
  void saver.flush();
  saver.schedule(me(), board("two"), { ...quiet, onSaved: () => saved.push("a") });
  who = "b";
  saver.resume({ id: "b", workspace: board("b's") }, { ...quiet, onSaved: () => saved.push("b") });
  await calls[0].ok();
  await saver.flush();
  assert.deepEqual(calls.map((c) => c.ws.name), ["one"]);
  assert.deepEqual(saved, ["a"]);
});

test("starting a company over drops what wasn't saved", () => {
  const store = disk();
  const saver = createSaver(server().put, store);
  saver.schedule(me(), board("old"), quiet);
  saver.forget("u");
  assert.equal(saver.current(me()), null);
  assert.equal(createSaver(server().put, store).current(me()), null);
});

test("a change made while saving now is saved after it, not lost", async () => {
  const { calls, put } = server();
  const store = disk();
  const saver = createSaver(put, store);
  const now = saver.saveNow(board("fix"));
  await new Promise((r) => setImmediate(r));
  saver.schedule(me(), board("typed since"), quiet);
  void saver.flush();
  assert.deepEqual(calls.map((c) => c.ws.name), ["fix"]);
  await calls[0].ok();
  await now;
  assert.deepEqual(calls.map((c) => c.ws.name), ["fix", "typed since"]);
  await calls[1].ok();
  assert.equal(store.items.size, 0);
});

test("boards of one view never open or save in another", async () => {
  const store = disk();
  const { calls, put } = server();
  const saver = createSaver(put, store);
  const ceo = { id: "u", workspace: null, role: "ceo" as const };
  saver.schedule(ceo, board("mine"), quiet);
  assert.equal(saver.pending(ceo), true);
  const gtm = { ...ceo, role: "gtm" as const };
  assert.equal(saver.current(gtm), null);
  assert.equal(saver.pending(gtm), false);
  void saver.flush();
  assert.equal(calls[0].ws.role, "ceo");
  await calls[0].ok();
  assert.equal(saver.pending(ceo), false);
});
