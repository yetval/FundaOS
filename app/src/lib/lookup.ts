import type { api, ChatTurn, Incident, Lead, Metrics } from "./api";
import { headline, people, planDay } from "./day.ts";
import * as cache from "./cache.ts";
import { CAP_MONTHS, EMPTY_PLAN, forecast, forecastText, monthsText, planLabel, planText, runwaySource, startingPoint, untilText, type Plan } from "./runway.ts";
import { waitingLine } from "./promises.ts";
import { money, timeAgo } from "./utils.ts";
import { answerWhatIf, readWhatIf } from "./whatIf.ts";

/*
 * Answers that need no AI model: the suggested questions (workspace/roles.ts) that the founder's data answers by itself,
 * and what-ifs about the runway, which the forecast answers. Guessing what any other question means is the AI's job.
 */

type Reads = Pick<typeof api, "metrics" | "brief" | "inbox" | "promises" | "meetingsToday" | "raise" | "issues" | "githubActivity" | "systems" | "leads" | "runwayPlan">;
interface Known {
  now: Date;
  investors: string[];
  /** The sample company, whose numbers must not pass for real ones. */
  sample: boolean;
}
type Answer = Pick<ChatTurn, "content" | "sources" | "lookedUp">;
type Look = (read: Reads, known: Known) => Promise<Answer>;

const plain = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();
const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : (words[0] ?? ""));
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Up to three by name, and how many more there are. */
const some = (words: string[]) => (words.length > 3 ? `${words.slice(0, 3).join(", ")} and ${words.length - 3} more` : list(words));
/** The server lists this many at most, so a full list may not be all of them. */
const MOST_ISSUES = 100;
const MOST_REPORTS = 8;
const MOST_LEADS = 12;
const atLeast = (n: number, most: number) => (n >= most ? "At least " : "");
const quoted = (text: string | null) => `“${text || "No subject"}”`;

const say = (content: string, source: string | null, to: string, label: string): Answer => ({ content, sources: source ? [source] : [], lookedUp: { to, label } });
const notLinked = (name: string, part: string) => say(`${name} isn't linked, so there is nothing to look this up in.`, null, `/settings?open=${part}`, `Link ${name}`);

/** The plan as the Runway page has it, a change that isn't saved yet included. Null when it can't be read. */
const planOf = async (read: Reads): Promise<Plan | null> => cache.peek<Plan>("runway-plan") ?? (await read.runwayPlan().then(({ plan }) => plan ?? EMPTY_PLAN, () => null));

const noNumbers = (m: Metrics) => say(m.bank_error ?? "Your cash in the bank and your monthly expenses aren't filled in yet. Those two numbers are enough to work it out.", null, "/settings?open=company", "Add cash and expenses");

const runway: Look = async (read, { now, sample }) => {
  const [m, plan] = await Promise.all([read.metrics(), planOf(read)]);
  const at = startingPoint(m);
  if (!at) return noNumbers(m);
  const planned = !plan ? " Your saved plan didn't load, so it isn't counted." : planText(plan, at, now) ? ` ${planLabel(plan, now, at)}: ${forecastText(forecast(at, plan, now)).replace(/ mo$/, " months")}.` : "";
  const until = untilText(forecast(at, EMPTY_PLAN, now), now);
  const from = `${money(at.cash)} in cash${at.burn > 0 ? ` and ${money(at.burn)} net burn a month` : ", and money in covers money out"}`;
  // Past ten years the sentence after it says all there is to say.
  return say(m.runway_months === null || m.runway_months > CAP_MONTHS ? `${until}. You have ${from}.${planned}` : `${monthsText(m.runway_months)}. ${until}, from ${from}.${planned}`, runwaySource(m, sample), "/runway", "Open Runway");
};

/** "How long does our cash last if we hire two people?" Null for any other kind of question. */
function whatIf(question: string): Look | null {
  const asked = readWhatIf(question, new Date());
  if (!asked) return null;
  if ("problem" in asked) return async () => say(asked.problem, null, "/runway", "Open Runway");
  if (!asked.changes.length) return runway;
  return async (read, { now, sample }) => {
    const ours = asked.changes.some((c) => c.kind === "raise" && c.amount === null);
    const [m, plan, raise] = await Promise.all([read.metrics(), planOf(read), ours ? read.raise() : null]);
    return startingPoint(m) ? say(answerWhatIf(asked.changes, m, plan, raise, now), runwaySource(m, sample), "/runway", "Open Runway") : noNumbers(m);
  };
}

/** Whether the forecast answers this one, whoever else could. A model shouldn't do this math. */
export const isWhatIf = (question: string) => {
  const asked = readWhatIf(question, new Date());
  return asked !== null && "changes" in asked && asked.changes.length > 0;
};

const attention: Look = async (read, { now, investors, sample }) => {
  const [{ brief }, { emails }, meetings, metrics, kept, systems] = await Promise.all([
    read.brief(), read.inbox(), read.meetingsToday().catch(() => null), read.metrics().catch(() => null), read.promises().catch(() => null), read.systems().catch(() => null),
  ]);
  const promises = kept?.promises ?? [];
  const { decisions } = planDay(brief, { emails, meetings: meetings?.events ?? [], metrics, investors, now, promises, incidents: systems?.incidents });
  const open = promises.filter((p) => !p.told_at);
  const mine = new Set(promises.flatMap((p) => p.email_ids));
  const first = headline(decisions.length, brief.items.filter((i) => i.priority === "high").length, brief, people(emails.filter((e) => e.lane === "reply" && !mine.has(e.id))).length, open.length ? waitingLine(open) : null);
  const what = decisions.map((d) => (d.email ? `${quoted(d.title)} from ${d.from}` : d.title));
  return say(what.length ? `${first}: ${some(what)}.` : `${first}.`, sample ? "the sample morning brief" : "your morning brief", "/", "Open Home");
};

const investorsToChase: Look = async (read, { sample }) => {
  const raise = await read.raise();
  const open = raise.investors.filter((i) => i.stage !== "passed" && i.stage !== "committed").slice(0, 3);
  if (!open.length) return say(raise.scanned_at ? "No open investor conversations were found in your email." : raise.investors.length ? "Everyone on your list has committed or passed. Link Gmail to find more in your email." : "No investors yet. Add one on the Investors page, or link Gmail to find them in your email.", null, "/raise", "Open Investors");
  const who = open.map((i) => `${i.name || i.email}${i.firm ? ` at ${i.firm}` : ""}${i.last?.at ? ` (last wrote ${timeAgo(i.last.at)})` : ""}`);
  return say(`Most likely first: ${list(who)}. That order is by how far along you are with them and how recently they wrote.`, sample ? "sample email" : "your email", "/raise", "Open Investors");
};

const raiseStands: Look = async (read, { sample }) => {
  const raise = await read.raise();
  const open = raise.investors.filter((i) => i.stage !== "passed").length;
  if (!raise.round.value && !raise.target.value && !open) return say("No round has been found or filled in yet.", null, "/raise", "Open Investors");
  const committed = raise.target.value ? `${money(raise.committed)} of ${money(raise.target.value)} is committed` : `${money(raise.committed)} is committed`;
  const unsaid = raise.investors.filter((i) => i.stage === "committed" && !i.amount).length;
  return say(`${raise.round.value ? `${raise.round.value}: ` : ""}${committed}${unsaid ? `, and ${count(unsaid, "investor")} said yes without an amount` : ""}. ${count(open, "investor")} ${open === 1 ? "hasn't" : "haven't"} passed.`, sample ? "sample email" : "your email and what you filled in", "/raise", "Open Investors");
};

const issues: Look = async (read, { sample }) => {
  const { github } = await read.issues();
  if (!github.connected) return notLinked("GitHub", "github");
  if (github.error) throw new Error(github.error);
  const found = github.issues.map((i) => `#${i.number} ${i.title}`);
  return say(found.length ? `${atLeast(found.length, MOST_ISSUES)}${count(found.length, "open issue")}, newest first: ${some(found)}.` : "There are no open issues.", sample ? "sample GitHub data" : "GitHub", "/", "Open Home");
};

const shipped: Look = async (read, { sample }) => {
  let repos;
  try {
    ({ repos } = await read.githubActivity(7));
  } catch (e) {
    if ((e as { code?: string }).code === "not_connected") return notLinked("GitHub", "github");
    throw e;
  }
  const merged = repos.flatMap((r) => r.merged_pull_requests).sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at));
  return say(merged.length ? `${count(merged.length, "pull request")} merged in the last 7 days: ${some(merged.map((p) => p.title))}.` : "No pull requests were merged in the last 7 days.", sample ? "sample GitHub data" : "GitHub", "/", "Open Home");
};

const outages: Look = async (read, { now, sample }) => {
  const source = sample ? "sample data" : "FundaOS's own checks";
  const { monitors, incidents } = await read.systems();
  if (!monitors.length) return say("No site is being watched yet, so this isn't known.", null, "/systems", "Open Systems");
  // Checks only run while the app does, so a clean week is what was seen and not a promise.
  if (!incidents.length) return say(monitors.some((m) => m.last_checked_at) ? `None was seen on ${list(monitors.map((m) => m.name))}. FundaOS only checks while it's open.` : "No site has been checked yet, so this isn't known.", source, "/systems", "Open Systems");
  const told = (incidents as (Incident & { minutes_down?: number; watched?: boolean })[]).map((i) => {
    const minutes = i.minutes_down ?? Math.max(1, Math.round(((i.resolved_at ? Date.parse(i.resolved_at) : now.getTime()) - Date.parse(i.started_at)) / 60_000));
    const lasted = `${i.watched === false ? "at least " : ""}${minutes < 120 ? count(minutes, "minute") : `${Math.round(minutes / 60)} hours`}`;
    return i.resolved_at ? `${i.monitor} was down for ${lasted} ${timeAgo(i.started_at)}` : `${i.monitor} is down now, for ${lasted} so far`;
  });
  return say(`Yes. ${some(told)}.`, source, "/systems", "Open Systems");
};

const customerBugs: Look = async (read, { sample }) => {
  const [{ reports }, { mail }] = await Promise.all([read.issues(), read.leads()]);
  if (!mail) return notLinked("Gmail", "gmail");
  const text = reports.length ? `${atLeast(reports.length, MOST_REPORTS)}${count(reports.length, "open email reads", "open emails read")} like a bug report: ${some(reports.map((r) => `${quoted(r.subject)} from ${r.from}`))}.` : "No open email reads like a bug report.";
  return say(text, sample ? "sample email" : "your email", reports.length === 1 ? `/inbox?id=${encodeURIComponent(reports[0].email_id)}` : "/inbox", reports.length === 1 ? "Open the email" : "Open Inbox");
};

const leadsWaiting: Look = async (read, { sample }) => {
  const { mail, leads } = await read.leads();
  if (!mail && !leads.length) return notLinked("Gmail", "gmail");
  const waiting = (leads as (Lead & { waiting?: boolean })[]).filter((l) => l.waiting ?? !l.answered);
  const text = waiting.length ? `${leads.length >= MOST_LEADS ? "At least " : ""}${count(waiting.length, "person is", "people are")} waiting: ${some(waiting.map((l) => `${l.name}, about ${list(l.wants).toLowerCase()}`))}.` : "None. Nobody who asked about price, a demo or a trial in the last 45 days is still waiting.";
  return say(text, sample ? "sample email" : "your email", waiting.length === 1 ? `/inbox?id=${encodeURIComponent(waiting[0].email_id)}` : "/inbox", waiting.length === 1 ? "Open the email" : "Open Inbox");
};

const newCustomers: Look = async (read, { sample }) => {
  const m = await read.metrics();
  if (!m.connected) return notLinked("Stripe", "stripe");
  if (m.error || m.new_customers_30d == null) throw new Error(m.error ?? "Stripe didn't say.");
  return say(`${count(m.new_customers_30d, "new customer")} in the last 30 days${m.churned_30d !== undefined ? `, and ${m.churned_30d} left` : ""}.`, sample ? "sample Stripe data" : "Stripe", "/", "Open Home");
};

/** By the question as it is offered. The ones that take judgment, such as who is unhappy, are left out. */
export const LOOKUPS: Record<string, Look> = {
  "How much runway do we have?": runway,
  "What needs my attention today?": attention,
  "Which investors should I follow up with?": investorsToChase,
  "What are the most recent issues?": issues,
  "What did we ship this week?": shipped,
  "Did anything go down in the last 7 days?": outages,
  "Which bugs are customers waiting on?": customerBugs,
  "Which leads are waiting on us?": leadsWaiting,
  "How many customers did we add this month?": newCustomers,
  "Where does the raise stand?": raiseStands,
};

const BY_WORDS = new Map(Object.entries(LOOKUPS).map(([q, look]) => [plain(q), look]));

const lookFor = (question: string) => BY_WORDS.get(plain(question)) ?? whatIf(question);

/** Whether this question can be answered without AI. Capitals and punctuation don't matter. */
export const canLookUp = (question: string) => lookFor(question) !== null;

export const lookUp = (question: string, read: Reads, known: Known): Promise<Answer> => lookFor(question)!(read, known);
