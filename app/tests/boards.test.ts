import assert from "node:assert/strict";
import { test } from "node:test";
import * as b from "../src/workspace/boards.ts";
import { BUSINESS_TYPES, buildWorkspace, PANEL_BY_TYPE, suggestedPanels } from "../src/workspace/catalog.ts";
import { readingOrder } from "../src/workspace/arrange.ts";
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
  const doc = b.addBoard(b.toBoards(old), "Build", { panels: [panel("t", "terminal")], layout: [at("t", 0, 0, 4, 8)] });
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

test("the toast takes back what it names, and Z the newest", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const putBack = (name: string) => (d: b.Boards) => b.changeBoard(d, "home", (x) => ({ ...x, name }));
  undo.offer({ label: "a", panels: [], putBack: putBack("a") }, undefined, undo.LONG_UNDO_MS);
  const first = undo.latest()!;
  undo.offer({ label: "b", panels: [], putBack: putBack("b") });
  assert.ok(undo.latest()!.at >= first.at);
  assert.equal(b.activeBoard(undo.take(b.toBoards(old), first.id)!).name, "a");
  assert.equal(undo.latest()?.label, "b");
  assert.equal(undo.take(b.toBoards(old), first.id), null); // once
  assert.equal(b.activeBoard(undo.take(b.toBoards(old))!).name, "b");
  // A whole card has longer than a line in a list.
  undo.offer({ label: "card", panels: [], putBack: putBack("a") }, undefined, undo.LONG_UNDO_MS);
  t.mock.timers.tick(undo.UNDO_MS + 1);
  assert.equal(undo.latest()?.label, "card");
  t.mock.timers.tick(undo.LONG_UNDO_MS);
  assert.equal(undo.latest(), null);
});

test("a card goes back to its place without undoing a move made since", () => {
  const before = { id: "home", name: "Home", panels: [panel("a"), panel("c"), panel("d")], layout: [at("a", 0, 0), at("c", 4, 0), at("d", 0, 4, 12)] };
  // "a" was removed, and "d" was then moved up and made smaller.
  const now = { ...before, panels: before.panels.slice(1), layout: [at("c", 4, 0), at("d", 8, 0, 4)] };
  const back = b.insertPanel(now, before, panel("a"));
  assert.deepEqual(back.panels.map((p) => p.id), ["a", "c", "d"]);
  assert.deepEqual(back.layout.find((l) => l.i === "a"), before.layout[0]);
  assert.deepEqual([back.layout[1].x, back.layout[1].w], [8, 4]);
  for (const l of back.layout.slice(0, 2)) assert.ok(l.y >= 4); // nothing under it. The grid lifts them again
  assert.equal(b.insertPanel(back, before, panel("a")), back);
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
  assert.deepEqual(buildWorkspace("saas").panels.map((p) => p.type), ["brief", "runway", "inbox", "meetings", "metrics", "systems", "investors", "github", "todo"]);
});

test("a first board opens on what needs the founder, wide enough to read, and never on an empty terminal", () => {
  for (const { id } of BUSINESS_TYPES) {
    const { panels, layout } = buildWorkspace(id, "ceo");
    assert.equal(panels[0].type, "brief", id);
    assert.ok(layout[0].w >= 8, id);
    for (const role of ["engineer", "gtm"] as const) {
      const board = buildWorkspace(id, role);
      const brief = board.panels.findIndex((p) => p.type === "brief");
      assert.ok(board.layout[brief].w >= 7, `${id} ${role}`);
      assert.ok(!board.panels.slice(0, brief).some((p) => p.type === "terminal"), `${id} ${role}`);
    }
  }
});

test("the list of a starting board is in the order it is read", () => {
  for (const { id } of BUSINESS_TYPES)
    for (const role of ["ceo", "engineer", "gtm"] as const) {
      const { panels, layout } = buildWorkspace(id, role);
      assert.deepEqual(readingOrder(layout).map((l) => l.i), panels.map((p) => p.id), `${id} ${role}`);
    }
});

/** Where a card ends in the window. The first one starts at 96, a row is 52 with the gap under it, and the gap is 16. */
const ends = (l: { y: number; h: number }) => 96 + (l.y + l.h) * 52 - 16;

test("every CEO finds Runway beside the brief, as the demo needs it, and both end on one line", () => {
  for (const { id } of BUSINESS_TYPES) {
    const { panels, layout } = buildWorkspace(id, "ceo");
    const [brief, runway] = ["brief", "runway"].map((type) => layout.find((l) => l.i === panels.find((p) => p.type === type)!.id)!);
    assert.deepEqual([[brief.x, brief.y, brief.w], [runway.x, runway.y, runway.w], runway.h], [[0, 0, 8], [8, 0, 4], brief.h], id);
  }
});

test("the window the app opens in, 860 high, shows the cards that matter whole", () => {
  const first: Record<string, string[]> = {
    saas: ["inbox", "meetings", "metrics", "systems", "investors"],
    devtools: ["inbox", "meetings", "systems", "metrics"],
    ai: ["inbox", "meetings", "metrics", "systems"],
    marketplace: ["inbox", "metrics", "meetings", "numbers", "investors"],
    ecommerce: ["numbers", "systems", "inbox", "meetings", "links"],
    hardware: ["numbers", "investors", "inbox", "meetings", "notes"],
    services: ["numbers", "todo", "inbox", "meetings", "notes"],
    other: ["inbox", "meetings", "todo"],
    engineer: ["issues", "terminal", "systems", "github"],
    gtm: ["leads", "inbox", "metrics", "raise", "numbers"],
  };
  for (const [name, wanted] of Object.entries(first)) {
    const { panels, layout } = name === "engineer" || name === "gtm" ? buildWorkspace("saas", name) : buildWorkspace(name as "saas", "ceo");
    const whole = panels.filter((p) => ends(layout.find((l) => l.i === p.id)!) <= 860).map((p) => p.type);
    for (const type of ["brief", ...wanted]) assert.ok(whole.includes(type), `${name} ${type}`);
  }
});

test("starting boards stand on one line: two thirds and a third, or thirds", () => {
  for (const { id } of BUSINESS_TYPES)
    for (const role of ["ceo", "engineer", "gtm"] as const)
      for (const l of buildWorkspace(id, role).layout) assert.ok([4, 8].includes(l.w) && l.x % 4 === 0, `${id} ${role} ${l.i} ${l.x} ${l.w}`);
});

test("a card is called what its page is called", () => {
  assert.deepEqual([PANEL_BY_TYPE.raise.name, PANEL_BY_TYPE.investors.name], ["Investors", "Investor update"]);
  // A name is only saved when the founder typed it, so theirs stays.
  assert.ok(buildWorkspace("saas", "ceo").panels.every((p) => p.title === null));
});

test("each role opens on the panels for its job", () => {
  const types = (role: "ceo" | "engineer" | "gtm") => buildWorkspace("saas", role).panels.map((p) => p.type);
  assert.ok(types("ceo").includes("runway") && types("ceo").includes("raise"));
  assert.deepEqual(types("engineer").slice(0, 3), ["brief", "issues", "terminal"]);
  assert.ok(suggestedPanels("saas", "engineer").has("ai_usage"));
  assert.deepEqual(types("gtm").slice(0, 3), ["brief", "leads", "inbox"]);
  assert.ok(!types("gtm").includes("issues") && !types("engineer").includes("raise"));
  for (const role of ["ceo", "engineer", "gtm"] as const) assert.ok(types(role).every((t) => PANEL_BY_TYPE[t]));
});
