import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { forgetPlaces, keep, recall, returnTo, startAt } from "../src/lib/kept.ts";

/* A window that draws a frame when told to, and a part of the page that can't scroll further than what is in it. */
let frames: (() => void)[] = [];
const heard = new Map<string, Set<() => void>>();
Object.assign(globalThis, {
  requestAnimationFrame: (fn: () => void) => frames.push(fn),
  cancelAnimationFrame: () => (frames = []),
  window: {
    addEventListener: (e: string, fn: () => void) => heard.set(e, (heard.get(e) ?? new Set()).add(fn)),
    removeEventListener: (e: string, fn: () => void) => heard.get(e)?.delete(fn),
  },
});
const draw = () => frames.splice(0).forEach((fn) => fn());
const scroller = (most: number) => ({
  most,
  now: 0,
  get scrollTop() {
    return this.now;
  },
  set scrollTop(to: number) {
    this.now = Math.min(to, this.most);
  },
});
const el = (s: ReturnType<typeof scroller>) => s as unknown as HTMLElement;

beforeEach(() => {
  forgetPlaces();
  frames = [];
});

test("a screen opens where it was left, and another role or account starts at the beginning", () => {
  assert.equal(recall("inbox:place", "urgent"), "urgent");
  keep("inbox:place", "reply");
  keep("inbox:open", null);
  keep("scroll:/market", 500);
  assert.equal(recall("inbox:place", "urgent"), "reply");
  assert.equal(recall("inbox:open", "one"), null); // closed is remembered too
  assert.equal(startAt("/market", ""), 500);
  assert.equal(startAt("/raise", ""), 0);
  forgetPlaces();
  assert.deepEqual([recall("inbox:place", "urgent"), startAt("/market", "")], ["urgent", 0]);
});

test("an address that asks for something isn't scrolled away from it", () => {
  keep("scroll:/settings", 900);
  assert.equal(startAt("/settings", "?open=apps"), 0);
});

test("a screen whose cards come a moment later still gets back to its place", () => {
  const page = scroller(0);
  let done = 0;
  returnTo(el(page), 400, () => done++);
  draw();
  assert.deepEqual([page.now, done], [0, 0]);
  page.most = 1000;
  draw();
  draw();
  assert.deepEqual([page.now, done], [400, 1]);
  assert.equal([...heard.values()].reduce((n, s) => n + s.size, 0), 0);
});

test("whoever scrolls meanwhile isn't pulled back, and a screen that got shorter is left as it is", () => {
  const page = scroller(100);
  returnTo(el(page), 400);
  draw();
  heard.get("wheel")!.forEach((fn) => fn());
  page.most = 1000;
  page.scrollTop = 30;
  draw();
  assert.equal(page.now, 30);

  const short = scroller(100);
  let done = 0;
  returnTo(el(short), 400, () => done++);
  for (let i = 0; i < 60; i++) draw();
  assert.deepEqual([short.now, done, frames.length], [100, 1, 0]);
});
