import type { Me, Workspace } from "../lib/api";
import { buildWorkspace, newPanelId, PANEL_BY_TYPE } from "./catalog";

const REPO_KEY = "fundaos.repoPath";

export const repoPath = {
  get: () => localStorage.getItem(REPO_KEY) ?? "",
  set: (path: string) => localStorage.setItem(REPO_KEY, path.trim()),
};

const isWindows = () => /windows/i.test(navigator.userAgent);

/** One line, no control characters, so it can be typed into a shell as a single argument. */
function flatten(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Single-quote for POSIX shells or PowerShell. Nothing inside single quotes is expanded in either. */
export function shellQuote(text: string, windows = isWindows()): string {
  const flat = flatten(text);
  return windows ? `'${flat.replace(/'/g, "''")}'` : `'${flat.replace(/'/g, `'\\''`)}'`;
}

/** The command typed into the terminal. The agent CLI still asks before it edits or runs anything. */
export function fixCommand(prompt: string): string {
  return `claude ${shellQuote(prompt)}`;
}

/** Puts a terminal running the fix at the top of Home and returns the new workspace. */
export function withFixTerminal(me: Me, prompt: string, cwd: string, subject: string | null): Workspace {
  const current = me.workspace ?? buildWorkspace(me.business_type);
  const def = PANEL_BY_TYPE.terminal;
  const id = newPanelId("terminal");
  const h = def.h;
  const title = `Fix: ${flatten(subject || "customer bug")}`.slice(0, 80);
  return {
    ...current,
    panels: [
      { id, type: "terminal", title, config: { preset: "claude", command: fixCommand(prompt), cwd, autostart: true } },
      ...current.panels,
    ],
    layout: [{ i: id, x: 0, y: 0, w: 12, h }, ...current.layout.map((l) => ({ ...l, y: l.y + h }))],
  };
}
