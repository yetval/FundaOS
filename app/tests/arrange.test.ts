import assert from "node:assert/strict";
import { test } from "node:test";
import { COLS, canMove, holes, moved, placed, readingOrder, resized, tidied } from "../src/workspace/arrange.ts";
import { BUSINESS_TYPES, buildWorkspace, PANEL_BY_TYPE } from "../src/workspace/catalog.ts";
import type { WorkspaceLayoutItem as Item } from "../src/lib/api.ts";

const at = (i: string, x: number, y: number, w = 4, h = 6): Item => ({ i, x, y, w, h });
const min = () => 3;
const by = (layout: Item[]) => Object.fromEntries(layout.map(({ i, x, y, w }) => [i, [x, y, w]]));
const hit = (a: Item, b: Item) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function sound(layout: Item[], count: number) {
  assert.equal(new Set(layout.map((l) => l.i)).size, count);
  for (const l of layout) assert.ok(l.x >= 0 && l.w >= 1 && l.x + l.w <= COLS, JSON.stringify(l));
  layout.forEach((a, n) => layout.slice(n + 1).forEach((b) => assert.ok(!hit(a, b), `${a.i} over ${b.i}`)));
}

test("a wider card takes the room from its neighbor, and gives it back", () => {
  const start = [at("brief", 0, 0, 8), at("runway", 8, 0, 4), at("inbox", 0, 6, 12)];
  const half = resized(start, "runway", 6, min);
  assert.deepEqual(by(half), { brief: [0, 0, 6], runway: [6, 0, 6], inbox: [0, 6, 12] });
  assert.deepEqual(resized(half, "runway", 4, min), start);
});

test("a neighbor that no longer fits gets a full row below, and the rest makes way", () => {
  const start = [at("a", 0, 0), at("b", 4, 0), at("c", 8, 0), at("d", 0, 6, 12)];
  assert.deepEqual(by(resized(start, "b", 12, min)), { a: [0, 6, 6], b: [0, 0, 12], c: [6, 6, 6], d: [0, 12, 12] });
  const wide = resized(start, "a", 8, min);
  assert.deepEqual(by(wide), { a: [0, 0, 8], b: [8, 0, 4], c: [0, 6, 12], d: [0, 12, 12] });
  sound(wide, 4);
});

test("tidying closes every gap, keeps every card, and is done after once", () => {
  const messy = [at("a", 0, 0, 8, 8), at("b", 6, 8, 6, 8), at("c", 0, 16, 4, 3), at("d", 0, 30, 4, 6), at("e", 8, 40, 4, 5)];
  assert.ok(holes(messy) > 0);
  const tidy = tidied(messy, min);
  sound(tidy, 5);
  assert.equal(holes(tidy), 0);
  assert.deepEqual(tidied(tidy, min), readingOrder(tidy));
});

test("a board without gaps stays as it is, short cards stacked beside a tall one included", () => {
  const neat = [at("brief", 0, 0, 8, 8), at("runway", 8, 0, 4, 8), at("inbox", 0, 8, 4, 7), at("meetings", 4, 8, 4, 7), at("systems", 8, 8, 4, 3), at("investors", 8, 11, 4, 4), at("metrics", 0, 15, 12, 3)];
  assert.equal(holes(neat), 0);
  assert.deepEqual(tidied(neat, min), neat);
  const { layout } = buildWorkspace("saas", "ceo");
  assert.deepEqual(tidied(layout, min), layout);
});

test("new cards fill the gaps first, then start a row and fill that", () => {
  let layout = [at("a", 0, 0, 8), at("b", 0, 6, 12)];
  for (const i of ["n1", "n2", "n3", "n4"]) layout = [...layout, placed(layout, { i, w: 4, h: 6 }, 3)];
  assert.deepEqual(by(layout.slice(2)), { n1: [8, 0, 4], n2: [0, 12, 4], n3: [4, 12, 4], n4: [8, 12, 4] });
  // Narrower beats a new row, but never narrower than it can be.
  const tight = [at("a", 0, 0, 9), at("b", 0, 6, 12)];
  assert.deepEqual(placed(tight, { i: "n", w: 4, h: 6 }, 3), at("n", 9, 0, 3));
  assert.equal(placed(tight, { i: "n", w: 4, h: 6 }, 4).y, 12);
  assert.deepEqual(placed([], { i: "n", w: 4, h: 6 }, 3), at("n", 0, 0));
});

test("a card trades places one step at a time, and stops at the edge", () => {
  const start = [at("a", 0, 0, 8), at("b", 8, 0, 4), at("c", 0, 6, 12)];
  assert.deepEqual(by(moved(start, "b", "left", min)), { a: [4, 0, 8], b: [0, 0, 4], c: [0, 6, 12] });
  assert.deepEqual(moved(moved(start, "b", "left", min), "b", "right", min), start);
  assert.deepEqual(by(moved(start, "c", "up", min)), { a: [0, 6, 12], b: [8, 0, 4], c: [0, 0, 8] });
  assert.deepEqual([canMove(start, "a", "left", min), canMove(start, "a", "up", min), canMove(start, "a", "down", min)], [false, false, true]);
});

test("every starting board survives a storm of changes without a hole in a row or an overlap", () => {
  let seed = 7;
  const roll = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (const { id } of BUSINESS_TYPES)
    for (const role of ["ceo", "engineer", "gtm"] as const) {
      const ws = buildWorkspace(id, role);
      const narrow = (i: string) => PANEL_BY_TYPE[ws.panels.find((p) => p.id === i)!.type].minW;
      let layout = ws.layout;
      for (let n = 0; n < 40; n++) {
        const card = layout[roll(layout.length)].i;
        const w = [3, 4, 6, 8, 12][roll(5)];
        layout = roll(2) && w >= narrow(card) ? resized(layout, card, w, narrow) : moved(layout, card, (["left", "right", "up", "down"] as const)[roll(4)], narrow);
        const tidy = tidied(layout, narrow);
        sound(tidy, ws.panels.length);
        assert.equal(holes(tidy), 0, `${id} ${role}`);
        for (const l of tidy) assert.ok(l.w >= narrow(l.i), `${id} ${l.i} ${l.w}`);
        layout = tidy;
      }
    }
});
