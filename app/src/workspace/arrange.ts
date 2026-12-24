import type { WorkspaceLayoutItem } from "../lib/api";

/*
 * Moving and sizing cards without leaving holes. Everything here is pure and works in grid units.
 * `min` gives the narrowest a card can be, `low` the lowest.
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
        if (!rests || layout.some((l) => overlap(l, spot))) continue;
        // A sliver beside it would be of no use to anyone.
        let room = 0;
        while (room < 3 && x + w + room < COLS && !layout.some((l) => overlap(l, { ...spot, x: x + w + room, w: 1 }))) room++;
        return room < 3 ? { ...spot, w: w + room } : spot;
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

// ---- Never a hole: what every change by hand goes through ----

const inside = (l: Item, at: { x: number; y: number }) => at.x >= l.x && at.x < l.x + l.w && at.y >= l.y && at.y < l.y + l.h;
const covers = (l: Item, x: number, y: number) => l.x <= x && x < l.x + l.w && l.y <= y && y < l.y + l.h;
const isGap = (layout: readonly Item[], x: number, y: number) => !layout.some((l) => covers(l, x, y)) && layout.some((l) => l.x <= x && x < l.x + l.w && l.y > y);

/** Empty cells with a card somewhere below them. The end of the board can stay open, like the end of a page. */
export function gaps(layout: readonly Item[]): number {
  const bottom = layout.reduce((max, l) => Math.max(max, l.y + l.h), 0);
  let count = 0;
  for (let y = 0; y < bottom; y++) for (let x = 0; x < COLS; x++) if (isGap(layout, x, y)) count++;
  return count;
}

/** How far down these cards reach in some columns. */
const floorOf = (layout: readonly Item[], x: number, w: number) => layout.reduce((max, l) => (l.x < x + w && x < l.x + l.w ? Math.max(max, l.y + l.h) : max), 0);

/** Every card as high as it goes in its own columns, the first in the list first. Cards that overlapped make way. */
function stacked(cards: readonly Item[]): Item[] {
  const done: Item[] = [];
  for (const card of cards) done.push({ ...card, y: floorOf(done, card.x, card.w) });
  return done;
}

/** Cards next to a gap grow into it, a column or a row at a time. */
function grown(cards: readonly Item[], still?: string): Item[] {
  const now = cards.map((c) => ({ ...c }));
  // Only into what is free, and only when that takes away some of a gap.
  const takes = (card: Item, x: number, y: number, w: number, h: number) => {
    if (x < 0 || x + w > COLS) return false;
    let gap = false;
    for (let cx = x; cx < x + w; cx++)
      for (let cy = y; cy < y + h; cy++) {
        if (now.some((c) => c !== card && covers(c, cx, cy))) return false;
        gap ||= isGap(now, cx, cy);
      }
    return gap;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const card of now) {
      if (card.i === still) continue;
      while (takes(card, card.x + card.w, card.y, 1, card.h)) (card.w++, (changed = true));
      while (takes(card, card.x - 1, card.y, 1, card.h)) (card.x--, card.w++, (changed = true));
      while (takes(card, card.x, card.y + card.h, card.w, 1)) (card.h++, (changed = true));
    }
  }
  return now;
}

/** A card that sits below a gap and is too wide for it gets narrower and moves up into it. */
function squeezed(cards: readonly Item[], min: Min, still?: string): Item[] {
  let best = [...cards];
  for (let left = gaps(best); left > 0; ) {
    const options: Item[][] = [];
    const bottom = best.reduce((max, l) => Math.max(max, l.y + l.h), 0);
    for (let y = 0; y < bottom && !options.length; y++)
      for (let x = 0; x < COLS; x++) {
        if (!isGap(best, x, y)) continue;
        let end = x;
        while (end < COLS && isGap(best, end, y)) end++;
        for (const c of best) {
          const from = Math.max(c.x, x);
          const w = Math.min(c.x + c.w, end) - from;
          if (c.i === still || c.y <= y || w < min(c.i) || w === c.w) continue;
          options.push(grown(stacked(readingOrder(best.map((l) => (l === c ? { ...l, x: from, w, y } : l)))), still));
        }
        x = end;
      }
    const next = options.map((o) => ({ o, n: gaps(o) })).sort((a, b) => a.n - b.n)[0];
    if (!next || next.n >= left) return best;
    [best, left] = [next.o, next.n];
  }
  return best;
}

/** A card takes the strip beside it when that is too narrow for any other card, or when nothing at all is on that side and the board goes on below. */
function snug(cards: readonly Item[], still?: string): Item[] {
  const now = cards.map((c) => ({ ...c }));
  const free = (card: Item, x: number) => x >= 0 && x < COLS && !now.some((c) => c !== card && c.x <= x && x < c.x + c.w && c.y < card.y + card.h && card.y < c.y + c.h);
  for (const card of now) {
    if (card.i === still) continue;
    let [left, right] = [0, 0];
    while (free(card, card.x - 1 - left)) left++;
    while (free(card, card.x + card.w + right)) right++;
    const last = !now.some((c) => c.y >= card.y + card.h);
    if (left > 2 && (last || left < card.x)) left = 0;
    if (right > 2 && (last || right < COLS - card.x - card.w)) right = 0;
    if (!left && !right) continue;
    const was = { ...card };
    Object.assign(card, { x: card.x - left, w: card.w + left + right });
    if (gaps(now)) Object.assign(card, was); // it would have hung over an open space
  }
  // With nothing at all on its left, a card starts at the left. Only where it would lie at the same height.
  for (const card of now) {
    let left = 0;
    while (free(card, card.x - 1 - left)) left++;
    if (!left || left < card.x || card.i === still) continue;
    const spot = { ...card, x: 0 };
    const others = now.filter((c) => c !== card);
    if (floorOf(others.filter((c) => c.y < card.y), 0, card.w) === card.y && !others.some((c) => overlap(c, spot))) {
      const was = card.x;
      card.x = 0;
      if (gaps(now)) card.x = was;
    }
  }
  return now;
}

/** Closes every gap, the cards nearest to it first. `still` keeps its size when that is possible. */
function closed(cards: readonly Item[], min: Min, still?: string): Item[] {
  const near = stacked(cards);
  if (!gaps(near)) return snug(near, still);
  const around = squeezed(grown(near, still), min, still);
  if (!gaps(around)) return snug(around, still);
  const all = squeezed(grown(near), min);
  return gaps(all) ? tidied(near, min) : snug(all);
}

/** Closes the gaps, and leaves a board without any alone. */
export const whole = (layout: readonly Item[], min: Min, still?: string): Item[] => (gaps(layout) ? closed(readingOrder(layout), min, still) : [...layout]);

/** The board without one card. What was around it takes its place. */
export const without = (layout: readonly Item[], id: string, min: Min): Item[] => closed(readingOrder(layout.filter((l) => l.i !== id)), min);

/**
 * Where everything goes when a card is let go at `at`: beside the card under it near that one's left or right edge,
 * above or below it otherwise. Works for a card on the board and for a new one.
 */
export function dropped(layout: readonly Item[], card: { i: string; w: number; h: number }, at: { x: number; y: number }, min: Min, low: Min = () => 1): Item[] {
  const own = layout.find((l) => l.i === card.i);
  if (own && inside(own, at)) return [...layout];
  const rest = own ? without(layout, card.i, min) : [...layout];
  const target = rest.find((l) => inside(l, at));

  if (target) {
    const run = rowOf(rest, target);
    const room = sum(run, (c) => c.w);
    const needed = sum(run, (c) => min(c.i));
    const edge = Math.min(target.w * 0.3, 2);
    const right = at.x > target.x + target.w - edge;
    if ((right || at.x < target.x + edge) && needed + min(card.i) <= room) {
      const w = Math.max(min(card.i), Math.min(card.w, room - needed));
      const beside = fit(run, room - w, 0, min);
      beside.splice(run.indexOf(target) + (right ? 1 : 0), 0, { i: card.i, x: 0, y: target.y, w, h: target.h });
      const h = Math.max(target.h, low(card.i));
      let x = run[0].x;
      const row = beside.map((c) => {
        const placed = { ...c, x, h };
        x += c.w;
        return placed;
      });
      return snug(closed(readingOrder([...rest.filter((l) => !run.includes(l)), ...row]), min, card.i));
    }
  }

  // Resting on what is above it. A little narrower when it would otherwise hang under something longer beside it.
  const y = target ? (at.y < target.y + target.h / 2 ? target.y : target.y + target.h) : Math.floor(at.y);
  const above = rest.filter((l) => l.y < y);
  const aim = target ?? { x: Math.max(0, Math.min(COLS - 1, Math.floor(at.x))), w: 1 };
  // Lined up with a card that is there, so it never straddles two of them.
  const edges = new Set([0, ...rest.flatMap((l) => [l.x, l.x + l.w])]);
  let spot = { x: target ? Math.min(aim.x, COLS - card.w) : 0, w: card.w, y: Infinity };
  for (let w = card.w; w >= (card.w === COLS ? COLS : Math.min(card.w, Math.max(min(card.i), aim.w))); w--) {
    const xs = Array.from({ length: COLS - w + 1 }, (_, x) => x)
      .filter((x) => (w >= aim.w ? x <= aim.x && x + w >= aim.x + aim.w : x >= aim.x && x + w <= aim.x + aim.w) && (w === aim.w || edges.has(x) || edges.has(x + w)))
      .sort((a, b) => Math.abs(a + w / 2 - at.x) - Math.abs(b + w / 2 - at.x));
    for (const x of xs) {
      const top = floorOf(above, x, w);
      if (top < spot.y) spot = { x, w, y: top };
    }
    if (spot.y <= y) break;
  }
  const placed = { i: card.i, x: spot.x, w: spot.w, h: card.h, y };
  return snug(closed([...readingOrder(above), placed, ...readingOrder(rest.filter((l) => l.y >= y))], min, card.i));
}

const mirrored = (layout: readonly Item[]) => layout.map((l) => ({ ...l, x: COLS - l.x - l.w }));

/** Moves the line at a card's right edge: everything beside it on that side takes up or gives the difference. Null when something there can't get that narrow. */
function split(layout: readonly Item[], card: Item, w: number, min: Min): Item[] | null {
  const line = card.x + card.w;
  const room = COLS - card.x - w;
  if (line >= COLS || room <= 0) return null;
  // The cards beside it, the ones beside those and the ones right under them. They are one block, and stay lined up with each other.
  const block = new Set<Item>([card]);
  const under = (l: Item, c: Item) => c !== card && l.y === c.y + c.h && l.x < c.x + c.w && c.x < l.x + l.w;
  for (const c of block) for (const l of layout) if (l.x >= line && !block.has(l) && ((l.y < c.y + c.h && c.y < l.y + l.h) || under(l, c))) block.add(l);
  const to = (x: number) => card.x + w + Math.round(((x - line) * room) / (COLS - line));
  const next = layout.map((l) => (l === card ? { ...l, w } : block.has(l) ? { ...l, x: to(l.x), w: to(l.x + l.w) - to(l.x) } : l));
  return next.every((l, n) => l.w >= min(l.i) || l.w >= layout[n].w) ? next : null;
}

/** The same, with the line on its other side giving the rest when this one can't give it all. */
function parted(layout: readonly Item[], id: string, w: number, min: Min): Item[] | null {
  const of = (l: readonly Item[]) => l.find((c) => c.i === id)!;
  const was = of(layout).w;
  for (let rest = 0; rest <= Math.max(0, w - was); rest++) {
    const right = w - rest === was ? [...layout] : split(layout, of(layout), w - rest, min);
    if (!right || !rest) {
      if (right) return right;
      continue;
    }
    const other = mirrored(right);
    const left = split(other, of(other), w, min);
    if (left) return mirrored(left);
  }
  return null;
}

/** Gives a card a new size, from its right or its left edge. A row stays level: when only one card in it would leave a hole, all get that height. */
export function stretched(layout: readonly Item[], id: string, size: { w: number; h: number }, min: Min, low: Min = () => 1, left = false): Item[] {
  const card = layout.find((l) => l.i === id);
  if (!card) return [...layout];
  let next = [...layout];
  if (size.w !== card.w) {
    const flat = rowOf(layout, card).length > 1;
    const flipped = left && !flat ? mirrored(layout) : layout;
    next = (!flat && parted(flipped, id, size.w, min)) || resized(flipped, id, size.w, min);
    if (flipped !== layout) next = mirrored(next);
  }
  // The card itself first, so what it now covers makes way and not the other way around.
  const order = (cards: Item[]) => [...cards].sort((a, b) => a.y - b.y || Number(b.i === id) - Number(a.i === id) || a.x - b.x);
  const now = next.find((l) => l.i === id)!;
  if (size.h === now.h) return closed(order(next), min, id);
  const alone = grown(stacked(order(next.map((l) => (l === now ? { ...l, h: size.h } : l)))), id);
  if (!gaps(alone)) return snug(alone, id);
  const run = rowOf(next, now);
  const h = Math.max(size.h, ...run.map((l) => low(l.i)));
  return closed(order(next.map((l) => (run.includes(l) ? { ...l, h } : l))), min, id);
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
