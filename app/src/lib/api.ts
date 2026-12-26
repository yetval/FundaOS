import { isServer } from "./address";
import { ApiError, cutOff, readAnswer, unsure } from "./answers";
import { getToken } from "./auth";
import { askWith, lost } from "./online";
import type { Plan } from "./runway";
import { type Account, apiUrl, revive, type ServerKey } from "./server";

export { ApiError };

// How long to wait before saying so. Without an end, one lost answer would leave a screen loading for good.
const READ_MS = 30_000;
const WRITE_MS = 180_000; // writing a brief or answering a question can take an AI model a while

askWith(async () => {
  const there = await isServer(apiUrl(), 5000);
  if (!there) revive();
  return there;
});

/** `needs` are fields the answer can't do without. Every server there ever was has them. */
async function request<T>(method: string, path: string, body?: unknown, needs: readonly string[] = []): Promise<T> {
  const token = await getToken();
  const reading = method === "GET";
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), reading ? READ_MS : WRITE_MS);
  try {
    return await answer<T>(method, path, body, token, stop.signal, needs);
  } catch (e) {
    if (!stop.signal.aborted) throw e;
    if (!reading) throw unsure("The server took too long to answer.");
    if (await lost()) throw cutOff(true);
    // The top bar says so, and what is on screen loads again once it answers.
    throw new ApiError(0, `The FundaOS server at ${apiUrl()} didn't answer`, "offline");
  } finally {
    clearTimeout(timer);
  }
}

async function answer<T>(method: string, path: string, body: unknown, token: string | null | undefined, signal: AbortSignal, needs: readonly string[]): Promise<T> {
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${apiUrl()}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    text = await res.text();
  } catch (e) {
    if (signal.aborted) throw e;
    if (await lost()) throw cutOff(method === "GET");
    throw new ApiError(0, `Can't reach the FundaOS server at ${apiUrl()}`, "offline");
  }
  return readAnswer<T>(res.status, text, { reading: method === "GET", needs });
}

/** True when the server couldn't be reached at all. The top bar already says so. */
export const isOffline = (error: Error | null) => error instanceof ApiError && error.code === "offline";

// ---- Types ----

export interface Synced {
  added: number;
  /** The days whose mail was left out, because it was too much or too long ago. An older server doesn't say. */
  gap?: { from: string; to: string } | null;
}

export type Lane = "urgent" | "reply" | "fyi";

export interface Me {
  id: string;
  email: string | null;
  name: string | null;
  company_name: string | null;
  cash_on_hand: number | null;
  monthly_expenses: number | null;
  voice_notes: string | null;
  investor_emails: string[];
  github_repos: string[];
  onboarded: boolean;
  business_type: BusinessType | null;
  /** Whose view is open. Null is the CEO's, from before there were several. */
  role: Role | null;
  /** The apps picked in setup, or null when nobody has picked yet. */
  selected_apps: string[] | null;
  workspace: Workspace | null;
  server?: { demo_mode: boolean; ai_enabled: boolean; nango_enabled: boolean };
}

export type Role = "ceo" | "engineer" | "gtm";

export type BusinessType = "saas" | "devtools" | "ai" | "marketplace" | "ecommerce" | "hardware" | "services" | "other";

export interface WorkspacePanel {
  id: string;
  type: string;
  title?: string | null;
  config: Record<string, unknown>;
}

export interface WorkspaceLayoutItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The saved boards. The first one is at the top level, the others are in `boards`. See workspace/boards.ts. */
export interface Workspace {
  version?: number;
  /** Changes with every save. */
  rev?: string | null;
  id?: string | null;
  name?: string | null;
  panels: WorkspacePanel[];
  layout: WorkspaceLayoutItem[];
  boards?: { id: string; name: string; panels: WorkspacePanel[]; layout: WorkspaceLayoutItem[] }[];
  /** The board that was open last. */
  active?: string | null;
  /** Whose boards these are, so a late save never lands in another view. */
  role?: Role;
}

export interface GithubActivity {
  since: string;
  repos: {
    repo: string;
    commits: { sha: string; message: string; author: string | null; date: string; url: string }[];
    merged_pull_requests: { number: number; title: string; merged_at: string; url: string }[];
  }[];
}

export interface EmailSummary {
  id: string;
  thread_id: string | null;
  from_name: string | null;
  from_email: string | null;
  subject: string | null;
  snippet: string | null;
  received_at: string | null;
  lane: Lane | null;
  reason: string | null;
  summary: string | null;
  status: "new" | "drafted" | "sent" | "archived";
  has_draft: boolean;
  /** In the past once the email is back from snooze. */
  snoozed_until: string | null;
  snoozed: boolean;
  sent_at: string | null;
  sent_preview: string | null;
}

/** The parts of the mailbox outside the lanes. */
export type SideView = "snoozed" | "sent" | "done";

export interface EmailFull extends EmailSummary {
  body: string | null;
  to: string | null;
  /** Set when replies go to another address than the sender's. */
  reply_to: string | null;
  /** Who else got it, by name. A reply leaves them out. Left out by older servers, like `sending`. */
  cc?: string[];
  /** The same as `send`, from before it said more. */
  sending?: boolean;
  /** A reply that isn't settled. Null: none is on its way, and none may have gone out. Left out by servers that don't write that down. */
  send?: SendMark | null;
  draft: string | null;
  draft_sources: string[];
  /** What was sent after the first reply, oldest first. Left out by older servers, like `promise`. */
  follow_ups?: { body: string; sent_at: string }[];
  /** Its sender still has to hear that the problem is over, and a follow-up would answer this email. */
  promise?: CustomerPromise | null;
}

/** A customer who reported a problem and hasn't heard that it is over. */
/** An email that was given to Gmail and doesn't count as sent yet. See api/app/services/sending.py. */
export interface SendMark {
  /** On its way now, given to Gmail without an answer, or out but not written down as sent. */
  state: "sending" | "unknown" | "went_out";
  at: string | null;
  body: string | null;
}

export interface CustomerPromise {
  id: number;
  fix_email_id: string | null;
  fix_started_at: string | null;
  /** Something changed in the repo since. That says nothing about whether it works. */
  ready_at: string | null;
  /** The founder says it is fixed. Left out by older servers, like `claim`. */
  fixed_at?: string | null;
  /** Who is on it. `mine` is only known on the computer that asks. */
  claim?: FixClaim | null;
  commits: string[];
  files: number;
  shipped_at: string | null;
  /** The merged pull request that holds it. Merged isn't live: only the founder says that. */
  pr: { number: number; title: string; url: string } | null;
  told_at: string | null;
  /** A follow-up that isn't settled, as in EmailFull. */
  send?: SendMark | null;
  /** The follow-up. Null until there was one. */
  draft: string | null;
  draft_sources: string[];
}

export interface HomePromise extends CustomerPromise {
  /** The newest email from this customer in the conversation. */
  email: EmailSummary;
  /** All of theirs in it. */
  email_ids: string[];
}

type Promises = { promises: HomePromise[] };

/** Who is fixing a bug. See api/app/services/claims.py. */
export interface FixClaim {
  id: string;
  who: string;
  mine: boolean;
  /** "changed": the agent is done and what it changed waits for an answer. That doesn't lapse. */
  state: "fixing" | "changed";
  fixed: boolean;
  started_at: string;
  seen_at: string;
  lapsed: boolean;
  /** The email the fix was started from, and who wrote it. */
  email_id: string;
  name: string;
  subject: string | null;
}

export interface GithubIssue {
  repo: string;
  number: number;
  title: string;
  labels: string[];
  assignee: string | null;
  /** Left out by older servers. */
  assignees?: string[];
  comments: number;
  created_at: string;
  url: string;
}

export interface FixPlan {
  prompt: string;
  pull_requests?: { number: number; title: string; url: string; state?: string; by?: string | null }[];
  /** Open issues that look like the same problem, one someone is on first. Null when GitHub didn't answer. */
  issues?: (GithubIssue & { claim?: FixClaim | null })[] | null;
  /** Who the founder is on GitHub. */
  you?: string | null;
  claim?: FixClaim | null;
  /** Fixes under way for other customers that sound like this one. */
  similar?: FixClaim[];
}

/** Who is on one issue at this moment. */
export interface IssueNow {
  state: string;
  closed_at: string | null;
  assignees: string[];
  you: string | null;
  pull_requests: { number: number; title: string; by: string | null; url: string }[];
  branches: string[];
}

/** What the coding agent changed in the founder's repo. */
export interface FixChanges {
  commits: string[];
  files: string[];
  diff: string;
}

export interface Metrics {
  connected: boolean;
  error: string | null;
  mrr: number | null;
  mrr_change_pct?: number | null;
  new_customers_30d?: number;
  churned_30d?: number;
  churned_mrr_30d?: number;
  active_subscriptions?: number;
  currency?: string;
  runway_months: number | null;
  net_burn?: number;
  note?: string;
  cash_on_hand: number | null;
  monthly_expenses: number | null;
  cash_source?: "mercury" | "manual";
  /** When the bank said so, or when the founder typed it. */
  cash_as_of?: string | null;
  bank_error?: string;
  /** From the bank: the last full months, and where spending is heading. */
  spending?: Spending;
  /** What the numbers leave out, in a sentence each. */
  mrr_notes?: string[];
  runway_notes?: string[];
}

export interface Spending {
  history: { month: string; in: number; out: number }[];
  projection: { trend_pct: number; months: { month: string; out: number }[] } | null;
  window_days: number | null;
}

// ---- Apps ----

export interface AppInfo {
  id: string;
  name: string;
  /** The app's real logo, as a data URI. */
  logo: string;
  category: string;
  why: string;
  /** "core" apps feed FundaOS's panels, "oauth" ones have their own sign-in, "key" ones take a token. */
  how: "core" | "oauth" | "key";
  state: "linked" | "expired" | "off";
  /** How it is linked: "signin", "key", "nango", or null when it isn't. */
  via: string | null;
  /** Whether signing in works on this server. Where it doesn't, the app takes a key. */
  signin: boolean;
  key_label: string;
  key_hint: string;
  key_url: string;
}

export interface Apps {
  apps: AppInfo[];
  selected: string[] | null;
  nango_enabled: boolean;
  demo: boolean;
}

// ---- AI models ----

export type Tier = "orchestrator" | "agent" | "subagent";
export type AiProvider = "anthropic" | "openai" | "google" | "xai" | "openrouter";

export interface AiUsage {
  used: number;
  budget: number | null;
  left: number | null;
  month_end_estimate: number;
  days_left: number;
  by_model: { tier: Tier; provider: AiProvider; model: string; input: number; output: number; calls: number }[];
}

export interface AiSignIn {
  /** ChatGPT and OpenRouter sign in in the browser. Claude does it with a command in a terminal. */
  in: "browser" | "terminal";
  on: boolean;
  ended: boolean;
  account: string | null;
  /** Signed in, but without letting FundaOS use the plan. */
  declined: boolean;
  command?: string;
}

export interface AiCompany {
  id: AiProvider;
  name: string;
  logo: string;
  keys_url: string;
  setting: string;
  key: "app" | "server" | "signin" | null;
  /** Null where only a key works. */
  signin: AiSignIn | null;
  suggested: Partial<Record<Tier, string>>;
}

export interface AiState {
  providers: AiCompany[];
  tiers: Record<Tier, { provider: AiProvider | null; model: string | null; picked: boolean; missing_key: string | null }>;
  usage: AiUsage;
}

export interface TeamMember {
  tier: Tier;
  name: string;
  provider: AiProvider;
  model: string;
}

// ---- Marketplace ----

export interface MarketItem {
  /** An agent's own id ("codex"), or a skill's ("stripe@claude-plugins-official"). */
  id: string;
  name: string;
  maker: string;
  about: string;
  logo: string;
  url: string;
}

export interface Market {
  agents: MarketItem[];
  /** `can` is what a skill does besides reading, such as "change payroll". Empty when its description doesn't say. */
  skills: (MarketItem & { topic: string; can?: string })[];
  for_you: { id: string; why: string }[];
  stack: string[];
  /** False when the list is the one that came with the app. */
  live: boolean;
}

// ---- Media ----

export interface Network {
  id: string;
  name: string;
  logo: string;
  /** False for the ones Buffer can hold, but FundaOS doesn't post to. */
  writes: boolean;
  limit: number;
  picture: boolean;
  /** A page that opens with the text filled in, when the network has one. */
  share: string | null;
  open: string | null;
}

export interface MediaPage {
  networks: Network[];
  buffer: { state: "linked" | "expired" | "off"; logo: string };
  /** Whether there is mail to find press in. */
  mail?: boolean;
  press: { email_id: string; name: string; subject: string | null; at: string | null; answered: boolean }[];
  watch: string | null;
  demo: boolean;
}

export interface SocialPost {
  id: string;
  network: string;
  channel: string | null;
  text: string;
  status: string;
  at: string | null;
  link: string | null;
  error: string | null;
  metrics: { name: string; value: number; unit: string }[];
}

export interface Accounts {
  organizations: number;
  channels: { id: string; network: string; name: string; ok: boolean }[];
  planned: SocialPost[];
  sent: SocialPost[];
}

export interface MentionList {
  items: { source: string; logo: string | null; title: string; text: string; at: string | null; url: string }[];
  /** A news search for the same words, to open in the browser. */
  more: string | null;
}

export interface PublishRequest {
  posts: { channel: string; text: string }[];
  when: "now" | "queue" | "at";
  at?: string;
  picture?: { name: string; data: string };
}

export interface PostResult {
  channel: string;
  ok: boolean;
  error: string | null;
  /** The same post went out a moment ago, so it wasn't posted again. */
  repeated?: boolean;
}

// ---- Raising, issues and leads ----

export type Stage = "contacted" | "meeting" | "diligence" | "term_sheet" | "committed" | "passed";
export type Round = "Pre-seed" | "Seed" | "Series A" | "Series B" | "Series C" | "Bridge";

interface Found<T> {
  value: T | null;
  /** The email it was read from. */
  from: { who: string | null; subject: string | null; at: string | null } | null;
  by: "you" | "email" | null;
}

export interface Investor {
  email: string;
  name: string | null;
  firm: string;
  stage: Stage;
  amount?: number | null;
  next_step: string | null;
  emails: number;
  last: { id: string; subject: string | null; snippet: string; at: string | null } | null;
  days_quiet: number | null;
  score: number;
  likelihood: string;
}

export interface Raise {
  round: Found<Round>;
  target: Found<number>;
  committed: number;
  investors: Investor[];
  scanned_at: string | null;
  read_by: "ai" | "rules" | null;
  stale: boolean;
}

export interface Issues {
  down: { id: number; name: string; since: string; cause: string | null }[];
  reports: { email_id: string; from: string; subject: string | null; at: string | null }[];
  github: {
    connected: boolean;
    error: string | null;
    issues: GithubIssue[];
    you?: string | null;
  };
}

export interface Lead {
  email_id: string;
  name: string;
  email: string;
  wants: string[];
  subject: string | null;
  at: string | null;
  answered: boolean;
  /** Not answered, and not marked done or snoozed either. */
  waiting: boolean;
  plan: string | null;
}

export interface Monitor {
  id: number;
  name: string;
  url: string;
  status: "up" | "down" | "unknown";
  latency_ms: number | null;
  last_checked_at: string | null;
  /** The last check is a while ago, so the status is how it was then. Left out by an older server. */
  stale?: boolean;
  uptime_24h: number | null;
  /** How much of the last 24 hours it was watched. Checks only run while FundaOS does. Older servers leave it out. */
  watched_24h_minutes?: number;
  /** Minutes down in each of the last 24 hours, oldest first. Null for an hour nobody watched. Older servers leave it out. */
  hours?: (number | null)[];
}

export interface IncidentLogEntry {
  at: string;
  ok: boolean;
  status: number | null;
  latency_ms: number | null;
  error: string | null;
}

export interface Incident {
  id: number;
  monitor_id: number;
  monitor: string | null;
  started_at: string;
  resolved_at: string | null;
  cause: string | null;
  summary: string | null;
  /** How long it was down, counting only while FundaOS was watching. `watched` is false when that isn't all of it. */
  minutes_down: number;
  watched: boolean;
  log?: IncidentLogEntry[];
}

export interface BriefItem {
  title: string;
  detail: string;
  kind: "email" | "metric" | "system" | "code" | "meeting" | "connect" | "other";
  priority: "high" | "medium" | "low";
  ref_id: string | null;
  /** Every email in a line about several. */
  refs?: string[];
}

export interface Brief {
  id: number;
  created_at: string;
  headline: string;
  items: BriefItem[];
  written_by: "ai" | "rules" | "ai_failed" | null;
  /** What the brief looked at, in words such as "email". Null or left out by servers and briefs from before this was kept. */
  checked?: string[] | null;
  missing?: string[];
  /** The names of the accounts that didn't answer. */
  failed?: string[];
}

export interface InvestorUpdate {
  id: number;
  created_at: string;
  period: string;
  subject: string;
  body: string;
  metrics: Partial<Metrics>;
  recipients: string[];
  status: "draft" | "sent";
  sent_at: string | null;
  /** As in EmailFull. */
  send?: SendMark | null;
}

export type Provider = "gmail" | "stripe" | "github" | "mercury" | "calendar";
/** What happened when a key was tried. "unchecked" means nobody answered, so it may still be right. */
export interface KeyResult {
  status: "ok" | "rejected" | "unchecked";
  detail: string;
  /** Said when the key can do more than read. */
  warning?: string;
}

export type Connections = Record<Provider, { connected: boolean; via: string | null }>;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  sources?: string[];
  /** Which models worked on the answer. */
  team?: TeamMember[];
  /** Not an answer: the server has no AI key. */
  needsKey?: boolean;
  /** Put together from the founder's data without AI, and the page it comes from. */
  lookedUp?: { to: string; label: string };
}

export interface MeetingPrep {
  id: string;
  title: string;
  start: string;
  end: string | null;
  location: string | null;
  link: string | null;
  attendees: { email: string; name: string | null }[];
  kind: "investor" | "customer" | "external" | "internal";
  points: string[];
  context: {
    emails: { id: string; subject: string | null; status: string; received_at: string | null; summary: string | null }[];
    customers: Record<string, unknown>[];
    pull_requests: { number: number; title: string; url: string; merged?: boolean; state?: string }[];
  };
}

export interface AIPrep {
  headline: string;
  talking_points: string[];
  watch_out: string | null;
}

/** What the server keeps for this account. */
export interface StoredData {
  emails: number;
  briefs: number;
  updates: number;
  sites: number;
  /** Names of the apps and AI companies with a key or a sign-in stored there. */
  access: string[];
  /** The database file, when the server is the founder's own. */
  file: string | null;
}

// Minutes east of UTC, which is what the server expects.
const tzOffset = () => -new Date().getTimezoneOffset();

// ---- Endpoints ----

export const api = {
  me: () => request<Me>("GET", "/me", undefined, ["id"]),
  updateMe: (patch: Partial<Me>) => request<Me>("PATCH", "/me", patch, ["id"]),
  /** A link for the browser. `account` in the state is who signed in there. */
  googleSignIn: () => request<{ url: string }>("POST", "/account/google"),
  googleState: () => request<{ account: Account | null; failed: string | null }>("GET", "/account/google"),
  restartDemo: (setup: boolean) => request<{ ok: boolean }>("POST", "/demo/restart", { setup }),
  myData: () => request<StoredData>("GET", "/me/data", undefined, ["access"]),
  /** Deletes the stored copy of the mail. Nothing changes in Gmail. */
  deleteMyMail: () => request<{ deleted: number }>("DELETE", "/me/mail"),
  /** Deletes the account and everything stored for it, keys and sign-ins included. */
  deleteMe: () => request<{ ok: boolean }>("DELETE", "/me", { keys_too: true }),
  connections: () => request<{ providers: Connections; nango_enabled: boolean }>("GET", "/connections", undefined, ["providers"]),
  connectSession: (provider: Provider) =>
    request<{ connect_link: string; token: string }>("POST", "/connections/session", { provider }),
  /** Tries keys on the server without saving them. */
  checkKeys: async (values: Partial<Record<ServerKey, string>>) =>
    (await request<{ results: Partial<Record<ServerKey, KeyResult>> }>("POST", "/connections/check", { values })).results,
  metrics: () => request<Metrics>("GET", "/metrics", undefined, ["cash_on_hand", "monthly_expenses"]),
  /** `known` are the versions this change follows. With any other on the server, another window was there first. */
  saveWorkspace: (ws: Workspace, known?: (string | null)[]) => request<{ workspace: Workspace }>("PUT", "/me/workspace", { ...ws, known }),
  githubActivity: (days = 7) => request<GithubActivity>("GET", `/github/activity?days=${days}`, undefined, ["repos"]),
  meetingsToday: () => request<{ connected: boolean; events: MeetingPrep[] }>("GET", `/calendar/today?tz_offset=${tzOffset()}`, undefined, ["events"]),
  meetingBrief: (id: string) =>
    request<AIPrep>("POST", `/calendar/prep/${encodeURIComponent(id)}?tz_offset=${tzOffset()}`),

  inbox: (view: "open" | SideView = "open") => request<{ emails: EmailSummary[] }>("GET", `/inbox?view=${view}`, undefined, ["emails"]),
  searchInbox: (q: string) => request<{ emails: EmailSummary[]; more: boolean }>("GET", `/inbox/search?q=${encodeURIComponent(q)}`, undefined, ["emails"]),
  syncInbox: () => request<Synced>("POST", "/inbox/sync"),
  email: (id: string) => request<EmailFull>("GET", `/inbox/${encodeURIComponent(id)}`, undefined, ["id"]),
  draft: (id: string, fix?: FixChanges) =>
    request<EmailFull>("POST", `/inbox/${encodeURIComponent(id)}/draft`, fix && { fix }),
  patchEmail: (id: string, patch: Partial<Pick<EmailFull, "draft" | "draft_sources" | "status" | "lane" | "snoozed_until">>) =>
    request<EmailFull>("PATCH", `/inbox/${encodeURIComponent(id)}`, patch),
  rewrite: (id: string, text: string, how: "shorter" | "warmer" | "custom", instruction = "") =>
    request<{ text: string }>("POST", `/inbox/${encodeURIComponent(id)}/rewrite`, { text, how, instruction }),
  fixPrompt: (id: string, holder?: string) => request<FixPlan>("POST", `/inbox/${encodeURIComponent(id)}/fix-prompt`, holder ? { holder } : undefined),
  issueNow: (repo: string, number: number) => request<IssueNow>("GET", `/issues/now?repo=${encodeURIComponent(repo)}&number=${number}`),
  /** Rejects with the claim of whoever has it. */
  takeFix: (claim: { email_id: string; holder: string; who: string; issue?: { repo: string; number: number }; instead_of?: string }) => request<{ claim: FixClaim }>("POST", "/fix-claims", claim),
  keepFix: (id: string, holder: string) => request<{ ok: boolean }>("PATCH", `/fix-claims/${encodeURIComponent(id)}`, { holder }),
  leaveFix: (id: string, holder: string) => request<{ ok: boolean }>("POST", `/fix-claims/${encodeURIComponent(id)}/release`, { holder }),
  joinFix: (id: string, holder: string, email_id: string) => request<{ ok: boolean }>("POST", `/fix-claims/${encodeURIComponent(id)}/customers`, { holder, email_id }),
  /** With `bug`, the email reads like a bug report, and its sender stays on Home until it is fixed. */
  send: (id: string, body: string, bug: boolean, again: boolean) => request<EmailFull>("POST", `/inbox/${encodeURIComponent(id)}/send`, { body, bug, again }),
  /** The founder says that a reply nobody could say about went out. */
  wentOut: (id: string) => request<EmailFull>("POST", `/inbox/${encodeURIComponent(id)}/went-out`),

  promises: () => request<Promises>("GET", "/promises", undefined, ["promises"]),
  fixNews: (holder: string, email_id: string, news: "started" | "ready" | "undone" | "stopped", commits: string[] = [], files = 0) =>
    request<Promises>("POST", "/promises/fix", { email_id, news, commits, files, holder }),
  /** Looks whether a merged pull request holds a fix. The server asks GitHub every couple of minutes at most. */
  checkMerges: () => request<Promises>("POST", "/promises/check"),
  patchPromise: (id: number, patch: { fixed?: boolean; commits?: string[]; files?: number; shipped?: boolean; dropped?: boolean; seen?: true; draft?: string; draft_sources?: string[] }) =>
    request<Promises>("PATCH", `/promises/${id}`, patch),
  draftFollowUp: (id: number, email_id: string, fix?: FixChanges) => request<EmailFull>("POST", `/promises/${id}/draft`, { email_id, fix }),
  tell: (id: number, email_id: string, body: string, again: boolean) => request<EmailFull>("POST", `/promises/${id}/tell`, { email_id, body, again }),
  toldThem: (id: number) => request<Promises>("POST", `/promises/${id}/went-out`),

  systems: () => request<{ monitors: Monitor[]; incidents: Incident[] }>("GET", "/systems", undefined, ["monitors", "incidents"]),
  addMonitor: (name: string, url: string) => request<Monitor & { known?: boolean }>("POST", "/systems/monitors", { name, url }),
  deleteMonitor: (id: number) => request<{ ok: boolean }>("DELETE", `/systems/monitors/${id}`),
  checkNow: () => request<{ checked: number }>("POST", "/systems/check"),
  incident: (id: number) => request<Incident>("GET", `/systems/incidents/${id}`, undefined, ["id"]),
  explainIncident: (id: number) => request<Incident>("POST", `/systems/incidents/${id}/summarize`),
  /** Puts back an earlier explanation. */
  restoreIncident: (id: number, summary: string) => request<Incident>("PATCH", `/systems/incidents/${id}`, { summary }),

  /** Today's brief. The server writes it on the first call of the founder's day, and only once. */
  brief: () => request<{ brief: Brief }>("POST", `/brief/today?tz_offset=${tzOffset()}`, undefined, ["brief"]),
  refreshBrief: () => request<{ brief: Brief }>("POST", `/brief/refresh?tz_offset=${tzOffset()}`),
  runwayPlan: () => request<{ plan: Plan | null }>("GET", "/runway/plan", undefined, ["plan"]),
  saveRunwayPlan: (plan: Plan) => request<{ plan: Plan }>("PUT", "/runway/plan", plan),
  ask: (question: string, history: ChatTurn[]) =>
    request<{ answer: string; sources: string[]; team: TeamMember[] }>("POST", "/ask", {
      question,
      history: history.slice(-20).map(({ role, content }) => ({ role, content })),
    }),

  apps: () => request<Apps>("GET", "/apps", undefined, ["apps"]),
  /** A link that opens the app's own sign-in in the browser. It works once. */
  signIn: (id: string) => request<{ url: string }>("POST", `/apps/${id}/signin`),
  saveToken: (id: string, token: string) => request<{ checked: boolean }>("PUT", `/apps/${id}/token`, { token }),
  unlinkApp: (id: string) => request<{ ok: boolean }>("DELETE", `/apps/${id}`),

  ai: () => request<AiState>("GET", "/ai", undefined, ["providers", "tiers"]),
  aiModels: (provider: AiProvider) => request<{ models: { id: string; name: string }[] }>("GET", `/ai/models/${provider}`, undefined, ["models"]),
  saveAiKey: (provider: AiProvider, key: string) => request<AiState & { checked: boolean }>("PUT", `/ai/keys/${provider}`, { key }),
  removeAiKey: (provider: AiProvider) => request<AiState>("DELETE", `/ai/keys/${provider}`),
  /** A link for the browser. For Claude, it looks whether the sign-in in the terminal works. */
  aiSignInLink: (provider: AiProvider, another = false) => request<{ url: string }>("POST", `/ai/signin/${provider}`, { another }),
  checkClaudeSignIn: () => request<AiState>("POST", "/ai/signin/anthropic", {}),
  aiSignOut: (provider: AiProvider) => request<AiState & { told: boolean }>("DELETE", `/ai/signin/${provider}`),
  changeAi: (patch: Partial<Record<Tier, { provider: AiProvider; model: string } | null>> & { monthly_budget?: number | null }) =>
    request<AiState>("PATCH", "/ai", patch),

  market: () => request<Market>("GET", "/market", undefined, ["agents", "skills", "stack"]),
  changeStack: (id: string, on: boolean) => request<{ stack: string[] }>("PUT", "/market/stack", { id, on }),

  media: () => request<MediaPage>("GET", "/media", undefined, ["networks", "buffer", "press"]),
  mediaAccounts: (fresh = false) => request<Accounts>("GET", `/media/accounts${fresh ? "?fresh=true" : ""}`, undefined, ["channels", "planned", "sent"]),
  mentions: () => request<MentionList>("GET", "/media/mentions", undefined, ["items"]),
  watchFor: (words: string | null) => request<{ watch: string | null }>("PUT", "/media/watch", { words }),
  writePosts: (about: string, networks: string[]) => request<{ posts: { network: string; text: string; added: string[] }[] }>("POST", "/media/write", { about, networks }),
  /** Only the Post button calls this. */
  publishPosts: (body: PublishRequest) => request<{ results: PostResult[] }>("POST", "/media/post", body, ["results"]),

  raise: () => request<Raise>("GET", "/raise", undefined, ["round", "target", "investors"]),
  scanRaise: () => request<Raise>("POST", "/raise/scan"),
  changeRaise: (patch: { round?: Round | "none" | null; target?: number | null }) => request<Raise>("PATCH", "/raise", patch),
  changeInvestor: (patch: { email: string; name?: string; firm?: string; stage?: Stage; amount?: number | null; hidden?: boolean }) =>
    request<Raise>("PUT", "/raise/investors", patch),
  /** Without `github` only what this server knows itself, and `github` in the answer is empty. */
  issues: (github = true) => request<Issues>("GET", github ? "/issues" : "/issues?ask_github=false", undefined, ["down", "reports", "github"]),
  /** What the people with open mail pay. An older server doesn't know. */
  waitingCustomers: () =>
    request<{ customers: Record<string, unknown>[]; checked: boolean }>("GET", "/customers/waiting", undefined, ["customers"]).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return { customers: [], checked: false };
      throw e;
    }),
  leads: () => request<{ mail: boolean; leads: Lead[] }>("GET", "/leads", undefined, ["leads"]),

  updates: () => request<{ updates: InvestorUpdate[] }>("GET", "/updates", undefined, ["updates"]),
  generateUpdate: () => request<InvestorUpdate>("POST", "/updates/generate"),
  patchUpdate: (id: number, patch: Partial<Pick<InvestorUpdate, "subject" | "body" | "recipients">> & { body_was?: string }) =>
    request<InvestorUpdate>("PATCH", `/updates/${id}`, patch),
  /** Only a draft. What was sent stays on record. */
  deleteUpdate: (id: number) => request<{ ok: boolean }>("DELETE", `/updates/${id}`),
  sendUpdate: (id: number, again: boolean) => request<InvestorUpdate>("POST", `/updates/${id}/send`, { again }),
  updateWentOut: (id: number) => request<InvestorUpdate>("POST", `/updates/${id}/went-out`),
};
