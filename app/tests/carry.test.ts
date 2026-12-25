import assert from "node:assert/strict";
import { test } from "node:test";
import type { Workspace } from "../src/lib/api.ts";
import { carriedOver, typedIn } from "../src/workspace/carry.ts";
import { MAX_PANELS } from "../src/workspace/boards.ts";
import { createSaver } from "../src/workspace/save.ts";

const card = (id: string, type: string, config = {}) => ({ id, type, title: null, config });
const board = (...panels: ReturnType<typeof card>[]): Workspace => ({ version: 3, id: "home", name: "Home", panels, layout: panels.map((p, n) => ({ i: p.id, x: 0, y: n * 8, w: 8, h: 8 })), boards: [], active: "home" });
const todo = (...items: string[]) => card("t", "todo", { items: items.map((x) => ({ id: x, text: x, done: false })) });
const texts = (config: Record<string, unknown>) => (config.items as { text: string }[]).map((i) => i.text);

test("what was typed in both windows ends up in both", () => {
  const start = board(todo("a", "b"), card("n", "notes", { text: "one" }));
  const mine = board(todo("a", "b", "mine"), card("n", "notes", { text: "one" }));
  const theirs = board(todo("b", "theirs"), card("n", "notes", { text: "one, two" }));
  const { boards } = carriedOver(theirs, mine, typedIn(start));
  assert.deepEqual(texts(boards[0].panels[0].config), ["b", "theirs", "mine"]); // "a" was taken off there
  assert.equal(boards[0].panels[1].config.text, "one, two"); // nothing was typed in it here
});

test("a card taken away there comes back when something was typed in it here, and not otherwise", () => {
  const start = board(todo("a"), card("n", "notes", { text: "plan" }), card("s", "systems"));
  const mine = board(todo("a", "new"), card("n", "notes", { text: "plan" }), card("s", "systems"));
  const { boards } = carriedOver(board(card("b", "brief")), mine, typedIn(start));
  assert.deepEqual(boards[0].panels.map((p) => p.id), ["b", "t"]);
  assert.deepEqual(boards[0].layout.map((l) => l.i), ["b", "t"]);
});

test("two notes that say different things are both kept", () => {
  const start = board(card("n", "notes", { text: "plan" }));
  const { boards } = carriedOver(board(card("n", "notes", { text: "plan A" })), board(card("n", "notes", { text: "plan B" })), typedIn(start));
  assert.deepEqual(boards[0].panels.map((p) => [p.title, p.config.text]), [[null, "plan A"], ["Notes (typed here)", "plan B"]]);
});

test("numbers from both windows are joined by day", () => {
  const n = (...points: [string, number][]) => card("n", "numbers", { numbers: [{ id: "x", name: "Orders", unit: "", goal: null, points }] });
  const { boards } = carriedOver(board(n(["2026-12-01", 1], ["2026-12-03", 3])), board(n(["2026-12-01", 1], ["2026-12-02", 2])), typedIn(board(n(["2026-12-01", 1]))));
  assert.deepEqual((boards[0].panels[0].config.numbers as { points: unknown }[])[0].points, [["2026-12-01", 1], ["2026-12-02", 2], ["2026-12-03", 3]]);
});

test("on a full board there is still a place for it", () => {
  const full = board(...Array.from({ length: MAX_PANELS }, (_, i) => card(`c${i}`, "notes", { text: `${i}` })));
  const { boards, active } = carriedOver(full, board(todo("mine")), {});
  assert.equal(active, "home");
  assert.deepEqual(boards[1].panels.map((p) => p.id), ["t"]);
});

test("after a reload, what another window kept from being saved is still there to put back", () => {
  const items = new Map<string, string>();
  const store = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
  const put = () => Promise.reject(new Error("changed in another window"));
  const start = { ...board(todo("a")), rev: "r1" };
  const quiet = { onSaved: () => undefined, onError: () => undefined };
  createSaver(put, store).schedule({ id: "u", workspace: start }, board(todo("a", "mine")), quiet);
  const after = createSaver(put, store);
  const me = { id: "u", workspace: { ...board(todo("a", "theirs")), rev: "r9" } };
  const left = after.left(me);
  assert.deepEqual(texts(carriedOver(me.workspace, left!.ws, left!.before).boards[0].panels[0].config), ["a", "theirs", "mine"]);
  assert.equal(after.left({ ...me, workspace: start }), null); // still fits: it is simply sent
  assert.equal(after.left({ ...me, role: "gtm" }), null);
});
