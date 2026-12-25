import assert from "node:assert/strict";
import { test } from "node:test";
import { clear, isFresh, load, peek, put, subscribe } from "../src/lib/cache.ts";

function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

test("panels asking for the same thing share one request", async () => {
  let calls = 0;
  const get = async () => ++calls;
  await Promise.all([load("shared", get), load("shared", get)]);
  assert.equal(calls, 1);
  assert.equal(peek("shared"), 1);
});

test("a request that started before a change can't undo it", async () => {
  const slow = later<string[]>();
  const loading = load("inbox", () => slow.promise);
  put("inbox", ["dana"]);
  slow.resolve(["priya", "dana"]);
  await loading;
  assert.deepEqual(peek("inbox"), ["dana"]);
});

test("the newest request wins when answers arrive out of order", async () => {
  const old = later<string>();
  const first = load("order", () => old.promise);
  await load("order", async () => "new", true);
  old.resolve("old");
  await first;
  assert.equal(peek("order"), "new");
});

test("clearing forgets values and ignores answers still on their way", async () => {
  const slow = later<string>();
  let told = 0;
  const stop = subscribe("me", () => told++);
  put("me", "a");
  const loading = load("me", () => slow.promise);
  clear();
  slow.resolve("a again");
  await loading;
  assert.equal(peek("me"), null);
  assert.equal(told, 2);
  stop();
});

test("a failed request keeps the last value and can be tried again", async () => {
  put("flaky", 1);
  await assert.rejects(load("flaky", async () => Promise.reject(new Error("offline"))));
  assert.equal(peek("flaky"), 1);
  assert.equal(await load("flaky", async () => 2), 2);
});

test("what arrived a moment ago is fresh, and nothing is after everything was forgotten", async () => {
  assert.equal(isFresh("facts", 30_000), false);
  await load("facts", async () => 1);
  assert.ok(isFresh("facts", 30_000));
  assert.equal(isFresh("facts", 0), false); // a screen that doesn't say how old is fine always asks
  clear();
  assert.equal(isFresh("facts", 30_000), false);
});
