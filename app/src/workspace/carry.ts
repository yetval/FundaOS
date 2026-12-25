import type { Workspace, WorkspacePanel } from "../lib/api";
import { addBoard, addPanel, changeBoard, fits, isFull, MAX_BOARDS, toBoards, type Board, type Boards, type Config } from "./boards.ts";
import { PANEL_BY_TYPE, newPanelId } from "./catalog.ts";
import { readNumbers, trim } from "./numbers.ts";
import { holdsTyped } from "./typed.ts";

/*
 * Two windows, or two computers, had the same boards open, and the other one saved first. The boards are then taken from
 * the server, and what was typed here since goes back into them. Where cards stand is the other window's choice.
 */

/** What was in the cards with something typed in them, the last time they were the same here and on the server. */
export type Before = Record<string, Config>;

const content = (config: Config) => {
  const { tint: _tint, bare: _bare, ...rest } = config;
  return rest;
};
const same = (a: Config, b: Config) => JSON.stringify(content(a)) === JSON.stringify(content(b));

export const typedIn = (ws: Workspace | null): Before =>
  Object.fromEntries([...(ws?.panels ?? []), ...(ws?.boards ?? []).flatMap((b) => b.panels)].filter(holdsTyped).map((p) => [p.id, content(p.config)]));

type Row = Record<string, unknown>;
const rows = (v: unknown) => (Array.isArray(v) ? (v as Row[]) : []);

/** Both lists: theirs, with what was added or changed here. What was taken off there stays off, unless it was changed here. */
function merged(theirs: Row[], mine: Row[], before: Row[], key: string): Row[] {
  const old = new Map(before.map((r) => [r[key], JSON.stringify(r)]));
  const here = new Map(mine.map((r) => [r[key], r]));
  const changed = (r: Row) => old.get(r[key]) !== JSON.stringify(r);
  const kept = theirs.map((r) => {
    const own = here.get(r[key]);
    return own && old.has(r[key]) && changed(own) ? own : r;
  });
  const there = new Set(theirs.map((r) => r[key]));
  return [...kept, ...mine.filter((r) => !there.has(r[key]) && changed(r))];
}

/** One content made of both, or null when they can't go together in one card. */
function together(type: string, theirs: Config, mine: Config, before: Config): Config | null {
  let next: Config | null = null;
  if (type === "todo") next = { ...theirs, items: merged(rows(theirs.items), rows(mine.items), rows(before.items), "id") };
  else if (type === "links") next = { ...theirs, links: merged(rows(theirs.links), rows(mine.links), rows(before.links), "url") };
  else if (type === "numbers") {
    const own = new Map(readNumbers(mine).map((n) => [n.id, n]));
    const both = merged(rows(theirs.numbers), rows(mine.numbers), rows(before.numbers), "id") as unknown as ReturnType<typeof readNumbers>;
    const there = new Map(readNumbers(theirs).map((n) => [n.id, n]));
    next = {
      ...theirs,
      numbers: trim(
        readNumbers({ numbers: both }).map((n) => {
          // Values from both, and on the same day the one typed here.
          const points = new Map([...(there.get(n.id)?.points ?? []), ...(own.get(n.id)?.points ?? [])]);
          return { ...n, points: [...points].sort(([a], [b]) => (a < b ? -1 : 1)) };
        }),
      ),
    };
  } else if (type === "notes") {
    const [a, b] = [String(theirs.text ?? ""), String(mine.text ?? "")];
    if (a.includes(b)) next = theirs;
    else if (b.includes(a)) next = { ...theirs, text: b };
  }
  return next && fits(next) ? next : null;
}

/** The boards of the server with what was typed here, or the same boards when nothing was. */
export function carriedOver(latest: Workspace, mine: Workspace, before: Before): Boards {
  let doc = toBoards(latest);
  const add = (from: Board, panel: WorkspacePanel) => {
    const at = doc.boards.find((b) => b.id === from.id) ?? doc.boards.find((b) => b.id === doc.active)!;
    const def = PANEL_BY_TYPE[panel.type];
    if (!isFull(at)) doc = changeBoard(doc, at.id, (b) => addPanel(b, panel, def));
    else if (doc.boards.length < MAX_BOARDS) doc = { ...addBoard(doc, "Kept", addPanel({ id: "", name: "", panels: [], layout: [] }, panel, def)), active: doc.active };
  };
  for (const board of toBoards(mine).boards)
    for (const panel of board.panels) {
      if (!holdsTyped(panel) || !PANEL_BY_TYPE[panel.type]) continue;
      const was = before[panel.id];
      if (was && same(was, panel.config)) continue; // nothing new was typed in it here
      const home = doc.boards.find((b) => b.panels.some((p) => p.id === panel.id));
      const there = home?.panels.find((p) => p.id === panel.id);
      if (!home || !there) {
        add(board, panel);
        continue;
      }
      if (same(there.config, panel.config)) continue;
      const alone = !holdsTyped(there) || (was !== undefined && same(was, there.config));
      const config = alone ? { ...there.config, ...content(panel.config) } : together(panel.type, there.config, panel.config, was ?? {});
      if (config) doc = changeBoard(doc, home.id, (b) => ({ ...b, panels: b.panels.map((p) => (p === there ? { ...p, config } : p)) }));
      else add(board, { ...panel, id: newPanelId(panel.type), title: `${panel.title || PANEL_BY_TYPE[panel.type].name} (typed here)`.slice(0, 80) });
    }
  return doc;
}
