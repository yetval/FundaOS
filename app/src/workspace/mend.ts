import type { Workspace, WorkspaceLayoutItem } from "../lib/api";
import { COLS, MAX_ROWS, placed, risen, SPARE_ROWS } from "./arrange.ts";
import { ARRANGED, SIZES, lowest, narrowest, tooTall, usual } from "./sizes.ts";

/*
 * Puts right what is wrong with a saved board, without losing a card or anything in it.
 *
 * Until version 3, cards grew to fill the gaps around them. After some moves one could be thousands of pixels high, and
 * past 40 rows the server refused the board and everything typed since. Those get their usual height back, once.
 */

type Content = Pick<Workspace, "panels" | "layout">;

function mendBoard<B extends Content>(board: B, grown: boolean): B {
  const types = new Map(board.panels.map((p) => [p.id, p.type]));
  // Past what can be saved, nobody chose any of these heights.
  const burst = grown && board.layout.some((l) => l.h > MAX_ROWS);
  const spots = new Map<string, WorkspaceLayoutItem>();
  for (const l of board.layout) {
    const type = types.get(l.i);
    if (type === undefined || spots.has(l.i)) continue;
    const w = Math.max(1, Math.min(COLS, l.w));
    const far = tooTall(type, l.h) || (burst && l.h > usual(type, w) + SPARE_ROWS);
    const h = Math.min(MAX_ROWS, Math.max(lowest(type, w), grown && far ? usual(type, w) : l.h));
    spots.set(l.i, { i: l.i, x: Math.max(0, Math.min(COLS - w, l.x)), y: Math.max(0, l.y), w, h });
  }
  let layout = risen([...spots.values()]);
  for (const { id, type } of board.panels) if (!spots.has(id)) layout = [...layout, placed(layout, { i: id, w: SIZES[type]?.size[0] ?? 4, h: usual(type, 4) }, narrowest(type), (_, w) => lowest(type, w))];
  const by = new Map(layout.map((l) => [l.i, l]));
  const next = board.panels.map((p) => by.get(p.id)!);
  const was = new Map(board.layout.map((l) => [l.i, l]));
  const fine = board.layout.length === next.length && next.every((l) => ["x", "y", "w", "h"].every((k) => was.get(l.i)?.[k as "x"] === l[k as "x"]));
  return fine ? board : { ...board, layout: next };
}

export function mended(ws: Workspace): Workspace {
  const grown = (ws.version ?? 1) < ARRANGED;
  const first = mendBoard(ws, grown);
  const boards = ws.boards?.map((b) => mendBoard(b, grown));
  if (first === ws && !boards?.some((b, n) => b !== ws.boards![n])) return ws;
  return { ...first, version: Math.max(ws.version ?? 1, ARRANGED), ...(boards && { boards }) };
}
