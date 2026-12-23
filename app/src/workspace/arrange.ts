import type { WorkspaceLayoutItem } from "../lib/api";

/*
 * Moving and sizing cards without leaving holes. Everything here is pure and works in grid units.
 * `min` gives the narrowest a card can be.
 */

type Item = WorkspaceLayoutItem;
type Min = (id: string) => number;
export type Direction = "left" | "right" | "up" | "down";

export const COLS = 12;

/** The same cards from top to bottom, left to right. */
export const readingOrder = (layout: readonly Item[]): Item[] => [...layout].sort((a, b) => a.y - b.y || a.x - b.x);

const sum = (cards: Item[], of: (c: Item) => number) => cards.reduce((total, c) => total + of(c), 0);
const overlap = (a: Item, b: Item) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Stretches or shrinks a row to exactly `room`, each card in proportion. Their minimums have to fit in it. */
function fit(cards: Item[], room: number, x: number, min: Min): Item[] {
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
    const placed = { ...c, x, w: widths[n] };
    x += widths[n];
    return placed;
  });
}

/** The cards standing side by side with this one: same top, same height, edge to edge. */
function rowOf(layout: readonly Item[], card: Item): Item[] {
  const beside = layout.filter((l) => l !== card && l.y === card.y && l.h === card.h);
  const run = [card];
  for (let next; (next = beside.find((l) => l.x + l.w === run[0].x)); ) run.unshift(next);
  for (let next; (next = beside.find((l) => l.x === run[run.length - 1].x + run[run.length - 1].w)); ) run.push(next);
  return run;
}

/** Gives a card a new width. Its neighbors take up or give the difference, and one that no longer fits moves to a row below. */
export function resized(layout: readonly Item[], id: string, w: number, min: Min): Item[] {
  const card = layout.find((l) => l.i === id);
  if (!card || card.w === w) return [...layout];
  const run = rowOf(layout, card);
  const room = sum(run, (c) => c.w) - w;
  if (run.length === 1 || room < 0) return layout.map((l) => (l === card ? { ...l, w, x: Math.min(l.x, COLS - w) } : l));
  const kept: Item[] = [];
  const below: Item[] = [];
  for (const c of run) if (c !== card) (sum(kept, (k) => min(k.i)) + min(c.i) <= room ? kept : below).push(c);
  const start = run[0].x;
  const beside = kept.length ? fit(kept, room, 0, min) : [];
  let x = start;
  const placed = new Map<string, Item>();
  for (const c of run) {
    const now = c === card ? { ...c, w } : beside.find((k) => k.i === c.i);
    if (!now) continue;
    placed.set(c.i, { ...now, x });
    x += now.w;
  }
  const under = card.y + card.h;
  if (below.length) for (const c of fit(below, sum(run, (r) => r.w), start, min)) placed.set(c.i, { ...c, y: under });
  return layout.map((l) => placed.get(l.i) ?? (below.length && l.y >= under ? { ...l, y: l.y + card.h } : l));
}

/** Empty cells with a card somewhere below them, and the ones left open at the end of a row. */
export function holes(layout: readonly Item[]): number {
  const bottom = layout.reduce((max, l) => Math.max(max, l.y + l.h), 0);
  let count = 0;
  for (let y = 0; y < bottom; y++)
    for (let x = 0; x < COLS; x++) {
      if (layout.some((l) => l.x <= x && x < l.x + l.w && l.y <= y && y < l.y + l.h)) continue;
      if (layout.some((l) => l.x <= x && x < l.x + l.w && l.y > y) || !layout.some((l) => l.x <= x && x < l.x + l.w)) count++;
      // Under the last card of a column: only a gap when the row beside it starts lower than that card ends.
      else if (!layout.some((l) => l.x <= x && x < l.x + l.w && l.y + l.h <= y && layout.some((o) => o !== l && o.y < l.y + l.h && o.y + o.h > y))) count++;
    }
  return count;
}

/** Drops every card into the highest place it fits, then lets cards grow into what stays empty beside and below them. */
function settled(layout: readonly Item[]): Item[] {
  const floor = new Array<number>(COLS).fill(0);
  const cards = readingOrder(layout).map((card) => {
    let x = 0;
    let y = Infinity;
    for (let at = 0; at + card.w <= COLS; at++) {
      const top = Math.max(...floor.slice(at, at + card.w));
      if (top < y) [x, y] = [at, top];
    }
    floor.fill(y + card.h, x, x + card.w);
    return { ...card, x, y };
  });
  const bottom = Math.max(0, ...floor);
  const free = (spot: Item, self: Item) => spot.x >= 0 && spot.x + spot.w <= COLS && spot.y + spot.h <= bottom && !cards.some((c) => c !== self && overlap(c, spot));
  for (const card of cards) while (free({ ...card, w: card.w + 1 }, card)) card.w++;
  for (const card of cards) while (free({ ...card, x: card.x - 1, w: card.w + 1 }, card)) (card.x--, card.w++);
  for (const card of cards) while (cards.some((c) => c.y >= card.y + card.h && c.x < card.x + card.w && card.x < c.x + c.w) && free({ ...card, h: card.h + 1 }, card)) card.h++;
  return cards;
}

/** Full rows in the order the cards are read, each row as high as its highest card. */
function inRows(layout: readonly Item[], min: Min): Item[] {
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
    const h = Math.max(...row.map((c) => c.h));
    const placed = fit(row, COLS, 0, min).map((c) => ({ ...c, y, h }));
    y += h;
    return placed;
  });
}

/** Closes the gaps with as little change as it can. A board without gaps stays as it is. */
export function tidied(layout: readonly Item[], min: Min): Item[] {
  const near = settled(layout);
  return holes(near) === 0 ? near : inRows(layout, min);
}

/** Where a new card goes: the first gap it fits in, a little narrower if that helps, or a new row. */
export function placed(layout: readonly Item[], card: { i: string; w: number; h: number }, narrowest: number): Item {
  const bottom = layout.reduce((max, l) => Math.max(max, l.y + l.h), 0);
  for (let y = 0; y < bottom; y++)
    for (let w = card.w; w >= Math.min(narrowest, card.w); w--)
      for (let x = 0; x + w <= COLS; x++) {
        const spot = { i: card.i, x, y, w, h: card.h };
        // Resting on something, or it would float up over the card above.
        const rests = y === 0 || layout.some((l) => l.y + l.h === y && l.x < x + w && x < l.x + l.w);
        if (rests && !layout.some((l) => overlap(l, spot))) return spot;
      }
  return { i: card.i, x: 0, y: bottom, w: card.w, h: card.h };
}

/** Moves a card one step by trading places with the card next to it on that side. */
export function moved(layout: readonly Item[], id: string, to: Direction, min: Min): Item[] {
  const card = layout.find((l) => l.i === id);
  if (!card) return [...layout];
  const flat = to === "left" || to === "right";
  const shared = (l: Item) => (flat ? Math.min(l.y + l.h, card.y + card.h) - Math.max(l.y, card.y) : Math.min(l.x + l.w, card.x + card.w) - Math.max(l.x, card.x));
  const away = (l: Item) => ({ left: card.x - (l.x + l.w), right: l.x - (card.x + card.w), up: card.y - (l.y + l.h), down: l.y - (card.y + card.h) })[to];
  const other = layout.filter((l) => l !== card && shared(l) > 0 && away(l) >= 0).sort((a, b) => away(a) - away(b) || shared(b) - shared(a))[0];
  if (!other) return [...layout];
  if (flat && other.y === card.y && other.h === card.h && away(other) === 0) {
    // Neighbors in one row keep their own widths.
    const [first, second] = to === "left" ? [card, other] : [other, card];
    const x = Math.min(card.x, other.x);
    return layout.map((l) => (l === first ? { ...l, x } : l === second ? { ...l, x: x + first.w } : l));
  }
  const into = (l: Item, spot: Item) => {
    const w = Math.max(spot.w, min(l.i));
    return { ...l, x: Math.min(spot.x, COLS - w), y: spot.y, w, h: spot.h };
  };
  return layout.map((l) => (l === card ? into(l, other) : l === other ? into(l, card) : l));
}

export const canMove = (layout: readonly Item[], id: string, to: Direction, min: Min) => moved(layout, id, to, min).some((l, n) => l !== layout[n]);
