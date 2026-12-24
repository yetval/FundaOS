import assert from "node:assert/strict";
import { test } from "node:test";
import { COLS, canMove, dropped, gaps, holes, moved, nextStop, placed, readingOrder, resized, snapped, stretched, tidied, whole, without } from "../src/workspace/arrange.ts";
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

// The board most people start on: two rows, then three columns that end at different heights.
const home = [at("brief", 0, 0, 8, 8), at("runway", 8, 0, 4, 8), at("money", 0, 8, 12, 3), at("inbox", 0, 11, 4, 7), at("meet", 4, 11, 4, 5), at("sys", 8, 11, 4, 3), at("raise", 8, 14, 4, 7), at("todo", 0, 18, 4, 4)];
const spot = (layout: Item[], i: string) => { const { x, y, w, h } = layout.find((l) => l.i === i)!; return [x, y, w, h]; };
const card = (i: string) => home.find((l) => l.i === i)!;

test("a card let go where it came from changes nothing", () => {
  for (const c of home) assert.deepEqual(dropped(home, c, { x: c.x + c.w / 2, y: c.y + c.h / 2 }, min), home);
});

test("near a side edge a card goes beside the one under it, and the row makes room", () => {
  const left = dropped(home, card("runway"), { x: 0.5, y: 3 }, min);
  assert.deepEqual([spot(left, "runway"), spot(left, "brief")], [[0, 0, 4, 8], [4, 0, 8, 8]]);
  const between = dropped(home, card("sys"), { x: 11.8, y: 3 }, min);
  assert.deepEqual(spot(between, "sys"), [8, 0, 4, 8]);
  sound(between, 8);
});

test("elsewhere a card goes above or below the one under it, and full-width cards keep their width", () => {
  const top = dropped(home, card("money"), { x: 5, y: 1 }, min);
  assert.deepEqual([spot(top, "money"), spot(top, "brief")], [[0, 0, 12, 3], [0, 3, 8, 8]]);
  const under = dropped(home, card("runway"), { x: 2, y: 17 }, min);
  assert.deepEqual([spot(under, "runway"), spot(under, "todo")], [[0, 18, 4, 8], [0, 26, 4, 4]]);
  assert.deepEqual(spot(under, "brief"), [0, 0, 12, 8]); // the room it left
});

test("a new card can be dropped anywhere, an empty board and the end of a board included", () => {
  assert.deepEqual(dropped([], { i: "new", w: 4, h: 6 }, { x: 7, y: 3 }, min), [at("new", 0, 0, 4, 6)]);
  const end = dropped(home, { i: "new", w: 4, h: 6 }, { x: 6, y: 21 }, min);
  assert.deepEqual(spot(end, "new"), [4, 16, 4, 6]);
  assert.deepEqual(end.filter((l) => l.i !== "new"), readingOrder(home).filter((l) => l.i !== "new"));
});

test("pulling an edge moves the line between cards, not one card over another", () => {
  assert.deepEqual([spot(stretched(home, "brief", { w: 6, h: 8 }, min), "brief"), spot(stretched(home, "brief", { w: 6, h: 8 }, min), "runway")], [[0, 0, 6, 8], [6, 0, 6, 8]]);
  const wide = stretched(home, "inbox", { w: 6, h: 7 }, min);
  assert.deepEqual([spot(wide, "inbox"), spot(wide, "meet"), spot(wide, "sys"), spot(wide, "raise")], [[0, 11, 6, 7], [6, 11, 3, 5], [9, 11, 3, 3], [9, 14, 3, 7]]);
  const back = stretched(home, "sys", { w: 6, h: 3 }, min, undefined, true);
  assert.deepEqual([spot(back, "sys"), spot(back, "meet")], [[6, 11, 6, 3], [3, 11, 3, 5]]);
  sound(back, 8);
  // The one in the middle takes from both sides when one can't give enough.
  const middle = stretched(home, "meet", { w: 6, h: 5 }, min);
  assert.deepEqual([spot(middle, "inbox"), spot(middle, "meet"), spot(middle, "sys")], [[0, 11, 3, 7], [3, 11, 6, 5], [9, 11, 3, 3]]);
  sound(middle, 8);
});

test("one card in a row can't get lower and leave a hole, so its row does", () => {
  const low = stretched(home, "runway", { w: 4, h: 6 }, min);
  assert.deepEqual([spot(low, "runway"), spot(low, "brief"), spot(low, "money")], [[8, 0, 4, 6], [0, 0, 8, 6], [0, 6, 12, 3]]);
  const floor = (i: string) => (i === "brief" ? 7 : 3);
  assert.equal(spot(stretched(home, "runway", { w: 4, h: 4 }, min, floor), "runway")[3], 7);
});

test("a full-width card made half gets company from below", () => {
  const half = stretched(home, "money", { w: 6, h: 3 }, min);
  assert.deepEqual([spot(half, "money"), spot(half, "sys")], [[0, 8, 6, 3], [6, 8, 6, 3]]);
});

test("taking a card away leaves no hole, and a board without one is left alone", () => {
  assert.deepEqual(spot(without(home, "runway", min), "brief"), [0, 0, 12, 8]);
  for (const c of home) assert.equal(gaps(without(home, c.i, min)), 0, c.i);
  assert.deepEqual(whole(home, min), home);
  assert.equal(gaps(whole([at("a", 0, 0, 4), at("b", 0, 9, 12)], min)), 0);
});

test("taking away the only card on one side gives its room to the others", () => {
  const start = [at("a", 0, 0, 6, 8), at("term", 6, 0, 6, 10), at("b", 0, 8, 6, 6), at("c", 0, 14, 6, 8)];
  assert.deepEqual(by(without(start, "term", min)), { a: [0, 0, 12], b: [0, 8, 12], c: [0, 14, 6] });
});

test("a board with room to spare still starts at the left, without slivers", () => {
  assert.deepEqual(placed([at("a", 0, 0, 7, 8)], { i: "n", w: 4, h: 6 }, 3), at("n", 7, 0, 5));
  const two = [at("a", 0, 0, 7, 8), at("b", 7, 0, 5)];
  assert.deepEqual(by(without(two, "a", min)), { b: [0, 0, 5] });
  assert.deepEqual(by(dropped(two, two[0], { x: 9, y: 2 }, min)), { a: [5, 0, 7], b: [0, 0, 5] });
});

test("widths stop at the ones that fit together", () => {
  assert.deepEqual([3.2, 5.2, 6.9, 7.1, 8.6, 11].map((w) => snapped(w, 3)), [3, 6, 6, 8, 9, 12]);
  assert.equal(snapped(1, 4), 4);
  assert.deepEqual([nextStop(4, 1, 3), nextStop(5, 1, 3), nextStop(5, -1, 3), nextStop(3, -1, 3), nextStop(12, 1, 3)], [6, 6, 4, 3, 12]);
});

test("hundreds of drops and pulls on every starting board never leave a hole, an overlap or a card too small", () => {
  let seed = 11;
  const roll = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const { id } of BUSINESS_TYPES)
    for (const role of ["ceo", "engineer", "gtm"] as const) {
      const ws = buildWorkspace(id, role);
      const def = (i: string) => PANEL_BY_TYPE[ws.panels.find((p) => p.id === i)?.type ?? "notes"];
      const [narrow, low] = [(i: string) => def(i).minW, (i: string) => def(i).minH];
      for (let round = 0; round < 12; round++) {
        let layout = ws.layout;
        for (let n = 0; n < 8; n++) {
          const c = layout[Math.floor(roll() * layout.length)];
          const bottom = Math.max(...layout.map((l) => l.y + l.h));
          const before = JSON.stringify(layout);
          const next =
            roll() < 0.6
              ? dropped(layout, c, { x: roll() * 12, y: roll() * (bottom + 2) }, narrow, low)
              : stretched(layout, c.i, { w: snapped(3 + roll() * 9, narrow(c.i)), h: Math.max(low(c.i), Math.round(c.h + (roll() - 0.5) * 8)) }, narrow, low, roll() < 0.5);
          assert.equal(JSON.stringify(layout), before); // pure
          sound(next, layout.length);
          assert.equal(gaps(next), 0, `${id} ${role}`);
          for (const l of next) assert.ok(l.w >= narrow(l.i), `${id} ${l.i} ${l.w}`);
          layout = next;
        }
      }
    }
});
