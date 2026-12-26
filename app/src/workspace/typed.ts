import type { WorkspacePanel } from "../lib/api";
import { risen } from "./arrange.ts";
import { MAX_PANELS, type Board } from "./boards.ts";
import { BUSINESS_TYPES, ROLE_PANELS } from "./catalog.ts";
import { readNumbers } from "./numbers.ts";
import { lowest, usual } from "./sizes.ts";

/* Cards that hold something the founder typed. Only a click on that card itself takes one away. */

const seeds = [...BUSINESS_TYPES.flatMap((b) => b.panels), ...ROLE_PANELS.engineer, ...ROLE_PANELS.gtm];
const given = new Set(seeds.flatMap((p) => ((p.config?.links ?? []) as { url: string }[]).map((l) => l.url)));
const names = new Set(seeds.flatMap((p) => ((p.config?.numbers ?? []) as { name: string }[]).map((n) => n.name)));

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function holdsTyped({ type, config }: Pick<WorkspacePanel, "type" | "config">): boolean {
  if (type === "notes") return typeof config.text === "string" && config.text.trim() !== "";
  if (type === "todo") return list(config.items).length > 0;
  // The names a board starts with aren't theirs. A value, a goal or another name is.
  if (type === "numbers") return readNumbers(config).some((n) => n.points.length > 0 || n.goal !== null || !names.has(n.name));
  if (type === "links") return list(config.links).some((l) => !given.has((l as { url?: string } | null)?.url ?? ""));
  // A bug report handed to an agent isn't something they typed.
  if (type === "terminal") return !config.once && Boolean(config.command || config.cwd);
  return false;
}

/** A fresh board that keeps the cards with something typed in them: in the place of the new one of their kind, or below. */
export function keepTyped(board: Board, fresh: Pick<Board, "panels" | "layout">): Pick<Board, "panels" | "layout"> {
  let { panels, layout } = fresh;
  const taken = new Set<string>();
  for (const kept of board.panels.filter(holdsTyped)) {
    const same = panels.find((p) => p.type === kept.type && !taken.has(p.id));
    taken.add(kept.id);
    if (same) {
      panels = panels.map((p) => (p === same ? kept : p));
      layout = layout.map((l) => (l.i === same.id ? { ...l, i: kept.id } : l));
      continue;
    }
    // Without room for all, a new empty card gives way.
    if (panels.length >= MAX_PANELS) {
      const extra = [...panels].reverse().find((p) => !taken.has(p.id));
      if (extra) [panels, layout] = [panels.filter((p) => p !== extra), layout.filter((l) => l.i !== extra.id)];
    }
    const was = board.layout.find((l) => l.i === kept.id);
    const w = was?.w ?? 4;
    const bottom = layout.reduce((max, l) => Math.max(max, l.y + l.h), 0);
    panels = [...panels, kept];
    layout = [...layout, { i: kept.id, x: was?.x ?? 0, y: bottom, w, h: was?.h ?? Math.max(lowest(kept.type, w), usual(kept.type, w)) }];
  }
  return { panels, layout: risen(layout) };
}
