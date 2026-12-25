import type { FixChanges } from "../lib/api";
import { fingerprint, fixEmails, partsOf, type Part, type RepoWork, type Said } from "../lib/promises";
import { peekPromises } from "../lib/promiseStore";

/* Where each fix was started on this computer, what changed there since, and which of that the founder says is the fix. */

const FIXES_KEY = "fundaos.fixes";

/** Where a fix was started, so its result can be found again from the email. */
export interface FixStart {
  cwd: string;
  base: string;
  /** What was changed in the repo before the fix began, as a fingerprint. Left out for fixes from before this was kept. */
  before?: string;
  /** The repo it is in, and when it began. Left out for older ones, like `said`. */
  root?: string;
  at?: number;
  /** The founder said it is fixed, and what of the changes that is. */
  said?: Said;
  /** It was closed with nothing changed, so what happens in the repo from then on isn't its work. */
  over?: boolean;
}

function fixes(): Record<string, FixStart> {
  try {
    return JSON.parse(localStorage.getItem(FIXES_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export const fixFor = (emailId: string): FixStart | null => fixes()[emailId] ?? null;

async function invoke<T>(command: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : String(e));
  }
}

const NOTHING: FixChanges = { commits: [], files: [], diff: "" };
const CLEAN = fingerprint(NOTHING);

/**
 * Remembers the commit the repo was on, and what was changed in it already. A folder without git still gets its terminal, just no link back.
 * A fix that is taken up again goes on from where it first began, or what it changed so far would be lost.
 */
export async function rememberFix(emailId: string, cwd: string, root: string): Promise<void> {
  const { [emailId]: previous, ...rest } = fixes();
  const goesOn = previous?.cwd === cwd && peekPromises()?.some((p) => p.ready_at && !p.shipped_at && fixEmails(p).includes(emailId));
  if (goesOn) {
    const { said: _, over: __, ...start } = previous!;
    return localStorage.setItem(FIXES_KEY, JSON.stringify({ ...rest, [emailId]: { ...start, root, at: Date.now() } }));
  }
  try {
    const base = await invoke<string>("repo_head", { cwd });
    const before = await invoke<FixChanges>("repo_changes", { cwd, base }).then(fingerprint, () => undefined);
    localStorage.setItem(FIXES_KEY, JSON.stringify({ ...rest, [emailId]: { cwd, base, before, root, at: Date.now() } }));
  } catch {
    localStorage.setItem(FIXES_KEY, JSON.stringify(rest));
  }
}

const picked = ({ cwd, base }: FixStart, ids: string[], open: boolean) => invoke<FixChanges>("repo_picked", { cwd, base, ids, open });
const rootOf = (f: FixStart) => f.root ?? f.cwd;

/** The other fixes in the same repo, and which commits are theirs: whoever began later is nearer to a commit. */
async function neighbours(emailId: string, mine: FixStart, work: RepoWork): Promise<{ theirs: Set<string>; openTheirs: boolean }> {
  const others = Object.entries(fixes()).filter(([id, f]) => id !== emailId && !f.over && rootOf(f) === rootOf(mine));
  const theirs = new Set<string>();
  for (const [, other] of others) {
    if (!work.commits.length) break;
    const { commits } = await invoke<RepoWork>("repo_work", { cwd: other.cwd, base: other.base }).catch(() => ({ commits: [] }) as Pick<RepoWork, "commits">);
    // The same start, one after the other: nobody can tell whose they are.
    if (commits.length <= work.commits.length) commits.forEach((c) => theirs.add(c.id));
  }
  return { theirs, openTheirs: others.some(([, f]) => (f.at ?? 0) > (mine.at ?? 0)) };
}

/** What happened in the repo since the fix began, and which of it is likely this fix. `clear`: there is just one thing it can be. */
export async function partsSince(emailId: string): Promise<{ parts: Part[]; clear: boolean }> {
  const start = fixFor(emailId);
  if (!start) return { parts: [], clear: false };
  const work = await invoke<RepoWork>("repo_work", { cwd: start.cwd, base: start.base });
  return partsOf(work, { ...(await neighbours(emailId, start, work)), clean: start.before === CLEAN });
}

/** What likely belongs to this fix, and whether that is more than there was when it began. */
export async function changedBy(emailId: string): Promise<{ start: FixStart; changes: FixChanges } | null> {
  const start = fixFor(emailId);
  if (!start) return null;
  const likely = (await partsSince(emailId)).parts.filter((p) => p.likely);
  const ids = likely.flatMap((p) => (p.id === null ? [] : [p.id]));
  const open = likely.some((p) => p.id === null);
  return { start, changes: ids.length || open ? await picked(start, ids, open) : NOTHING };
}

function note(emailId: string, what: Pick<FixStart, "said" | "over">) {
  const { [emailId]: start, ...rest } = fixes();
  if (start) localStorage.setItem(FIXES_KEY, JSON.stringify({ ...rest, [emailId]: { ...start, ...what } }));
}

/** The founder says it is fixed, and which part of the changes that is. */
export const sayFixed = (emailId: string, said: Said | undefined) => note(emailId, { said });

export const endFix = (emailId: string) => note(emailId, { over: true });

/** What the founder said is the fix, as it is in the repo now. Null when they weren't asked yet, or when that can't be told any more. */
export async function theFix(emailId: string): Promise<FixChanges | null> {
  const start = fixFor(emailId);
  if (!start?.said) return null;
  const { parts, clear } = await partsSince(emailId);
  if ("all" in start.said) return clear ? picked(start, parts.flatMap((p) => p.id ?? []), parts.some((p) => p.id === null)) : null;
  const { ids, open } = start.said;
  // What they ticked was committed since, or commits were rewritten.
  if (ids.some((id) => !parts.some((p) => p.id === id)) || (open && !parts.some((p) => p.id === null))) return null;
  return picked(start, ids, open);
}
