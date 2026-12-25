import assert from "node:assert/strict";
import { test } from "node:test";
import { risen } from "../src/workspace/arrange.ts";
import { activeBoard, MAX_PANELS, toBoards, type Board } from "../src/workspace/boards.ts";
import { BUSINESS_TYPES, buildWorkspace } from "../src/workspace/catalog.ts";
import { EMPTY, record } from "../src/workspace/history.ts";
import * as steps from "../src/workspace/steps.ts";
import { holdsTyped, keepTyped } from "../src/workspace/typed.ts";
import * as undo from "../src/workspace/undo.ts";

const card = (type: string, config = {}, id = type) => ({ id, type, title: null, config });
const board = (panels: Board["panels"]): Board => ({ id: "home", name: "Home", panels, layout: panels.map((p, n) => ({ i: p.id, x: 0, y: n * 5, w: 4, h: 5 })) });

test("a card holds something typed only when the founder typed it", () => {
  for (const { id } of BUSINESS_TYPES) for (const role of ["ceo", "engineer", "gtm"] as const) assert.equal(buildWorkspace(id, role).panels.some(holdsTyped), false, `${id} ${role}`);
  assert.equal(holdsTyped(card("notes", { text: "  " })), false);
  assert.equal(holdsTyped(card("notes", { text: "plan" })), true);
  assert.equal(holdsTyped(card("todo", { items: [{ id: "a", text: "x", done: true }] })), true);
  const number = { id: "n1", name: "Orders", unit: "", goal: null, points: [] };
  assert.equal(holdsTyped(card("numbers", { numbers: [{ ...number, points: [["2026-12-01", 3]] }] })), true);
  assert.equal(holdsTyped(card("numbers", { numbers: [{ ...number, name: "Pilots" }] })), true);
  assert.equal(holdsTyped(card("links", { links: [{ label: "Wiki", url: "https://wiki.example.com" }] })), true);
  assert.equal(holdsTyped(card("terminal", { command: "npm run dev" })), true);
  assert.equal(holdsTyped(card("terminal", { command: "claude 'a bug report'", cwd: "~/x", once: true })), false);
  assert.equal(holdsTyped(card("brief", { tint: "blue" })), false);
});

test("a reset board keeps every card with something typed in it, in the place of the new one when there is one", () => {
  const before = board([card("notes", { text: "the plan" }), card("todo", { items: [{ id: "a", text: "call", done: false }] }), card("ask"), card("notes", {}, "blank")]);
  const fresh = buildWorkspace("saas", "ceo");
  const next = keepTyped(before, fresh);
  assert.equal(next.panels.find((p) => p.id === "notes"), before.panels[0]);
  assert.equal(next.panels.filter((p) => p.type === "todo").length, 1);
  assert.equal(next.panels.find((p) => p.type === "todo"), before.panels[1]);
  assert.ok(!next.panels.some((p) => p.type === "ask" || p.id === "blank"));
  assert.deepEqual(next.panels.map((p) => p.id).sort(), next.layout.map((l) => l.i).sort());
  assert.deepEqual(risen(next.layout).map((l) => l.y), risen(next.layout).map((l) => next.layout.find((n) => n.i === l.i)!.y));
  assert.equal(activeBoard(toBoards({ version: 3, ...next })).layout.length, next.panels.length);
});

test("a full board of notes loses none of them", () => {
  const notes = Array.from({ length: MAX_PANELS }, (_, n) => card("notes", { text: `note ${n}` }, `n${n}`));
  const next = keepTyped(board(notes), buildWorkspace("saas", "ceo"));
  assert.equal(next.panels.length, MAX_PANELS);
  assert.equal(next.panels.filter((p) => p.type === "notes").length, MAX_PANELS);
});

test("what can be undone outlives the screen, and ends when another role's boards open", () => {
  steps.set(record(EMPTY, { boardId: "home", before: board([]), added: [], at: 0 }));
  assert.equal(steps.now().past.length, 1);
  undo.endAll();
  assert.equal(steps.now(), EMPTY);
});
