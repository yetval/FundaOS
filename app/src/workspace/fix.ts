import type { FixChanges } from "../lib/api";
import { fingerprint, fixEmails } from "../lib/promises";
import { peekPromises } from "../lib/promiseStore";
import { shellQuote } from "./quote";

const REPO_KEY = "fundaos.repoPath";

export const repoPath = {
  get: () => localStorage.getItem(REPO_KEY) ?? "",
  set: (path: string) => localStorage.setItem(REPO_KEY, path.trim()),
};

const isWindows = () => /windows/i.test(navigator.userAgent);

/**
 * The command typed into the terminal. The prompt carries text a customer wrote, so the session
 * starts in the mode that asks the founder before edits and commands that could change something, whatever their usual default is.
 */
export function fixCommand(prompt: string): string {
  return `claude --permission-mode default ${shellQuote(prompt, isWindows())}`;
}

const FIXES_KEY = "fundaos.fixes";

/** Where a fix was started, so its result can be found again from the email. */
export interface FixStart {
  cwd: string;
  base: string;
  /** What was changed in the repo before the fix began, as a fingerprint. Left out for fixes from before this was kept. */
  before?: string;
}

function fixes(): Record<string, FixStart> {
  try {
    return JSON.parse(localStorage.getItem(FIXES_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export const fixFor = (emailId: string): FixStart | null => fixes()[emailId] ?? null;

/**
 * Remembers the commit the repo was on, and what was changed in it already. A folder without git still gets its terminal, just no link back.
 * A fix that is taken up again goes on from where it first began, or what it changed so far would be lost.
 */
export async function rememberFix(emailId: string, cwd: string): Promise<void> {
  const { [emailId]: previous, ...rest } = fixes();
  const goesOn = previous?.cwd === cwd && peekPromises()?.some((p) => p.ready_at && !p.shipped_at && fixEmails(p).includes(emailId));
  if (goesOn) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const base = await invoke<string>("repo_head", { cwd });
    const before = await fixChanges({ cwd, base }).then(fingerprint, () => undefined);
    localStorage.setItem(FIXES_KEY, JSON.stringify({ ...rest, [emailId]: { cwd, base, before } }));
  } catch {
    localStorage.setItem(FIXES_KEY, JSON.stringify(rest));
  }
}

/** What changed in the repo since the fix started. */
export async function fixChanges({ cwd, base }: Pick<FixStart, "cwd" | "base">): Promise<FixChanges> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<FixChanges>("repo_changes", { cwd, base });
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : String(e));
  }
}
