import assert from "node:assert/strict";
import { test } from "node:test";
import { COLS, MAX_ROWS, canMove, dropped, gaps, holes, moved, nextStop, placed, readingOrder, resized, risen, snapped, stretched, tidied, without } from "../src/workspace/arrange.ts";
import { BUSINESS_TYPES, buildWorkspace } from "../src/workspace/catalog.ts";
import { SIZES, lowest, narrowest, usual } from "../src/workspace/sizes.ts";
import type { WorkspaceLayoutItem as Item } from "../src/lib/api.ts";

const at = (i: string, x: number, y: number, w = 4, h = 6): Item => ({ i, x, y, w, h });
const min = () => 3;
const by = (layout: Item[]) => Object.fromEntries(layout.map(({ i, x, y, w }) => [i, [x, y, w]]));
const hit = (a: Item, b: Item) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const spot = (layout: Item[], i: string) => {
  const { x, y, w, h } = layout.find((l) => l.i === i)!;
  return [x, y, w, h];
};

function sound(layout: Item[], count: number, what = "") {
  assert.equal(new Set(layout.map((l) => l.i)).size, count, what);
  for (const l of layout) assert.ok(l.x >= 0 && l.y >= 0 && l.w >= 1 && l.x + l.w <= COLS && l.h <= MAX_ROWS, `${what} ${JSON.stringify(l)}`);
  layout.forEach((a, n) => layout.slice(n + 1).forEach((b) => assert.ok(!hit(a, b), `${what} ${a.i} over ${b.i}`)));
  // Nothing floats: the grid would lift it, and it would land somewhere else than shown.
  assert.deepEqual(by(risen(layout)), by(readingOrder(layout)), what);
}

// A board as it was saved for most people before this: two rows, then three columns that end at different heights.
const home = [at("brief", 0, 0, 8, 8), at("runway", 8, 0, 4, 8), at("metrics", 0, 8, 12, 3), at("inbox", 0, 11, 4, 7), at("meetings", 4, 11, 4, 5), at("systems", 8, 11, 4, 3), at("raise", 8, 14, 4, 7), at("investors", 4, 16, 4, 4), at("todo", 0, 18, 4, 4)];
const card = (i: string) => home.find((l) => l.i === i)!;
const kind = (i: string) => i.split("-")[0];
const narrow = (i: string) => narrowest(kind(i));
const low = (i: string, w: number) => lowest(kind(i), w);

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

test("a card let go where it came from changes nothing", () => {
  for (const c of home)
    for (let x = c.x; x < c.x + c.w; x += 0.25)
      for (let y = c.y; y < c.y + c.h; y += 0.5) assert.deepEqual(dropped(home, c, { x, y }, narrow, low), home);
});

test("near a side edge a card goes beside the one under it, and only that row makes room", () => {
  const left = dropped(home, card("runway"), { x: 0.5, y: 3 }, min);
  assert.deepEqual([spot(left, "runway"), spot(left, "brief")], [[0, 0, 4, 8], [4, 0, 8, 8]]);
  const third = dropped(home, card("systems"), { x: 11.8, y: 3 }, narrow, low);
  assert.deepEqual(spot(third, "systems"), [8, 0, 4, 3]); // as low as it was
  assert.deepEqual([spot(third, "brief"), spot(third, "runway")], [[0, 0, 5, 8], [5, 0, 3, 8]]);
  sound(third, 9);
});

test("elsewhere a card goes above or below the one under it, at its own size", () => {
  const top = dropped(home, card("metrics"), { x: 5, y: 1 }, min);
  assert.deepEqual([spot(top, "metrics"), spot(top, "brief"), spot(top, "runway")], [[0, 0, 12, 3], [0, 3, 8, 8], [8, 3, 4, 8]]);
  const under = dropped(home, card("runway"), { x: 2, y: 17 }, min);
  assert.deepEqual([spot(under, "runway"), spot(under, "todo")], [[0, 18, 4, 8], [0, 26, 4, 4]]);
  assert.deepEqual(spot(under, "brief"), [0, 0, 8, 8]); // the room it left stays open for something else
  assert.deepEqual(spot(dropped(under, under.find((l) => l.i === "runway")!, { x: 10, y: 2 }, min), "runway"), [8, 0, 4, 8]); // and it can go back
});

test("a card that is too wide for a gap gets narrower, and never narrower than it can be", () => {
  const start = [at("a", 0, 0, 8, 8), at("b", 0, 8, 12, 4), at("c", 0, 12, 6, 5)];
  assert.deepEqual(spot(dropped(start, start[2], { x: 10, y: 3 }, min), "c"), [8, 0, 4, 5]);
  assert.equal(spot(dropped(start, start[2], { x: 10, y: 3 }, () => 5), "c")[2], 6);
});

test("a new card can be dropped anywhere, an empty board and the end of a board included", () => {
  assert.deepEqual(dropped([], { i: "new", w: 4, h: 6 }, { x: 1, y: 3 }, min), [at("new", 0, 0)]);
  const end = dropped(home, { i: "new", w: 4, h: 6 }, { x: 6, y: 21 }, min);
  assert.deepEqual(spot(end, "new"), [4, 20, 4, 6]);
  assert.deepEqual(end.filter((l) => l.i !== "new"), home);
});

test("three moves that used to make a card 51 rows high change no height at all", () => {
  let layout = home;
  for (const [i, x, y] of [["metrics", 4, 20], ["runway", 4.25, 10.75], ["raise", 3.5, 1.5]] as const) {
    layout = dropped(layout, layout.find((l) => l.i === i)!, { x, y }, narrow, low);
    sound(layout, 9);
    for (const l of layout) assert.equal(l.h, card(l.i).h, l.i);
  }
});

test("a card trades places to the side, goes past the next one up and down, and always comes back", () => {
  const start = [at("a", 0, 0, 8), at("b", 8, 0, 4), at("c", 0, 6, 12)];
  assert.deepEqual(by(moved(start, "b", "left")), { a: [4, 0, 8], b: [0, 0, 4], c: [0, 6, 12] });
  assert.deepEqual(moved(moved(start, "b", "left"), "b", "right"), start);
  assert.deepEqual(by(moved(start, "c", "up")), { a: [0, 6, 8], b: [8, 6, 4], c: [0, 0, 12] });
  assert.deepEqual([canMove(start, "a", "left"), canMove(start, "a", "up"), canMove(start, "a", "down")], [false, false, true]);
  // The brief is as wide and as high below the revenue as it was above it.
  const down = moved(home, "brief", "down");
  assert.deepEqual([spot(down, "metrics"), spot(down, "brief")], [[0, 8, 12, 3], [0, 11, 8, 8]]);
  assert.deepEqual(moved(down, "brief", "up"), home);
  for (const c of home) for (const to of ["left", "right", "up", "down"] as const) for (const l of moved(home, c.i, to)) assert.deepEqual([l.w, l.h], [card(l.i).w, card(l.i).h], `${c.i} ${to}`);
});

test("pulling an edge moves the line between cards, not one card over another", () => {
  assert.deepEqual([spot(stretched(home, "brief", { w: 6, h: 8 }, min), "brief"), spot(stretched(home, "brief", { w: 6, h: 8 }, min), "runway")], [[0, 0, 6, 8], [6, 0, 6, 8]]);
  const wide = stretched(home, "inbox", { w: 6, h: 7 }, min);
  assert.deepEqual([spot(wide, "inbox"), spot(wide, "meetings"), spot(wide, "systems"), spot(wide, "raise")], [[0, 11, 6, 7], [6, 11, 3, 5], [9, 11, 3, 3], [9, 14, 3, 7]]);
  const back = stretched(home, "systems", { w: 6, h: 3 }, min, undefined, true);
  assert.deepEqual([spot(back, "systems"), spot(back, "meetings")], [[6, 11, 6, 3], [3, 11, 3, 5]]);
  sound(back, 9);
  // The one in the middle takes from both sides when one can't give enough.
  const middle = stretched(home, "meetings", { w: 6, h: 5 }, min);
  assert.deepEqual([spot(middle, "inbox"), spot(middle, "meetings"), spot(middle, "systems")], [[0, 11, 3, 7], [3, 11, 6, 5], [9, 11, 3, 3]]);
  sound(middle, 9);
});

test("a card made lower or higher leaves the one beside it alone, and stops at its limits", () => {
  const lower = stretched(home, "runway", { w: 4, h: 7 }, narrow, low);
  assert.deepEqual([spot(lower, "runway"), spot(lower, "brief"), spot(lower, "metrics")], [[8, 0, 4, 7], [0, 0, 8, 8], [0, 8, 12, 3]]);
  assert.equal(spot(stretched(home, "runway", { w: 4, h: 1 }, narrow, low), "runway")[3], lowest("runway", 4));
  assert.equal(spot(stretched(home, "todo", { w: 4, h: 90 }, narrow, low), "todo")[3], MAX_ROWS);
});

test("a card gets as high as its new width needs, and gives it back", () => {
  const half = stretched(home, "metrics", { w: 6, h: 3 }, narrow, low);
  assert.deepEqual(spot(half, "metrics"), [0, 8, 6, 4]);
  assert.deepEqual(spot(stretched(half, "metrics", { w: 12, h: 4 }, narrow, low), "metrics"), [0, 8, 12, 3]);
});

test("taking a card away moves up what is below, or widens the cards beside it", () => {
  assert.deepEqual(spot(without(home, "runway", min), "brief"), [0, 0, 12, 8]);
  assert.deepEqual(spot(without(home, "systems", min), "raise"), [8, 11, 4, 7]);
  assert.deepEqual(without(home, "todo", min), home.slice(0, -1).sort((a, b) => a.y - b.y || a.x - b.x));
  for (const c of home) for (const l of without(home, c.i, narrow, low)) assert.equal(l.h, card(l.i).h);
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
  assert.deepEqual(placed([at("a", 0, 0, 7, 8)], { i: "n", w: 4, h: 6 }, 3), at("n", 7, 0, 5));
});

test("tidying closes the gaps, gives tall cards their usual height, and is done after once", () => {
  const high = (i: string, w: number) => (i === "c" ? 3 : 6) + (w > 12 ? 1 : 0);
  const messy = [at("a", 0, 0, 8, 6), at("b", 6, 8, 6, 23), at("c", 0, 16, 4, 3), at("d", 0, 30, 4, 6), at("e", 8, 40, 4, 5)];
  const tidy = tidied(messy, min, undefined, high);
  sound(tidy, 5);
  assert.ok(holes(tidy) < holes(risen(messy)) / 4, `${holes(tidy)}`);
  for (const l of tidy) assert.ok(l.h <= high(l.i, l.w) + 2, JSON.stringify(l));
  assert.deepEqual(tidied(tidy, min, undefined, high), tidy);
  // The board from the picture that went with the bug.
  const burst = home.map((l) => ({ ...l, h: l.i === "systems" ? 40 : l.i === "raise" ? 24 : l.h }));
  const healed = tidied(risen(burst), narrow, low, (i, w) => usual(kind(i), w));
  for (const l of healed) assert.ok(l.h <= usual(l.i, l.w) + 2, JSON.stringify(l));
});

test("widths stop at the ones that fit together", () => {
  assert.deepEqual([3.2, 5.2, 6.9, 7.1, 8.6, 11].map((w) => snapped(w, 3)), [3, 6, 6, 8, 9, 12]);
  assert.equal(snapped(1, 4), 4);
  assert.deepEqual([nextStop(4, 1, 3), nextStop(5, 1, 3), nextStop(5, -1, 3), nextStop(3, -1, 3), nextStop(12, 1, 3)], [6, 6, 4, 3, 12]);
});

/** Every starting board, with what its cards can be. */
const boards = () =>
  BUSINESS_TYPES.flatMap(({ id }) =>
    (["ceo", "engineer", "gtm", null] as const).map((role) => {
      const { panels, layout } = buildWorkspace(id, role);
      const type = (i: string) => panels.find((p) => p.id === i)!.type;
      return { name: `${id} ${role}`, layout, min: (i: string) => narrowest(type(i)), low: (i: string, w: number) => lowest(type(i), w), usual: (i: string, w: number) => usual(type(i), w) };
    }),
  );

const dice = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

test("thousands of moves of every kind never change a card nobody touched, beyond its row", () => {
  const roll = dice(11);
  for (const { name, layout: start, min, low, usual } of boards())
    for (let round = 0; round < 8; round++) {
      let layout = start;
      for (let n = 0; n < 40; n++) {
        const c = layout[Math.floor(roll() * layout.length)];
        const bottom = Math.max(...layout.map((l) => l.y + l.h));
        const before = JSON.stringify(layout);
        const how = Math.floor(roll() * 5);
        const next =
          how < 2
            ? dropped(layout, c, { x: roll() * 11.9, y: roll() * (bottom + 2) }, min, low)
            : how === 2
              ? moved(layout, c.i, (["left", "right", "up", "down"] as const)[Math.floor(roll() * 4)])
              : how === 3
                ? stretched(layout, c.i, { w: snapped(3 + roll() * 9, min(c.i)), h: c.h }, min, low, roll() < 0.5)
                : stretched(layout, c.i, { w: c.w, h: Math.round(c.h + (roll() - 0.5) * 8) }, min, low);
        const what = `${name} ${round}.${n} ${["drop", "drop", "move", "width", "height"][how]} ${c.i}`;
        assert.equal(JSON.stringify(layout), before); // pure
        sound(next, layout.length, what);
        const was = new Map(layout.map((l) => [l.i, l]));
        const wider = new Set<number>();
        for (const l of next) {
          assert.ok(l.w >= min(l.i) && l.h >= low(l.i, l.w), `${what}: ${l.i} is ${l.w}x${l.h}`);
          const old = was.get(l.i)!;
          if (l.i === c.i) continue;
          if (l.w === old.w) assert.equal(l.h, old.h, `${what} changed the height of ${l.i}`);
          else assert.ok(l.h === old.h || l.h === low(l.i, l.w), `${what}: ${l.i} grew to ${l.h}`);
          if (l.w !== old.w) wider.add(old.y);
        }
        // Everyone who got another width stood in one row, the one the card went into.
        if (how < 2) assert.ok(wider.size <= 1, what);
        if (how === 2 || how === 4) assert.equal(wider.size, 0, what);
        if (n % 10 === 9) {
          const tidy = tidied(next, min, low, usual);
          sound(tidy, next.length, what);
          if (next.every((l) => l.h <= usual(l.i, l.w) + 2)) assert.ok(holes(tidy) <= holes(next), what);
          assert.deepEqual(tidied(tidy, min, low, usual), tidy, `${what}: tidying twice`);
          for (const l of tidy) assert.ok(l.w >= min(l.i) && l.h >= low(l.i, l.w) && l.h <= Math.max(usual(l.i, l.w) + 2, low(l.i, l.w)), `${what}: tidy ${l.i} ${l.w}x${l.h}`);
        }
        layout = next;
      }
    }
});

test("a card picked up, carried around and brought back leaves the board as it was", () => {
  const roll = dice(5);
  for (const { name, layout, min, low } of boards())
    for (const c of layout) {
      for (let n = 0; n < 5; n++) dropped(layout, c, { x: roll() * 11.9, y: roll() * 25 }, min, low);
      assert.deepEqual(dropped(layout, c, { x: c.x + c.w / 2, y: c.y + c.h / 2 }, min, low), layout, name);
    }
});

test("every starting board is tidy, without a gap, and no card is smaller or much taller than it should be", () => {
  for (const { name, layout, min, low, usual } of boards()) {
    sound(layout, layout.length, name);
    assert.deepEqual([gaps(layout), holes(layout)], [0, 0], name);
    assert.deepEqual(tidied(layout, min, low, usual), layout, name);
    for (const l of layout) assert.ok(l.w >= min(l.i) && l.h >= low(l.i, l.w) && l.h <= usual(l.i, l.w) + 2, `${name} ${l.i} ${l.w}x${l.h}`);
  }
});

test("the sizes make sense together", () => {
  for (const [type, { size, needs }] of Object.entries(SIZES)) {
    assert.ok(size[0] >= narrowest(type) && size[1] >= lowest(type, size[0]), type);
    needs.slice(1).forEach(([w, h], n) => assert.ok(w > needs[n][0] && h < needs[n][1], `${type}: wider needs less height`));
  }
});
