import type { FixChanges, Me, Workspace } from "../lib/api";
import { activeBoard, addOnTop, changeBoard, isFull, toBoards, toWorkspace } from "./boards";
import { buildWorkspace, newPanelId, PANEL_BY_TYPE } from "./catalog";
import { saver } from "./saver";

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

/**
 * The command typed into the terminal. The prompt carries text a customer wrote, so the session
 * starts in the mode that asks the founder before edits and commands that could change something, whatever their usual default is.
 */
export function fixCommand(prompt: string): string {
  return `claude --permission-mode default ${shellQuote(prompt)}`;
}

const FIXES_KEY = "fundaos.fixes";

/** Where a fix was started, so its result can be found again from the email. */
export interface FixStart {
  cwd: string;
  base: string;
}

function fixes(): Record<string, FixStart> {
  try {
    return JSON.parse(localStorage.getItem(FIXES_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export const fixFor = (emailId: string): FixStart | null => fixes()[emailId] ?? null;

/** Remembers the commit the repo was on. A folder without git still gets its terminal, just no link back. */
export async function rememberFix(emailId: string, cwd: string): Promise<void> {
  const { [emailId]: _previous, ...rest } = fixes();
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const base = await invoke<string>("repo_head", { cwd });
    localStorage.setItem(FIXES_KEY, JSON.stringify({ ...rest, [emailId]: { cwd, base } }));
  } catch {
    localStorage.setItem(FIXES_KEY, JSON.stringify(rest));
  }
}

/** What changed in the repo since the fix started. */
export async function fixChanges({ cwd, base }: FixStart): Promise<FixChanges> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<FixChanges>("repo_changes", { cwd, base });
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : String(e));
  }
}

/** Puts a terminal running the fix at the top of the open board and returns the new workspace. */
export function withFixTerminal(me: Me, prompt: string, cwd: string, subject: string | null): Workspace {
  const doc = toBoards(saver.current(me) ?? buildWorkspace(me.business_type, me.role));
  const board = activeBoard(doc);
  if (isFull(board)) throw new Error(`The board "${board.name}" is full. Remove a panel from it, then try again.`);
  const title = `Fix: ${flatten(subject || "customer bug")}`.slice(0, 80);
  const panel = {
    id: newPanelId("terminal"),
    type: "terminal",
    title,
    config: { preset: "claude", command: fixCommand(prompt), cwd, autostart: true, once: true },
  };
  return { ...toWorkspace(changeBoard(doc, board.id, (b) => addOnTop(b, panel, PANEL_BY_TYPE.terminal.h))), role: me.role ?? "ceo" };
}
