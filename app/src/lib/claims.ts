import { api, ApiError, type CustomerPromise, type FixClaim } from "./api";
import { apiUrl, usingLocal } from "./server";

/*
 * This computer's side of who is fixing what. It has a random id of its own, which only the server learns: that is how
 * the server knows whose news about a fix to believe. What another computer sees is the name.
 */

const HOLDER = "fundaos.computer";
const OWN = "fundaos.claims";
const NAME = "fundaos.fixName";

export function holder(): string {
  let id = localStorage.getItem(HOLDER);
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(HOLDER, id);
  }
  return id;
}

/** The claims this computer took, by the email each was for. */
function own(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(OWN) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
const keep = (claims: Record<string, string>) => localStorage.setItem(OWN, JSON.stringify(claims));
export const claimOf = (emailId: string): string | null => own()[emailId] ?? null;
export function forgetClaim(emailId: string) {
  const { [emailId]: _, ...rest } = own();
  keep(rest);
}

/** The server doesn't say whose the other claims are, only their names. */
export const withOwn = <T extends CustomerPromise | null | undefined>(p: T): T => (p?.claim ? { ...p, claim: { ...p.claim, mine: Object.values(own()).includes(p.claim.id) } } : p);

const loopback = () => /^https?:\/\/(localhost|127(\.\d+){3}|\[::1\])(:|\/|$)/.test(apiUrl());
/** Others can only see a name on a server they share. There it is asked for once. */
export const asksName = () => !usingLocal() && !loopback() && !localStorage.getItem(NAME);
export const setName = (name: string) => localStorage.setItem(NAME, name.trim().slice(0, 80));
let known = "";
/** The name of the account, for when nobody was asked for one. */
export const accountName = (name: string | null | undefined) => void (known = name?.trim() ?? "");
const who = () => localStorage.getItem(NAME) || known || "Someone";

/** Someone has this fix already. */
export class Held extends Error {
  claim: FixClaim;
  constructor(claim: FixClaim) {
    super(`${claim.who} is fixing this`);
    this.claim = claim;
  }
}

export interface Asked {
  issue?: { repo: string; number: number };
  /** The claim to take over. */
  insteadOf?: string;
}

/** Takes the fix for this computer, or throws Held with who has it. */
export async function take(emailId: string, { issue, insteadOf }: Asked = {}): Promise<void> {
  try {
    const { claim } = await api.takeFix({ email_id: emailId, holder: holder(), who: who(), issue: issue && { repo: issue.repo, number: issue.number }, instead_of: insteadOf });
    keep({ ...own(), [emailId]: claim.id });
  } catch (e) {
    if (e instanceof ApiError && e.claim) throw new Held(e.claim);
    if (e instanceof ApiError && e.status === 404 && e.message === "Not Found") return; // a server from before claims
    throw e;
  }
}

export async function leave(emailId: string): Promise<void> {
  const id = claimOf(emailId);
  forgetClaim(emailId);
  if (id) await api.leaveFix(id, holder());
}

/** Whether a request failed because this computer doesn't have the fix any more. The claim is null when nobody has it. */
export const lostTo = (e: unknown): { claim: FixClaim | null } | null => (e instanceof ApiError && e.code === "claimed" ? { claim: e.claim ?? null } : null);
