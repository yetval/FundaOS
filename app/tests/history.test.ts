import assert from "node:assert/strict";
import { test } from "node:test";
import { gaps } from "../src/workspace/arrange.ts";
import type { Board } from "../src/workspace/boards.ts";
import * as history from "../src/workspace/history.ts";
import * as undo from "../src/workspace/undo.ts";

const panel = (id: string, config = {}) => ({ id, type: "notes", title: null as string | null, config: config as Record<string, unknown> });
const at = (i: string, x: number, y: number, w = 4, h = 4) => ({ i, x, y, w, h });
const board: Board = { id: "home", name: "Home", panels: [panel("a", { text: "one" }), panel("b")], layout: [at("a", 0, 0), at("b", 4, 0, 8)] };
const step = (before: Board, added: string[] = [], offer?: number) => ({ boardId: "home", before, added, at: 0, offer });

test("undoing a move, a color and a name keeps what was written since", () => {
  const now: Board = {
    ...board,
    panels: [{ ...panel("a", { text: "two", tint: "blue", bare: true }), title: "Plan" }, panel("b")],
    layout: [at("b", 0, 0, 8), at("a", 8, 0)],
  };
  const back = history.restored(now, step(board));
  assert.deepEqual(back.layout, board.layout);
  assert.equal(back.panels[0].title, null);
  assert.deepEqual(back.panels[0].config, { text: "two" });
});

test("undoing a removal brings the card back as it was, or as it saved last", () => {
  const now: Board = { ...board, panels: [panel("b")], layout: [at("b", 0, 0, 12)] };
  assert.deepEqual(history.restored(now, step(board)), board);
  assert.equal(history.restored(now, step(board), [panel("a", { text: "late" })]).panels[0].config.text, "late");
});

test("a terminal whose program has ended never starts it again by itself", () => {
  const term = { ...panel("t", { command: "claude", autostart: true }), type: "terminal" };
  const before: Board = { ...board, panels: [term], layout: [at("t", 0, 0)] };
  const now: Board = { ...board, panels: [], layout: [] };
  assert.deepEqual(history.restored(now, step(before)).panels[0].config, { command: "claude", autostart: false });
  assert.equal(history.restored(now, step(before), [term]).panels[0].config.autostart, true); // still running
});

test("undoing an added card takes it off, and one that came from elsewhere stays", () => {
  const now: Board = { ...board, panels: [...board.panels, panel("new"), panel("fix")], layout: [...board.layout, at("new", 0, 4), at("fix", 4, 4)] };
  const back = history.restored(now, step(board, ["new"]));
  assert.deepEqual(back.panels.map((p) => p.id), ["a", "b", "fix"]);
  assert.deepEqual(back.layout.map((l) => l.i), ["a", "b", "fix"]);
  assert.equal(gaps(back.layout), 0);
});

test("redo is the way back from an undo, for a card added or removed", () => {
  const added: Board = { ...board, panels: [...board.panels, panel("new")], layout: [...board.layout, at("new", 0, 4)] };
  const undone = history.restored(added, step(board, ["new"]));
  assert.deepEqual(history.restored(undone, history.opposite(added, undone, 1)), added);
  const removed: Board = { ...board, panels: [panel("b")], layout: [at("b", 0, 0, 12)] };
  const back = history.restored(removed, step(board));
  const again = history.opposite(removed, back, 1);
  assert.deepEqual(again.added, ["a"]);
  assert.deepEqual(history.restored(back, again), removed);
});

test("a new change ends redo, and a step undone from its toast is forgotten", () => {
  let h = history.record(history.EMPTY, step(board, [], 7));
  h = history.record(h, step(board));
  assert.equal(h.past.length, 2);
  assert.equal(history.record({ past: [], future: h.past }, step(board)).future.length, 0);
  assert.deepEqual(history.forget(h, 7).past, [h.past[1]]);
  for (let i = 0; i < 200; i++) h = history.record(h, step(board));
  assert.equal(h.past.length, 100);
});

test("a withdrawn offer gives its cards back once, and never lets go of them", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gone: string[] = [];
  const id = undo.offer({ label: "a", panels: [panel("a")], putBack: (d) => d }, (ps) => gone.push(...ps.map((p) => p.id)));
  undo.changeRemoved("a", (p) => ({ ...p, title: "late" }));
  assert.deepEqual(undo.withdraw(id).map((p) => p.title), ["late"]);
  assert.deepEqual([undo.withdraw(id), undo.withdraw(undefined)], [[], []]);
  t.mock.timers.tick(undo.LONG_UNDO_MS);
  assert.deepEqual([gone, undo.latest()], [[], null]);
  // One without a toast isn't what Z takes back, and lets go when its time is up.
  undo.offer({ label: "", panels: [panel("b")], putBack: (d) => d, quiet: true }, (ps) => gone.push(...ps.map((p) => p.id)));
  assert.equal(undo.latest(), null);
  t.mock.timers.tick(undo.UNDO_MS);
  assert.deepEqual(gone, ["b"]);
});
