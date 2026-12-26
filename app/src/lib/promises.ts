import type { CustomerPromise, EmailSummary, FixChanges, GithubIssue, HomePromise, IssueNow } from "./api";
import type { Outgoing } from "./outbox";

/*
 * What a promise to a customer says, and the one thing to do next. The server keeps what happened. Whether the agent is
 * at work, and whether the repo changed, only this computer knows. That files changed is all it can see: whether it is
 * fixed, and whether it is live, is for the founder to say.
 */

/** The fix as this computer sees it. "unknown": it can't tell, because the folder is gone, has no git, or is on another computer. */
export type FixSeen = "running" | "changed" | "same" | "unknown";

export type Step = "reply" | "fix" | "open" | "fixed" | "shipped" | "tell";

export interface Stage {
  words: string;
  /** Null when nothing is left to do. */
  step: Step | null;
}

type Sender = Pick<EmailSummary, "from_name" | "from_email">;

export const nameOf = (e: Sender) => e.from_name || e.from_email || "Someone";

/** "Okafor, Dana" and "Acme, Inc." don't say which part is a name. */
export function firstName(e: Sender): string {
  const first = (e.from_name ?? "").split(" ")[0].replace(/["']/g, "");
  return first && !/[,@\d]/.test(e.from_name ?? "") ? first : "them";
}

export function stageOf(p: CustomerPromise, email: Pick<EmailSummary, "status" | "snoozed"> & Sender, fix: FixSeen | null): Stage {
  if (p.told_at) return { words: `${firstName(email) === "them" ? "The customer" : firstName(email)} has been told`, step: null };
  // The follow-up. Whether it arrived is for the founder to say, and the email asks.
  if (p.shipped_at && p.send) return p.send.state === "sending" ? { words: `Telling ${firstName(email)}`, step: null } : { words: p.send.state === "went_out" ? "Told, but not written down" : "May have been told", step: "tell" };
  if (p.shipped_at) return { words: p.pr ? `Shipped in PR #${p.pr.number}` : "Shipped", step: "tell" };
  if (p.pr) return { words: `Merged in PR #${p.pr.number}`, step: "shipped" };
  if (p.fixed_at) return { words: "Fix ready", step: "shipped" };
  // Done or snoozed means the founder decided about the reply already.
  const unanswered = (email.status === "new" || email.status === "drafted") && !email.snoozed;
  if (fix === "running") return { words: "Fix running", step: unanswered ? "reply" : "open" };
  const elsewhere = p.claim && !p.claim.mine && !p.claim.lapsed ? p.claim : null;
  if (elsewhere?.state === "fixing") return { words: `${elsewhere.who} is fixing this`, step: unanswered ? "reply" : "open" };
  if (fix === "changed" || p.ready_at) return { words: "Files changed", step: "fixed" };
  if (!p.fix_started_at) return { words: unanswered ? "Wrote again, no fix yet" : "Replied, no fix yet", step: unanswered ? "reply" : "fix" };
  if (fix === "same") return { words: "Nothing changed yet", step: unanswered ? "reply" : "fix" };
  return { words: "Fix started", step: unanswered ? "reply" : "fixed" };
}

/** Which emails a fix for this promise can have been started from, the likeliest first. */
export const fixEmails = (p: HomePromise): string[] => [...new Set([p.fix_email_id ?? p.email.id, ...p.email_ids])];

export function fixSeen(p: HomePromise, seen: ReadonlyMap<string, FixSeen>): FixSeen | null {
  for (const id of fixEmails(p)) {
    const state = seen.get(id);
    if (state) return state;
  }
  return p.fix_started_at ? "unknown" : null;
}

/** The first line of the day while customers wait. The server says the same, see waiting_line in api/app/services/promises.py. */
export function waitingLine(open: { shipped_at: string | null; send?: CustomerPromise["send"]; email: Sender & Pick<EmailSummary, "id"> }[]): string {
  const people = new Map(open.map((p) => [(p.email.from_email ?? p.email.id).toLowerCase(), nameOf(p.email)]));
  if (people.size > 1) return `${people.size} customers are still waiting on a fix`;
  const [name] = people.values();
  if (open.every((p) => p.shipped_at)) return `${name} ${open.some((p) => p.send) ? "may not have" : "hasn't"} heard that it's fixed`;
  return `${name} is still waiting on ${open.length === 1 ? "a fix" : `${open.length} fixes`}`;
}

export interface PromisedRow {
  key: string;
  email: Outgoing["email"];
  stage: Stage;
  /** Null while the reply that starts it is still held. */
  promise: HomePromise | null;
}

const ORDER: (Step | null)[] = ["tell", "shipped", "fixed", "reply", "fix", "open", null];

/** Home's rows for customers who wait, the ones that need a click first. A reply that was just sent has its row before the server knows of it. */
export function promisedRows(promises: HomePromise[], outgoing: readonly Pick<Outgoing, "key" | "email" | "promiseId" | "bug">[], seen: ReadonlyMap<string, FixSeen>): PromisedRow[] {
  const rows: PromisedRow[] = promises.map((p) => {
    const going = outgoing.find((o) => o.promiseId === p.id || p.email_ids.includes(o.email.id));
    const stage = going && !p.told_at ? { words: going.promiseId ? `Telling ${firstName(p.email)}` : "Sending your reply", step: null } : stageOf(p, p.email, fixSeen(p, seen));
    return { key: `p${p.id}`, email: p.email, stage, promise: p };
  });
  for (const o of outgoing) {
    if (!o.bug || o.promiseId !== null || promises.some((p) => p.email_ids.includes(o.email.id))) continue;
    rows.push({ key: o.key, email: o.email, stage: { words: "Sending your reply", step: null }, promise: null });
  }
  return rows.sort((a, b) => ORDER.indexOf(a.stage.step) - ORDER.indexOf(b.stage.step));
}

/** Short, because it is kept. The text itself can be thousands of characters. */
export function fingerprint(changes: FixChanges): string {
  const text = JSON.stringify([changes.commits, changes.files, changes.diff]);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash}`;
}

/** Whether something changed in the repo since the fix began. Null when that can't be told. */
export function changedSince(start: { before?: string }, now: FixChanges): boolean | null {
  if (now.commits.length) return true;
  if (!now.files.length && !now.diff) return start.before === undefined || start.before === fingerprint(now) ? false : null;
  return start.before === undefined ? null : start.before !== fingerprint(now);
}

export interface RepoCommit {
  id: string;
  subject: string;
  /** Made on this computer. False for one that came with a pull. */
  mine: boolean;
}

/** What happened in a repo since a fix began there. */
export interface RepoWork {
  commits: RepoCommit[];
  open: string[];
}

/** One thing that may be this customer's fix. `id` is null for what isn't committed yet. */
export interface Part {
  id: string | null;
  label: string;
  /** Nothing speaks against it being this fix. */
  likely: boolean;
}

/** What the founder said is the fix: everything since it began, or only these. */
export type Said = { all: true } | { ids: string[]; open: boolean };

/**
 * Which of what happened belongs to this fix. `theirs` are the commits of another fix in the same repo, and `openTheirs` says
 * that one began later, so what isn't committed can be its work. `clean`: nothing lay uncommitted when this one began.
 */
export function partsOf({ commits, open }: RepoWork, { theirs, openTheirs, clean }: { theirs: ReadonlySet<string>; openTheirs: boolean; clean: boolean }): { parts: Part[]; clear: boolean } {
  const parts: Part[] = commits.map((c) => ({ id: c.id, label: c.subject, likely: c.mine && !theirs.has(c.id) }));
  if (open.length) parts.push({ id: null, label: `${open.length} ${open.length === 1 ? "file" : "files"} not committed yet`, likely: !openTheirs });
  return { parts, clear: parts.length === 1 && parts[0].likely && (parts[0].id !== null || clean) };
}

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]);

/** Who an issue is assigned to, in words. Nobody being assigned doesn't mean that nobody is on it. */
export function assigned(issue: Pick<GithubIssue, "assignee" | "assignees">, you: string | null = null): string {
  const people = issue.assignees ?? (issue.assignee ? [issue.assignee] : []);
  if (!people.length) return "no one is assigned";
  const others = people.filter((p) => p !== you);
  if (!others.length) return "you're assigned";
  return `${list([...others, ...(others.length < people.length ? ["you"] : [])])} ${people.length === 1 ? "is" : "are"} assigned`;
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What GitHub says about an issue at this moment, and whether that is a reason to stop and think. */
export function issueSays(number: number, now: IssueNow, ago: (at: string) => string): { text: string; taken: boolean } {
  if (now.state === "closed") return { text: `Issue #${number} was closed${now.closed_at ? ` ${ago(now.closed_at)}` : ""}.`, taken: true };
  const by = (who: string | null) => (who === null ? "" : who === now.you ? ", by you" : `, by ${who}`);
  const pulls = now.pull_requests.map((p) => `PR #${p.number} is open for it${by(p.by)}.`);
  const branches = now.branches.map((b) => `Branch ${b} exists.`);
  const others = now.assignees.some((a) => a !== now.you) || now.pull_requests.some((p) => p.by !== now.you) || now.branches.length > 0;
  const who = assigned({ assignee: null, assignees: now.assignees }, now.you);
  const text = !now.assignees.length && !pulls.length && !branches.length ? "No one is assigned, and there's no open pull request." : [`${upper(who)}.`, ...pulls, ...branches].join(" ");
  return { text, taken: others };
}
