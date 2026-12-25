import type { WorkspaceLayoutItem } from "../lib/api";

/*
 * Moving and sizing cards. Everything here is pure and works in grid units: 12 columns, and rows of ROW pixels.
 *
 * The rules, so a board only ever changes where the founder changes it:
 * - A card nobody touched keeps its height. Nothing grows to fill a gap.
 * - Only the cards in the row a card is dropped into, or beside an edge that is pulled, change their width.
 * - Every card rests on the one above it, or on the top. Columns may end at different heights.
 * - No card gets smaller than what it needs, or taller than MAX_ROWS.
 *
 * `min` gives the narrowest a card can be, `low` the lowest at some width.
 */

type Item = WorkspaceLayoutItem;
type Min = (id: string) => number;
export type Low = (id: string, w: number) => number;
export type Direction = "left" | "right" | "up" | "down";

export const COLS = 12;
/** The server keeps no more, and nobody can see that much of one card. See api/app/routes/core.py. */
export const MAX_ROWS = 40;

const anyHeight: Low = () => 1;

/** The same cards from top to bottom, left to right. */
export const readingOrder = (layout: readonly Item[]): Item[] => [...layout].sort((a, b) => a.y - b.y || a.x - b.x);

const sum = (cards: readonly Item[], of: (c: Item) => number) => cards.reduce((total, c) => total + of(c), 0);
const bottomOf = (layout: readonly Item[]) => layout.reduce((max, l) => Math.max(max, l.y + l.h), 0);
const overlap = (a: Item, b: Item) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const covers = (l: Item, x: number, y: number) => l.x <= x && x < l.x + l.w && l.y <= y && y < l.y + l.h;
const same = (a: readonly Item[], b: readonly Item[]) => a.every((l, n) => l.x === b[n].x && l.y === b[n].y && l.w === b[n].w && l.h === b[n].h);

/** How far down these cards reach in some columns. */
const floorOf = (layout: readonly Item[], x: number, w: number) => layout.reduce((max, l) => (l.x < x + w && x < l.x + l.w ? Math.max(max, l.y + l.h) : max), 0);

/** Every card as high as it goes in its own columns, the first in the list first. Cards that overlapped make way. */
function stacked(cards: readonly Item[]): Item[] {
  const done: Item[] = [];
  for (const card of cards) done.push({ ...card, y: floorOf(done, card.x, card.w) });
  return done;
}

/** Puts every card on top of what is above it. */
export const risen = (layout: readonly Item[]): Item[] => stacked(readingOrder(layout));

const clamped = (h: number, least: number) => Math.min(MAX_ROWS, Math.max(least, h));

/** A card at another width. Its height stays, unless it would be too low for that width. One that was as low as it goes stays that. */
function atWidth(card: Item, w: number, low: Low): Item {
  if (w === card.w) return card;
  const [was, is] = [low(card.i, card.w), low(card.i, w)];
  return { ...card, w, h: clamped(card.h === was ? is : card.h, is) };
}

/** Stretches or shrinks a row to exactly `room`, each card in proportion. Their minimums have to fit in it. */
function fit(cards: Item[], room: number, x: number, min: Min, low: Low): Item[] {
  const total = sum(cards, (c) => c.w);
  const widths = cards.map((c) => Math.max(min(c.i), Math.floor((c.w / total) * room)));
  // Whole columns only: hand out what rounding left over, or take back what the minimums added.
  for (let left = room - widths.reduce((a, b) => a + b, 0); left !== 0; ) {
    const step = Math.sign(left);
    const at = widths
      .map((w, n) => ({ n, gap: (cards[n].w / total) * room - w }))
      .filter(({ n }) => step > 0 || widths[n] > min(cards[n].i))
      .sort((a, b) => step * (b.gap - a.gap))[0];
    if (!at) break;
    widths[at.n] += step;
    left -= step;
  }
  return cards.map((c, n) => {
    const placed = { ...atWidth(c, widths[n], low), x };
    x += widths[n];
    return placed;
  });
}

/** The cards standing side by side with this one: same top, edge to edge. */
function rowOf(layout: readonly Item[], card: Item): Item[] {
  const beside = layout.filter((l) => l !== card && l.y === card.y);
  const run = [card];
  for (let next; (next = beside.find((l) => l.x + l.w === run[0].x)); ) run.unshift(next);
  for (let next; (next = beside.find((l) => l.x === run[run.length - 1].x + run[run.length - 1].w)); ) run.push(next);
  return run;
}

// ---- Gaps ----

const isGap = (layout: readonly Item[], x: number, y: number) => !layout.some((l) => covers(l, x, y)) && layout.some((l) => l.x <= x && x < l.x + l.w && l.y > y);

/** Empty cells with a card somewhere below them. The end of the board can stay open, like the end of a page. */
export function gaps(layout: readonly Item[]): number {
  const bottom = bottomOf(layout);
  let count = 0;
  for (let y = 0; y < bottom; y++) for (let x = 0; x < COLS; x++) if (isGap(layout, x, y)) count++;
  return count;
}

/** Empty cells with a card somewhere below them, and the ones left open at the end of a row. */
export function holes(layout: readonly Item[]): number {
  const bottom = bottomOf(layout);
  let count = 0;
  for (let y = 0; y < bottom; y++)
    for (let x = 0; x < COLS; x++) {
      const column = layout.filter((l) => l.x <= x && x < l.x + l.w);
      if (column.some((l) => l.y <= y && y < l.y + l.h)) continue;
      if (column.some((l) => l.y > y) || !column.length) count++;
      // Under the last card of a column: only a gap when the row beside it starts lower than that card ends.
      else if (!column.some((l) => l.y + l.h <= y && layout.some((o) => o !== l && o.y < l.y + l.h && o.y + o.h > y))) count++;
    }
  return count;
}

// ---- Adding, removing and stepping ----

/** Where a new card goes: the first gap it fits in, a little narrower if that helps, or a new row. */
export function placed(layout: readonly Item[], card: { i: string; w: number; h: number }, narrowest: number, low: Low = anyHeight): Item {
  const bottom = bottomOf(layout);
  for (let y = 0; y < bottom; y++)
    for (let w = card.w; w >= Math.min(narrowest, card.w); w--)
      for (let x = 0; x + w <= COLS; x++) {
        const spot = { i: card.i, x, y, w, h: clamped(card.h, low(card.i, w)) };
        // Resting on something, or it would float up over the card above.
        const rests = y === 0 || layout.some((l) => l.y + l.h === y && l.x < x + w && x < l.x + l.w);
        if (!rests || layout.some((l) => overlap(l, spot))) continue;
        // A sliver beside it would be of no use to anyone.
        let room = 0;
        while (room < 3 && x + w + room < COLS && !layout.some((l) => overlap(l, { ...spot, x: x + w + room, w: 1 }))) room++;
        return room < 3 ? { ...spot, w: w + room } : spot;
      }
  return { i: card.i, x: 0, y: bottom, w: card.w, h: clamped(card.h, low(card.i, card.w)) };
}

/** The board without one card. What is below moves up, or the cards beside it take its width when nothing can. */
export function without(layout: readonly Item[], id: string, min: Min, low: Low = anyHeight): Item[] {
  const card = layout.find((l) => l.i === id);
  const rest = risen(layout.filter((l) => l.i !== id));
  if (!card) return rest;
  const run = rowOf(layout, card).filter((l) => l !== card);
  const empty = !rest.some((l) => overlap(l, card));
  const stayed = run.every((l) => rest.some((r) => r.i === l.i && r.y === l.y));
  // Only when the board goes on below: at its end, open space is fine.
  if (!run.length || !empty || !stayed || !layout.some((l) => l.y >= card.y + card.h)) return rest;
  const wide = new Map(fit(run, sum(run, (l) => l.w) + card.w, Math.min(card.x, run[0].x), min, low).map((l) => [l.i, l]));
  return risen(rest.map((l) => (wide.has(l.i) ? { ...wide.get(l.i)!, y: l.y } : l)));
}

/** Moves a card one step. To the side it trades places with its neighbor, up and down it goes past the next card. Every card keeps its size. */
export function moved(layout: readonly Item[], id: string, to: Direction): Item[] {
  const card = layout.find((l) => l.i === id);
  if (!card) return [...layout];
  const flat = to === "left" || to === "right";
  const shared = (l: Item) => (flat ? Math.min(l.y + l.h, card.y + card.h) - Math.max(l.y, card.y) : Math.min(l.x + l.w, card.x + card.w) - Math.max(l.x, card.x));
  const away = (l: Item) => ({ left: card.x - (l.x + l.w), right: l.x - (card.x + card.w), up: card.y - (l.y + l.h), down: l.y - (card.y + card.h) })[to];
  // The one next to it, and among several the one that starts at the same height.
  const others = layout.filter((l) => l !== card && shared(l) > 0 && away(l) >= 0).sort((a, b) => away(a) - away(b) || Number(b.y === card.y) - Number(a.y === card.y) || shared(b) - shared(a));
  const inPlace = (next: Item[]) => {
    const by = new Map(next.map((l) => [l.i, l]));
    return layout.map((l) => by.get(l.i)!);
  };
  if (flat) {
    const other = others[0];
    if (!other) return [...layout];
    const [from, until] = [Math.min(card.x, other.x), Math.max(card.x + card.w, other.x + other.w)];
    const [x, theirs] = to === "left" ? [from, until - other.w] : [until - card.w, from];
    return inPlace(risen(layout.map((l) => (l === card ? { ...l, x, y: other.y } : l === other ? { ...l, x: theirs, y: card.y } : l))));
  }
  const up = to === "up";
  const rest = readingOrder(layout.filter((l) => l !== card));
  for (const other of others) {
    // Past the whole of it: above everything that starts where it does, or below its last row.
    const y = up ? other.y : other.y + other.h;
    const next = stacked([...rest.filter((l) => l.y < y), card, ...rest.filter((l) => l.y >= y)]);
    const now = next.find((l) => l.i === id)!.y;
    const passed = next.find((l) => l.i === other.i)!.y;
    if (up ? now <= passed && now < card.y : now > passed) return inPlace(next);
  }
  return [...layout];
}

export const canMove = (layout: readonly Item[], id: string, to: Direction) => !same(moved(layout, id, to), layout);

// ---- Dropping ----

const inside = (l: Item, at: { x: number; y: number }) => at.x >= l.x && at.x < l.x + l.w && at.y >= l.y && at.y < l.y + l.h;

/** The open columns around a point, and whether something is below them. */
function opening(layout: readonly Item[], x: number, y: number): { from: number; until: number; closed: boolean } {
  const free = (col: number) => col >= 0 && col < COLS && !layout.some((l) => covers(l, col, y));
  let [from, until] = [x, x + 1];
  while (free(from - 1)) from--;
  while (free(until)) until++;
  return { from, until, closed: layout.some((l) => l.y > y && l.x < until && from < l.x + l.w) };
}

/**
 * The left column for a card of width `w` near `x`. On `about`, which is a card or an open space, it starts at the left
 * edge, ends at the right one, or stands a whole number of widths in. A wider one lines up with any card that is there.
 */
function lined(rest: readonly Item[], w: number, x: number, about: { x: number; w: number }): number {
  const end = about.x + about.w;
  const edges = new Set([0, COLS, about.x, end, ...rest.flatMap((l) => [l.x, l.x + l.w])]);
  const fits = (from: number) => (w <= about.w ? from >= about.x && from + w <= end && ((from - about.x) % w === 0 || from + w === end) : from <= about.x && from + w >= end && (edges.has(from) || edges.has(from + w)));
  const spots = Array.from({ length: COLS - w + 1 }, (_, n) => n).filter(fits);
  const near = (from: number) => Math.abs(from + w / 2 - x);
  return spots.sort((a, b) => near(a) - near(b))[0] ?? Math.max(0, Math.min(COLS - w, about.x));
}

/**
 * Where everything goes when a card is let go at `at`. `layout` is the board as it was when the card was picked up, and the
 * answer only depends on it and the pointer, so what is shown on the way is what happens.
 * Near the left or right edge of a card it goes beside that one, and the row makes room. Otherwise it goes above or
 * below it, or into the open space that is there. Works for a card on the board and for a new one.
 */
export function dropped(layout: readonly Item[], card: { i: string; w: number; h: number }, at: { x: number; y: number }, min: Min, low: Low = anyHeight): Item[] {
  const own = layout.find((l) => l.i === card.i);
  if (own && inside(own, at)) return [...layout];
  const size = own ?? card;
  const rest = readingOrder(layout.filter((l) => l !== own));
  const made = (x: number, w: number, y: number): Item => ({ ...atWidth({ i: card.i, x, y, w: size.w, h: clamped(size.h, low(card.i, size.w)) }, w, low), x, y });
  // In the order the cards came in.
  const back = (next: Item[]) => {
    const by = new Map(next.map((l) => [l.i, l]));
    return [...layout.map((l) => by.get(l.i)!), ...(own ? [] : [by.get(card.i)!])];
  };
  const put = (x: number, w: number, y: number) => back(stacked([...rest.filter((l) => l.y < y), made(x, w, y), ...rest.filter((l) => l.y >= y)]));

  const target = rest.find((l) => inside(l, at));
  if (target) {
    const run = rowOf(rest, target);
    // What is open at the end of the row is used before anyone gets narrower.
    const height = Math.min(...run.map((c) => c.h));
    const open = (x: number) => x >= 0 && x < COLS && !rest.some((l) => l.x <= x && x < l.x + l.w && l.y < target.y + height && target.y < l.y + l.h);
    let [from, until] = [run[0].x, run[run.length - 1].x + run[run.length - 1].w];
    while (open(from - 1)) from--;
    while (open(until)) until++;
    const room = until - from;
    const widths = sum(run, (c) => c.w);
    const needed = sum(run, (c) => min(c.i));
    const edge = Math.min(target.w * 0.3, 2);
    const right = at.x > target.x + target.w - edge;
    if ((right || at.x < target.x + edge) && needed + min(card.i) <= room) {
      const w = room - widths >= min(card.i) ? Math.min(size.w, room - widths) : Math.min(size.w, room - needed);
      const beside = widths + w <= room ? run : fit(run, room - w, 0, min, low);
      const n = run.indexOf(target) + (right ? 1 : 0);
      const row = [...beside.slice(0, n), made(0, w, target.y), ...beside.slice(n)];
      // With room to spare the cards on the left stay where they are.
      let x = Math.max(from, Math.min(run[0].x - (n === 0 ? w : 0), until - sum(row, (c) => c.w)));
      return back(risen([...rest.filter((l) => !run.includes(l)), ...row.map((c) => ({ ...c, x: (x += c.w) - c.w }))]));
    }
    return put(lined(rest, size.w, at.x, target), size.w, at.y < target.y + target.h / 2 ? target.y : target.y + target.h);
  }

  const [col, y] = [Math.max(0, Math.min(COLS - 1, Math.floor(at.x))), Math.max(0, Math.floor(at.y))];
  const gap = opening(rest, col, y);
  const room = gap.until - gap.from;
  // A card that is too wide for a gap between others gets narrower, if it can.
  if (gap.closed && room < size.w && room >= min(card.i)) return put(gap.from, room, y);
  return put(lined(rest, size.w, at.x, room >= size.w ? { x: gap.from, w: room } : { x: col, w: 1 }), size.w, y);
}

// ---- Sizing ----

/** Gives a card a new width. Its neighbors take up or give the difference, and one that no longer fits moves to a row below. */
export function resized(layout: readonly Item[], id: string, w: number, min: Min, low: Low = anyHeight): Item[] {
  const card = layout.find((l) => l.i === id);
  if (!card || card.w === w) return [...layout];
  const run = rowOf(layout, card);
  const room = sum(run, (c) => c.w) - w;
  if (run.length === 1 || room < 0) return layout.map((l) => (l === card ? { ...atWidth(l, w, low), x: Math.min(l.x, COLS - w) } : l));
  const kept: Item[] = [];
  const below: Item[] = [];
  for (const c of run) if (c !== card) (sum(kept, (k) => min(k.i)) + min(c.i) <= room ? kept : below).push(c);
  const start = run[0].x;
  const beside = kept.length ? fit(kept, room, 0, min, low) : [];
  let x = start;
  const spots = new Map<string, Item>();
  for (const c of run) {
    const now = c === card ? atWidth(c, w, low) : beside.find((k) => k.i === c.i);
    if (!now) continue;
    spots.set(c.i, { ...now, x });
    x += now.w;
  }
  const under = card.y + card.h;
  const extra = Math.max(0, ...below.map((c) => c.h));
  if (below.length) for (const c of fit(below, sum(run, (r) => r.w), start, min, low)) spots.set(c.i, { ...c, y: under });
  return layout.map((l) => spots.get(l.i) ?? (below.length && l.y >= under ? { ...l, y: l.y + extra } : l));
}

const mirrored = (layout: readonly Item[]) => layout.map((l) => ({ ...l, x: COLS - l.x - l.w }));

/** Moves the line at a card's right edge: everything beside it on that side takes up or gives the difference. Null when something there can't get that narrow. */
function split(layout: readonly Item[], card: Item, w: number, min: Min, low: Low): Item[] | null {
  const line = card.x + card.w;
  const room = COLS - card.x - w;
  if (line >= COLS || room <= 0) return null;
  // The cards beside it, the ones beside those and the ones right under them. They are one block, and stay lined up with each other.
  const block = new Set<Item>([card]);
  const under = (l: Item, c: Item) => c !== card && l.y === c.y + c.h && l.x < c.x + c.w && c.x < l.x + l.w;
  for (const c of block) for (const l of layout) if (l.x >= line && !block.has(l) && ((l.y < c.y + c.h && c.y < l.y + l.h) || under(l, c))) block.add(l);
  const to = (x: number) => card.x + w + Math.round(((x - line) * room) / (COLS - line));
  const next = layout.map((l) => (l === card ? atWidth(l, w, low) : block.has(l) ? { ...atWidth(l, to(l.x + l.w) - to(l.x), low), x: to(l.x) } : l));
  return next.every((l, n) => l.w >= min(l.i) || l.w >= layout[n].w) ? next : null;
}

/** The same, with the line on its other side giving the rest when this one can't give it all. */
function parted(layout: readonly Item[], id: string, w: number, min: Min, low: Low): Item[] | null {
  const of = (l: readonly Item[]) => l.find((c) => c.i === id)!;
  const was = of(layout).w;
  for (let rest = 0; rest <= Math.max(0, w - was); rest++) {
    const right = w - rest === was ? [...layout] : split(layout, of(layout), w - rest, min, low);
    if (!right || !rest) {
      if (right) return right;
      continue;
    }
    const other = mirrored(right);
    const left = split(other, of(other), w, min, low);
    if (left) return mirrored(left);
  }
  return null;
}

/** Gives a card a new size, from its right or its left edge. The cards beside it take up or give the width. Nobody else gets another height. */
export function stretched(layout: readonly Item[], id: string, size: { w: number; h: number }, min: Min, low: Low = anyHeight, left = false): Item[] {
  const card = layout.find((l) => l.i === id);
  if (!card) return [...layout];
  let next = [...layout];
  if (size.w !== card.w) {
    const run = rowOf(layout, card);
    const level = run.length > 1 && run.every((c) => c.h === card.h);
    const flipped = left && !level ? mirrored(layout) : layout;
    next = (!level && parted(flipped, id, size.w, min, low)) || resized(flipped, id, size.w, min, low);
    if (flipped !== layout) next = mirrored(next);
  }
  // Pulled only to the side, its height stays what it was, or what its new width needs.
  if (size.h !== card.h) next = next.map((l) => (l.i === id ? { ...l, h: clamped(size.h, low(id, l.w)) } : l));
  if (same(next, layout)) return [...layout];
  // The card itself first, so what it now covers makes way and not the other way around.
  const done = new Map(stacked([...next].sort((a, b) => a.y - b.y || Number(b.i === id) - Number(a.i === id) || a.x - b.x)).map((l) => [l.i, l]));
  return layout.map((l) => done.get(l.i)!);
}

/** The widths a card snaps to. Three quarters goes beside a quarter, two thirds beside a third. */
export const STOPS = [3, 4, 6, 8, 9, 12];

/** The nearest width to stop at. */
export const snapped = (w: number, narrowest: number) => STOPS.filter((s) => s >= narrowest).reduce((best, s) => (Math.abs(s - w) < Math.abs(best - w) ? s : best), COLS);

/** The next stop in one direction, or the same width at the end. */
export function nextStop(w: number, by: number, narrowest: number): number {
  const stops = STOPS.filter((s) => s >= narrowest && (by > 0 ? s > w : s < w));
  return (by > 0 ? stops[0] : stops[stops.length - 1]) ?? w;
}

// ---- Tidying ----

/** Rows a card may stand taller than usual to line up with the one beside it, after Tidy up. */
export const SPARE_ROWS = 2;

/** Drops every card into the highest place it fits, then lets cards widen into what stays empty beside them. */
function settled(layout: readonly Item[], low: Low): Item[] {
  const cards: Item[] = [];
  for (const card of readingOrder(layout)) {
    let [x, y] = [0, Infinity];
    for (let at = 0; at + card.w <= COLS; at++) {
      const top = floorOf(cards, at, card.w);
      if (top < y) [x, y] = [at, top];
    }
    cards.push({ ...card, x, y });
  }
  const bottom = bottomOf(cards);
  const free = (spot: Item, self: Item) => spot.x >= 0 && spot.x + spot.w <= COLS && spot.y + spot.h <= bottom && !cards.some((c) => c !== self && overlap(c, spot));
  const widths = cards.map((c) => c.w);
  for (const card of cards) {
    while (free({ ...card, w: card.w + 1 }, card)) card.w++;
    while (free({ ...card, x: card.x - 1, w: card.w + 1 }, card)) (card.x--, card.w++);
  }
  return risen(cards.map((c, n) => ({ ...atWidth({ ...c, w: widths[n] }, c.w, low), x: c.x })));
}

/** Full rows in the order the cards are read. */
function inRows(layout: readonly Item[], min: Min, low: Low): Item[] {
  const rows: Item[][] = [];
  for (const card of readingOrder(layout)) {
    const row = rows[rows.length - 1];
    if (row && sum(row, (c) => c.w) + card.w <= COLS) row.push(card);
    else rows.push([card]);
  }
  // A small card alone at the end borrows company from the row above it.
  const [before, last] = rows.slice(-2);
  if (last?.length === 1 && last[0].w < COLS / 2 && before.length > 2) last.unshift(before.pop()!);
  let y = 0;
  return rows.flatMap((row) => {
    const done = fit(row, COLS, 0, min, low).map((c) => ({ ...c, y }));
    y += Math.max(...done.map((c) => c.h));
    return done;
  });
}

/** Lets cards reach down to the next one, by a few rows at most. */
function levelled(layout: readonly Item[], usual: Low): Item[] {
  const cards = layout.map((c) => ({ ...c }));
  for (const card of cards) {
    const below = cards.filter((c) => c.y >= card.y + card.h && c.x < card.x + card.w && card.x < c.x + c.w);
    const reach = Math.min(...below.map((c) => c.y)) - card.y;
    if (reach > card.h && reach <= Math.min(MAX_ROWS, usual(card.i, card.w) + SPARE_ROWS)) card.h = reach;
  }
  return cards;
}

/**
 * Closes the gaps with as little change as it can, and gives every card that got too tall its usual height back.
 * A board that is tidy stays as it is.
 */
export function tidied(layout: readonly Item[], min: Min, low: Low = anyHeight, usual: Low = (id) => layout.find((l) => l.i === id)?.h ?? 1): Item[] {
  const most = (c: Item, spare: number) => clamped(c.h > usual(c.i, c.w) + spare ? usual(c.i, c.w) : c.h, low(c.i, c.w));
  let best = risen(layout.map((c) => ({ ...c, h: most(c, SPARE_ROWS) })));
  for (let round = 0; round < 8; round++) {
    let left = holes(best);
    let next: Item[] | null = null;
    const plain = best.map((c) => ({ ...c, h: most(c, 0) }));
    for (const way of left ? [best, risen(plain), settled(plain, low), risen(inRows(plain, min, low))] : [])
      for (const option of [way, levelled(way, usual)]) {
        const count = holes(option);
        if (count < left) [next, left] = [option, count];
      }
    if (!next) break;
    best = next;
  }
  const by = new Map(best.map((l) => [l.i, l]));
  return layout.map((l) => by.get(l.i)!);
}
