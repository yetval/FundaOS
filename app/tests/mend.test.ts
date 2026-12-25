import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_ROWS, risen } from "../src/workspace/arrange.ts";
import { activeBoard, addPanel, toBoards, toWorkspace } from "../src/workspace/boards.ts";
import { PANEL_BY_TYPE } from "../src/workspace/catalog.ts";
import { mended } from "../src/workspace/mend.ts";
import { createSaver } from "../src/workspace/save.ts";
import type { Workspace } from "../src/lib/api.ts";

const panel = (id: string, config = {}) => ({ id, type: id, title: null, config });
const at = (i: string, x: number, y: number, w: number, h: number) => ({ i, x, y, w, h });

/** What three moves made of the first board, before cards kept their height. The server refused it. */
const burst: Workspace = {
  version: 2,
  id: "home",
  name: "Home",
  active: "home",
  panels: [panel("brief"), panel("runway"), panel("metrics"), panel("inbox"), panel("meetings"), panel("systems"), panel("raise"), panel("investors"), panel("todo", { items: [{ id: "a", text: "call the bank", done: false }] })],
  layout: [at("raise", 0, 0, 4, 24), at("brief", 4, 0, 4, 8), at("systems", 8, 0, 4, 51), at("inbox", 0, 24, 8, 7), at("meetings", 4, 8, 4, 5), at("runway", 4, 13, 4, 11), at("todo", 0, 31, 8, 6), at("investors", 0, 37, 8, 14), at("metrics", 0, 51, 12, 3)],
  boards: [{ id: "two", name: "Two", panels: [{ ...panel("notes"), config: { text: "keep me" } }], layout: [at("notes", 0, 0, 4, 60)] }],
};

test("a board that burst opens with every card, every word and heights a person would choose", () => {
  const ws = mended(burst);
  assert.deepEqual(ws.panels, burst.panels);
  assert.deepEqual(ws.boards![0].panels, burst.boards![0].panels);
  const h = Object.fromEntries(ws.layout.map((l) => [l.i, l.h]));
  assert.deepEqual([h.systems, h.raise, h.investors, h.brief], [3, 5, 3, 8]);
  assert.equal(ws.boards![0].layout[0].h, 4);
  assert.ok(Math.max(...ws.layout.map((l) => l.y + l.h)) <= 40);
  assert.deepEqual(risen(ws.layout).map((l) => l.y).sort(), ws.layout.map((l) => l.y).sort());
  assert.equal(mended(ws), ws); // once
});

test("a board that is fine is left alone, and so is a high card made on purpose", () => {
  const fine: Workspace = { version: 1, panels: [panel("brief"), panel("terminal")], layout: [at("brief", 0, 0, 12, 8), at("terminal", 0, 8, 12, 22)] };
  assert.equal(mended(fine), fine);
  // Saved since cards keep their height, anything the founder chose stays.
  const high: Workspace = { version: 3, panels: [panel("systems")], layout: [at("systems", 0, 0, 4, 30)] };
  assert.equal(mended(high), high);
});

test("boards saved with the sizes cards had before keep them, and only what would be cut is lifted", () => {
  // The first board of a SaaS CEO until the cards got lower.
  const saas: Workspace = {
    version: 3,
    panels: ["brief", "runway", "inbox", "meetings", "metrics", "raise", "investors", "systems", "todo"].map((type) => panel(type)),
    layout: [at("brief", 0, 0, 8, 8), at("runway", 8, 0, 4, 8), at("inbox", 0, 8, 4, 5), at("meetings", 4, 8, 4, 5), at("metrics", 8, 8, 4, 5), at("raise", 0, 13, 4, 7), at("investors", 4, 13, 4, 3), at("systems", 8, 13, 4, 3), at("todo", 4, 16, 8, 4)],
  };
  assert.equal(mended(saas), saas);
  // Go-to-market had the revenue seven wide. In a small window that needs a row more, and what is under it moves down.
  const gtm: Workspace = { version: 1, panels: [panel("metrics"), panel("raise"), panel("todo")], layout: [at("metrics", 0, 0, 7, 3), at("raise", 7, 0, 5, 7), at("todo", 0, 3, 7, 4)] };
  assert.deepEqual(mended(gtm).layout, [at("metrics", 0, 0, 7, 4), at("raise", 7, 0, 5, 7), at("todo", 0, 4, 7, 4)]);
});

test("cards too low for what they hold, off the board, on top of each other or without a place get one", () => {
  const odd: Workspace = {
    version: 1,
    panels: [panel("runway"), panel("brief"), panel("todo"), panel("weather")],
    layout: [at("runway", 0, 0, 4, 5), at("brief", 2, 1, 8, 1), at("weather", 11, 0, 4, 4), at("gone", 0, 0, 4, 4)],
  };
  const ws = mended(odd);
  const by = Object.fromEntries(ws.layout.map((l) => [l.i, l]));
  assert.deepEqual(Object.keys(by).sort(), ["brief", "runway", "todo", "weather"]);
  assert.deepEqual([by.runway.h, by.brief.h, by.weather.x], [7, 6, 8]);
  for (const a of ws.layout) for (const b of ws.layout) assert.ok(a.i >= b.i || a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h, `${a.i} over ${b.i}`);
});

test("a board stuck on this computer is mended before it is sent, and what was typed gets there", async () => {
  const items = new Map<string, string>([["fundaos.unsavedBoards::u", JSON.stringify({ place: "", user: "u", known: ["r1"], ws: { ...burst, rev: "r2" } })]]);
  const store = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
  const sent: Workspace[] = [];
  const put = async (ws: Workspace) => {
    if ([ws, ...(ws.boards ?? [])].some((b) => b.layout.some((l) => l.h > MAX_ROWS))) throw new Error("Input should be less than or equal to 40");
    sent.push(ws);
    return { workspace: ws };
  };
  const saver = createSaver(put, store, () => "", mended);
  const me = { id: "u", workspace: { ...burst, layout: [], panels: [], boards: [], rev: "r1" } };
  assert.match(JSON.stringify(saver.current(me)), /call the bank/);
  saver.resume(me, { onSaved: () => undefined, onError: (e) => assert.fail(e) });
  await saver.flush();
  assert.match(JSON.stringify(sent), /call the bank.*keep me/);
  assert.equal(items.size, 0);
});

test("a new terminal is never squeezed into a gap", () => {
  const board = activeBoard(toBoards({ version: 3, panels: [panel("brief"), panel("metrics")], layout: [at("brief", 0, 0, 8, 12), at("metrics", 0, 12, 12, 3)] }));
  const added = addPanel(board, { id: "t", type: "terminal", title: null, config: {} }, PANEL_BY_TYPE.terminal).layout.find((l) => l.i === "t");
  assert.deepEqual(added, at("t", 0, 15, 12, 9));
  assert.equal(toWorkspace({ active: "home", boards: [board] }).version, 3);
});
