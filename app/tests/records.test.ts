import assert from "node:assert/strict";
import { test } from "node:test";
import { createRecords } from "../src/lib/records.ts";

function disk() {
  const map = new Map<string, string>();
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k), key: (i: number) => [...map.keys()][i] ?? null, get length() { return map.size; } };
}

test("records are kept for each company, and old ones are read until they change", () => {
  const d = disk();
  let at = "a";
  const r = createRecords<{ n: number }>("x", () => d, () => at);
  d.map.set("x", '{"old":{"n":1},"other":{"n":2}}');
  assert.deepEqual(r.get("old"), { n: 1 });
  r.put("old", { n: 3 });
  assert.deepEqual([r.get("old"), JSON.parse(d.map.get("x")!)], [{ n: 3 }, { other: { n: 2 } }]);
  at = "b";
  assert.deepEqual([r.get("old"), r.get("other")], [null, { n: 2 }]);
  r.put("other", null);
  assert.deepEqual([r.get("other"), d.map.has("x")], [null, false]);
  r.put("b1", { n: 4 });
  assert.deepEqual(r.everywhere(), [["old", { n: 3 }], ["b1", { n: 4 }]]);
  r.forget([]);
  assert.deepEqual([...d.map.keys()], ["x|a"]);
});

test("what can't be read counts as nothing", () => {
  const d = disk();
  const r = createRecords("x", () => d, () => "a");
  for (const bad of ["{not json", "[1]", "null", '"text"', "3"]) {
    d.map.set("x", bad);
    d.map.set("x|a", bad);
    assert.deepEqual([r.all(), r.old(), r.everywhere()], [{}, [], []], bad);
  }
});
