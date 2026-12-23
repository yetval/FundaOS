import { getToken } from "./auth";
import { setReachable } from "./online";
import type { Plan } from "./runway";
import { apiUrl, revive, type ServerKey } from "./server";

export class ApiError extends Error {
  status: number;
  code?: string;
  provider?: string;
  constructor(status: number, message: string, code?: string, provider?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.provider = provider;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await getToken();
  let res: Response;
  try {
    res = await fetch(`${apiUrl()}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    setReachable(false);
    revive();
    throw new ApiError(0, `Can't reach the FundaOS server at ${apiUrl()}`, "offline");
  }
  setReachable(true);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A rejected field comes back as a list, each entry with its own message.
    const first = Array.isArray(data.detail) ? data.detail[0]?.msg : data.detail;
    const detail = typeof first === "string" ? first : `Request failed (${res.status})`;
    throw new ApiError(res.status, detail, data.code, data.provider);
  }
  return data as T;
}

/** True when the server couldn't be reached at all. The top bar already says so. */
export const isOffline = (error: Error | null) => error instanceof ApiError && error.code === "offline";

// ---- Types ----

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
  workspace: Workspace | null;
  server?: { demo_mode: boolean; ai_enabled: boolean; nango_enabled: boolean };
}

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
  draft: string | null;
  draft_sources: string[];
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
  cash_as_of?: string;
  bank_error?: string;
}

export interface Monitor {
  id: number;
  name: string;
  url: string;
  status: "up" | "down" | "unknown";
  latency_ms: number | null;
  last_checked_at: string | null;
  uptime_24h: number | null;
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
  log?: IncidentLogEntry[];
}

export interface BriefItem {
  title: string;
  detail: string;
  kind: "email" | "metric" | "system" | "code" | "meeting" | "connect" | "other";
  priority: "high" | "medium" | "low";
  ref_id: string | null;
}

export interface Brief {
  id: number;
  created_at: string;
  headline: string;
  items: BriefItem[];
  written_by: "ai" | "rules" | "ai_failed" | null;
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
}

export type Provider = "gmail" | "stripe" | "github" | "mercury" | "calendar";
/** What happened when a key was tried. "unchecked" means nobody answered, so it may still be right. */
export interface KeyResult {
  status: "ok" | "rejected" | "unchecked";
  detail: string;
}

export type Connections = Record<Provider, { connected: boolean; via: string | null }>;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  sources?: string[];
  /** Not an answer: the server has no AI key. */
  needsKey?: boolean;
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

// Minutes east of UTC, which is what the server expects.
const tzOffset = () => -new Date().getTimezoneOffset();

// ---- Endpoints ----

export const api = {
  me: () => request<Me>("GET", "/me"),
  updateMe: (patch: Partial<Me>) => request<Me>("PATCH", "/me", patch),
  connections: () => request<{ providers: Connections; nango_enabled: boolean }>("GET", "/connections"),
  connectSession: (provider: Provider) =>
    request<{ connect_link: string; token: string }>("POST", "/connections/session", { provider }),
  /** Tries keys on the server without saving them. */
  checkKeys: async (values: Partial<Record<ServerKey, string>>) =>
    (await request<{ results: Partial<Record<ServerKey, KeyResult>> }>("POST", "/connections/check", { values })).results,
  metrics: () => request<Metrics>("GET", "/metrics"),
  saveWorkspace: (ws: Workspace) => request<{ workspace: Workspace }>("PUT", "/me/workspace", ws),
  githubActivity: (days = 7) => request<GithubActivity>("GET", `/github/activity?days=${days}`),
  meetingsToday: () => request<{ connected: boolean; events: MeetingPrep[] }>("GET", `/calendar/today?tz_offset=${tzOffset()}`),
  meetingBrief: (id: string) =>
    request<AIPrep>("POST", `/calendar/prep/${encodeURIComponent(id)}?tz_offset=${tzOffset()}`),

  inbox: (view: "open" | SideView = "open") => request<{ emails: EmailSummary[] }>("GET", `/inbox?view=${view}`),
  searchInbox: (q: string) => request<{ emails: EmailSummary[]; more: boolean }>("GET", `/inbox/search?q=${encodeURIComponent(q)}`),
  syncInbox: () => request<{ added: number }>("POST", "/inbox/sync"),
  email: (id: string) => request<EmailFull>("GET", `/inbox/${encodeURIComponent(id)}`),
  draft: (id: string, fix?: FixChanges) =>
    request<EmailFull>("POST", `/inbox/${encodeURIComponent(id)}/draft`, fix && { fix }),
  patchEmail: (id: string, patch: Partial<Pick<EmailFull, "draft" | "status" | "lane" | "snoozed_until">>) =>
    request<EmailFull>("PATCH", `/inbox/${encodeURIComponent(id)}`, patch),
  rewrite: (id: string, text: string, how: "shorter" | "warmer" | "custom", instruction = "") =>
    request<{ text: string }>("POST", `/inbox/${encodeURIComponent(id)}/rewrite`, { text, how, instruction }),
  fixPrompt: (id: string) =>
    request<{ prompt: string; pull_requests: { number: number; title: string }[] }>(
      "POST",
      `/inbox/${encodeURIComponent(id)}/fix-prompt`,
    ),
  send: (id: string, body: string) => request<EmailFull>("POST", `/inbox/${encodeURIComponent(id)}/send`, { body }),

  systems: () => request<{ monitors: Monitor[]; incidents: Incident[] }>("GET", "/systems"),
  addMonitor: (name: string, url: string) => request<Monitor>("POST", "/systems/monitors", { name, url }),
  deleteMonitor: (id: number) => request<{ ok: boolean }>("DELETE", `/systems/monitors/${id}`),
  checkNow: () => request<{ checked: number }>("POST", "/systems/check"),
  incident: (id: number) => request<Incident>("GET", `/systems/incidents/${id}`),
  explainIncident: (id: number) => request<Incident>("POST", `/systems/incidents/${id}/summarize`),

  /** Today's brief. The server writes it on the first call of the founder's day, and only once. */
  brief: () => request<{ brief: Brief }>("POST", `/brief/today?tz_offset=${tzOffset()}`),
  refreshBrief: () => request<{ brief: Brief }>("POST", `/brief/refresh?tz_offset=${tzOffset()}`),
  runwayPlan: () => request<{ plan: Plan | null }>("GET", "/runway/plan"),
  saveRunwayPlan: (plan: Plan) => request<{ plan: Plan }>("PUT", "/runway/plan", plan),
  ask: (question: string, history: ChatTurn[]) =>
    request<{ answer: string; sources: string[] }>("POST", "/ask", {
      question,
      history: history.slice(-20).map(({ role, content }) => ({ role, content })),
    }),

  updates: () => request<{ updates: InvestorUpdate[] }>("GET", "/updates"),
  generateUpdate: () => request<InvestorUpdate>("POST", "/updates/generate"),
  patchUpdate: (id: number, patch: Partial<Pick<InvestorUpdate, "subject" | "body" | "recipients">>) =>
    request<InvestorUpdate>("PATCH", `/updates/${id}`, patch),
  sendUpdate: (id: number) => request<InvestorUpdate>("POST", `/updates/${id}/send`),
};
