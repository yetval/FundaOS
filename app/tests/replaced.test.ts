import assert from "node:assert/strict";
import { test } from "node:test";
import { createReplaced } from "../src/lib/replaced.ts";

const disk = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
};

test("what a new draft replaced is still there when the email is opened again, and only for its own account", () => {
  const storage = disk();
  let place = "a";
  const open = () => createReplaced(storage, () => place);
  open().set("1", { text: "My own words", undone: false });
  assert.deepEqual(open().get("1"), { text: "My own words", undone: false });
  assert.equal(open().get("2"), null);
  place = "b";
  assert.equal(open().get("1"), null);
  place = "a";
  open().set("1", null);
  assert.equal(open().get("1"), null);
});

test("it keeps the latest ones, and a full disk breaks nothing", () => {
  const kept = createReplaced(disk(), () => "a");
  for (let i = 0; i < 40; i++) kept.set(`e${i}`, { text: `${i}`, undone: false });
  assert.deepEqual([kept.get("e9"), kept.get("e10")?.text, kept.get("e39")?.text], [null, "10", "39"]);
  const full = createReplaced({ getItem: () => "{broken", setItem: () => { throw new Error("full"); } }, () => "a");
  full.set("1", { text: "x", undone: false });
  assert.equal(full.get("1"), null);
});
