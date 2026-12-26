import assert from "node:assert/strict";
import { test } from "node:test";
import { createLeftovers } from "../src/lib/leftovers.ts";

function setUp() {
  const items = new Map<string, string>();
  const disk = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
  const it = { place: "a", gone: [] as number[], fail: null as Error | null, items };
  const open = () => createLeftovers("removed-sites", disk, () => it.place, async (id) => {
    if (it.fail) throw it.fail;
    it.gone.push(id);
  });
  return { it, open };
}

test("a site that was taken away stays away when the window closes before the time to undo is up", async () => {
  const { it, open } = setUp();
  open().add(3); // and the window closes
  const next = open();
  assert.deepEqual(next.ids(), [3]);
  await next.finish(3);
  assert.deepEqual([it.gone, next.ids(), it.items.size], [[3], [], 0]);
});

test("one that was put back is never deleted, and one that couldn't be is tried again", async () => {
  const { it, open } = setUp();
  const left = open();
  left.add(3);
  left.add(4);
  left.keep(3);
  assert.deepEqual(left.ids(), [4]);
  it.fail = Object.assign(new Error("away"), { status: 0 });
  await assert.rejects(left.finish(4));
  assert.deepEqual(left.ids(), [4]);
  it.fail = Object.assign(new Error("gone"), { status: 404 });
  await left.finish(4);
  assert.deepEqual(left.ids(), []);
});

test("another company's sites are left alone, and so is what can't be read", () => {
  const { it, open } = setUp();
  open().add(3);
  it.place = "b";
  assert.deepEqual(open().ids(), []);
  it.items.set("fundaos.removed-sites|b", "{oops");
  assert.deepEqual(open().ids(), []);
});
