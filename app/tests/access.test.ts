import assert from "node:assert/strict";
import { test } from "node:test";

const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
const { isOn, isShortcut, onChange, turn } = await import("../src/lib/access.ts");

test("single keys are shortcuts until they are turned off, and the arrows always are", () => {
  assert.ok(isShortcut("e") && isShortcut("?") && isShortcut("ArrowDown"));
  turn("singleKeys", false);
  assert.ok(!isShortcut("e") && !isShortcut("Z") && !isShortcut("/"));
  assert.ok(isShortcut("ArrowDown") && isShortcut("Escape"));
  assert.equal(kept.get("fundaos.singleKeys"), "off");
  turn("singleKeys", true);
  assert.ok(isShortcut("e"));
});

test("screen reader support starts off, and whoever shows it hears of a change", () => {
  let heard = 0;
  const stop = onChange(() => heard++);
  assert.equal(isOn("screenReader"), false);
  turn("screenReader", true);
  stop();
  turn("screenReader", false);
  assert.deepEqual([heard, isOn("screenReader")], [1, false]);
});
