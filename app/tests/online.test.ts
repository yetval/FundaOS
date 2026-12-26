import assert from "node:assert/strict";
import { test } from "node:test";
import { createReach, EVERY_MS } from "../src/lib/online.ts";

/** Lets everything that is ready run. The fake clock only moves timers. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setUp(t: { mock: { timers: { enable: (o: object) => void; tick: (ms: number) => void } } }) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const server = { up: true, asked: [] as number[] };
  const reach = createReach(async () => {
    server.asked.push(Date.now());
    return server.up;
  });
  const back: number[] = [];
  let was = true;
  reach.subscribe(() => {
    if (reach.get() && !was) back.push(Date.now());
    was = reach.get();
  });
  const pass = async (ms: number) => {
    for (let done = 0; done < ms; done += 100) {
      t.mock.timers.tick(100);
      await settle();
    }
  };
  return { server, reach, back, pass };
}

test("one request that never gets an answer doesn't make the server gone, and can't start a storm", async (t) => {
  const { server, reach, back, pass } = setUp(t);
  // The page asks again whenever the server is back, and five requests fail each time. That was 200 requests a second.
  let failed = 0;
  const load = () => void Array.from({ length: 5 }, () => reach.lost().then(() => failed++));
  reach.subscribe(() => reach.get() && load());
  load();
  await pass(100);
  assert.equal(failed, 5);
  for (let s = 0; s < 60; s++) {
    load();
    await pass(1000);
  }
  assert.equal(reach.get(), true);
  assert.deepEqual(back, [], "nothing on screen was told to load again");
  assert.ok(server.asked.length <= 60_000 / EVERY_MS + 2, `asked ${server.asked.length} times in a minute`);
});

test("a server that is gone is noticed at once, asked every few seconds, and told about once when it's back", async (t) => {
  const { server, reach, back, pass } = setUp(t);
  server.up = false;
  const verdict = reach.lost();
  await pass(100);
  assert.equal(await verdict, false);
  assert.equal(reach.get(), false);
  assert.equal(await reach.lost(), false, "no second question while it's known to be gone");
  await pass(30_000);
  assert.ok(server.asked.length >= 9 && server.asked.length <= 12, `asked ${server.asked.length} times`);
  server.up = true;
  await pass(EVERY_MS + 100);
  assert.equal(reach.get(), true);
  assert.equal(back.length, 1);
  const asked = server.asked.length;
  await pass(30_000);
  assert.equal(server.asked.length, asked, "and left alone after that");
});

test("a server that comes and goes makes the app load again every few seconds at most", async (t) => {
  const { server, reach, back, pass } = setUp(t);
  for (let i = 0; i < 100; i++) {
    server.up = i % 2 === 1;
    void reach.lost();
    await pass(300);
  }
  for (let i = 1; i < back.length; i++) assert.ok(back[i] - back[i - 1] >= EVERY_MS, `${back[i] - back[i - 1]} ms apart`);
  for (let i = 1; i < server.asked.length; i++) assert.ok(server.asked[i] - server.asked[i - 1] >= EVERY_MS);
});
