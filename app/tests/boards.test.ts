import assert from "node:assert/strict";
import { test } from "node:test";
import * as b from "../src/workspace/boards.ts";
import { BUSINESS_TYPES, buildWorkspace, pack, PANEL_BY_TYPE } from "../src/workspace/catalog.ts";
import * as look from "../src/workspace/look.ts";
import * as undo from "../src/workspace/undo.ts";

const panel = (id: string, type = "notes", config = {}) => ({ id, type, title: null, config });
const at = (i: string, x: number, y: number, w = 4, h = 4) => ({ i, x, y, w, h });
const old = { version: 1, panels: [panel("a"), panel("c")], layout: [at("a", 0, 0), at("c", 0, 4)] };

test("a save from before there were several boards becomes the first board", () => {
  const doc = b.toBoards(old);
  assert.equal(doc.boards.length, 1);
  assert.equal(b.activeBoard(doc).name, "Home");
  assert.deepEqual(b.activeBoard(doc).panels, old.panels);
});

test("the first board stays where an older app looks for it", () => {
  const doc = b.addBoard(b.toBoards(old), "Build", { panels: [panel("t", "terminal")], layout: [at("t", 0, 0)] });
  const saved = b.toWorkspace(doc);
  assert.deepEqual([saved.panels, saved.layout], [old.panels, old.layout]);
  assert.deepEqual(b.toBoards(saved), doc);
  assert.equal(b.activeBoard(b.toBoards(saved)).name, "Build");
  // The older app writes the document back with only the first board changed.
  const edited = b.toBoards({ ...saved, panels: [panel("a")], layout: [at("a", 0, 0)] });
  assert.deepEqual(edited.boards.map((x) => x.panels.length), [1, 1]);
});

test("boards can be moved, removed and put back, and one always stays", () => {
  let doc = b.toBoards(old);
  assert.equal(b.removeBoard(doc, "home"), doc);
  doc = b.addBoard(b.addBoard(doc, "Two", { panels: [], layout: [] }), "", { panels: [], layout: [] });
  assert.deepEqual(doc.boards.map((x) => x.name), ["Home", "Two", "Board 3"]);
  const [, two] = doc.boards;
  const moved = b.moveBoard(doc, two.id, -1);
  assert.deepEqual(moved.boards.map((x) => x.name), ["Two", "Home", "Board 3"]);
  assert.equal(b.moveBoard(moved, two.id, -1), moved);
  const without = b.removeBoard(b.setActive(doc, two.id), two.id);
  assert.equal(b.activeBoard(without).name, "Board 3");
  assert.deepEqual(b.putBackBoard(without, two, 1), b.setActive(doc, two.id));
  for (let i = 0; i < 20; i++) doc = b.addBoard(doc, "x", { panels: [], layout: [] });
  assert.equal(doc.boards.length, b.MAX_BOARDS);
});

test("a removed panel goes back to its place, below nothing that was added since", () => {
  const before = b.activeBoard(b.toBoards(old));
  let board = b.applyLayout(b.removePanel(before, "a"), [at("c", 0, 0)]);
  board = b.addPanel(board, panel("new"), PANEL_BY_TYPE.notes);
  const back = b.putBackPanels(board, before, [panel("a", "notes", { text: "typed late" })]);
  assert.deepEqual(back.panels.map((p) => p.id), ["a", "c", "new"]);
  assert.equal(back.panels[0].config.text, "typed late");
  assert.deepEqual(back.layout.slice(0, 2), before.layout);
  assert.ok(back.layout[2].y >= 8);
});

test("positions from the grid never add or lose a panel", () => {
  const board = b.activeBoard(b.toBoards(old));
  assert.equal(b.applyLayout(board, [at("a", 0, 0), at("ghost", 4, 0)]), board);
  assert.deepEqual(b.applyLayout(board, [at("a", 4, 0)]).layout, [at("a", 4, 0), at("c", 0, 4)]);
});

test("a copied terminal never starts by itself or repeats a customer's text", () => {
  const start = { ...b.activeBoard(b.toBoards(old)), panels: [], layout: [] };
  const run = b.addOnTop(start, panel("t", "terminal", { command: "npm run dev", cwd: "~/x", autostart: true }), 10);
  const copy = b.duplicatePanel(run, "t", "t2");
  assert.deepEqual(copy.panels[1].config, { command: "npm run dev", cwd: "~/x", autostart: false });
  assert.deepEqual(copy.layout[1], at("t2", 0, 10, 12, 10));
  const fix = b.addOnTop(start, panel("t", "terminal", { command: "claude 'from a customer'", cwd: "~/x", once: true }), 10);
  assert.deepEqual(b.duplicatePanel(fix, "t", "t2").panels[1].config, { cwd: "~/x" });
  const single = b.addOnTop(start, panel("r", "runway"), 5);
  assert.equal(b.duplicatePanel(single, "r", "r2"), single);
});

test("undoing a cleared list keeps what was added and changed since", () => {
  const items = [{ id: "1", t: "a" }, { id: "2", t: "b" }];
  assert.deepEqual(b.putBackItems(items, [{ id: "2", t: "B" }, { id: "3", t: "c" }]), [items[0], { id: "2", t: "B" }, { id: "3", t: "c" }]);
});

test("removals undo newest first, and a panel is only let go when its time is up", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gone: string[] = [];
  let doc = b.toBoards(old);
  const remove = (id: string) => {
    const before = b.activeBoard(doc);
    undo.offer(
      { label: id, panels: before.panels.filter((p) => p.id === id), putBack: (d, ps) => b.changeBoard(d, before.id, (x) => b.putBackPanels(x, before, ps)) },
      (ps) => gone.push(...ps.map((p) => p.id)),
    );
    doc = b.changeBoard(doc, before.id, (x) => b.removePanel(x, id));
  };
  remove("a");
  t.mock.timers.tick(1000);
  remove("c");
  assert.equal(undo.changeRemoved("c", (p) => ({ ...p, title: "late" })), true);
  assert.equal(undo.changeRemoved("zzz", (p) => p), false);
  doc = undo.take(doc)!;
  assert.deepEqual(b.activeBoard(doc).panels.map((p) => p.title), ["late"]);
  assert.equal(undo.latest()?.label, "a");
  t.mock.timers.tick(undo.UNDO_MS);
  assert.deepEqual(gone, ["a"]);
  assert.equal(undo.take(doc), null);
});

test("a card can take any width without leaving the board, and tidying keeps every card", () => {
  const layout = [at("a", 8, 0), at("b", 0, 4), at("c", 0, 0)];
  assert.deepEqual(look.resized(layout, "a", 8)[0], at("a", 4, 0, 8));
  assert.deepEqual(look.resized(layout, "a", 12)[0], at("a", 0, 0, 12));
  const tidy = pack(look.readingOrder([at("a", 4, 6), at("b", 0, 0), at("c", 8, 0)]));
  assert.deepEqual(tidy, [at("b", 0, 0), at("c", 4, 0), at("a", 8, 0)]);
});

test("a color or title setting nobody offers is ignored", () => {
  assert.equal(look.tintOf(panel("a", "notes", { tint: "blue" })), "blue");
  assert.equal(look.tintOf(panel("a", "notes", { tint: "url(x)" })), "none");
  assert.equal(look.titleHidden(panel("a")), false);
});

test("every starting layout is one the server accepts, and SaaS stays as the demo needs it", () => {
  for (const { id } of BUSINESS_TYPES) {
    const ws = buildWorkspace(id);
    assert.equal(new Set(ws.panels.map((p) => p.id)).size, ws.panels.length);
    assert.ok(ws.panels.every((p) => PANEL_BY_TYPE[p.type] && b.fits(p.config)));
    assert.equal(buildWorkspace(id, "ceo").panels.length, ws.panels.length);
  }
  assert.deepEqual(buildWorkspace("saas").panels.map((p) => p.type), ["brief", "runway", "inbox", "meetings", "systems", "metrics", "github", "investors"]);
});

test("each role opens on the panels for its job", () => {
  const types = (role: "ceo" | "engineer" | "gtm") => buildWorkspace("saas", role).panels.map((p) => p.type);
  assert.ok(types("ceo").includes("runway") && types("ceo").includes("raise"));
  assert.deepEqual(types("engineer").slice(0, 2), ["issues", "ai_usage"]);
  assert.deepEqual(types("gtm").slice(0, 3), ["leads", "raise", "numbers"]);
  assert.ok(!types("gtm").includes("issues") && !types("engineer").includes("raise"));
  for (const role of ["ceo", "engineer", "gtm"] as const) assert.ok(types(role).every((t) => PANEL_BY_TYPE[t]));
});
