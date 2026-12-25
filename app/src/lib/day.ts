import type { Brief, BriefItem, EmailSummary, HomePromise, Incident, Issues, MeetingPrep, Metrics } from "./api";
import { assigned } from "./promises.ts";
import { monthsText } from "./runway.ts";
import { clock, money } from "./utils.ts";

/*
 * Turns the brief into what Home leads with: the decisions waiting on the founder, each with the facts
 * other tools hold about the same person. A fact is only joined when a tool says so itself: Stripe knows the
 * address, and today's calendar names the pull requests about their bug. Only an open issue is matched by
 * its wording, so the founder doesn't start on what someone is already fixing, and it is called similar.
 */

type Issue = Issues["github"]["issues"][number];

export interface Fact {
  kind: "customer" | "code" | "issue" | "meeting" | "revenue" | "runway";
  value: string;
  note: string;
  /** A page about it, such as the pull request. */
  url?: string;
  /** A meeting that has ended. */
  over?: boolean;
}

/** What the linked tools say, before it is matched to an email. */
export interface Known {
  meetings: MeetingPrep[];
  metrics: Metrics | null;
  investors: string[];
  issues?: Issue[];
  /** Who the founder is on GitHub. */
  you?: string | null;
  /** The people with open mail that Stripe knows, under the address they wrote from. */
  customers?: Record<string, unknown>[];
  /** The outages of the last week, and what is down now. */
  incidents?: Incident[];
  now: Date;
}

export interface Decision {
  key: string;
  /** What it's about, in the sender's own words when there is an email. */
  title: string;
  from: string;
  detail: string;
  facts: Fact[];
  item: BriefItem;
  email: EmailSummary | null;
}

export interface Day {
  decisions: Decision[];
  /** The brief's other lines. */
  rest: BriefItem[];
  /** What moved since the last brief, such as "Since yesterday". */
  since: BriefItem | null;
}

const text = (v: unknown) => (typeof v === "string" ? v : "");
const amount = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);
const same = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

/** The next meeting today with whoever wrote the email, or the last one when all are over. */
export function meetingWith(email: Pick<EmailSummary, "id" | "from_email">, meetings: MeetingPrep[], now: Date): MeetingPrep | null {
  const theirs = meetings.filter((m) => m.context.emails.some((e) => e.id === email.id) || m.attendees.some((a) => same(a.email, email.from_email)));
  return theirs.find((m) => new Date(m.end ?? m.start) > now) ?? theirs[theirs.length - 1] ?? null;
}

// Whether a report and an issue are about the same thing, by the words people use. It only ever suggests. The server has
// the same rules in api/app/integrations/github.py, and api/tests/issue_matches.json checks both.
const TROUBLES = {
  timeout: "tim(?:e|es|ed|ing)[ -]?outs?|never (?:finish|end|complete)(?:e?s|e?d)?",
  crash: "crash(?:es|ed|ing)?",
  slow: "slow(?:ly|er|ness)?|lag(?:s|gy|ging)?|takes (?:\\w+ )?(?:\\d+ ?s|seconds|minutes|forever|ages)",
  lost: "missing|lost|los(?:es|ing)|disappear(?:s|ed|ing)?|vanish(?:es|ed)?|blank|empty|cleared",
  wrong: "wrong|incorrect(?:ly)?",
  twice: "twice|duplicat(?:e|es|ed|ing)|doubled?",
  stuck: "stuck|hang(?:s|ing)?|fr(?:eezes|eezing|ozen)|spinning",
  unsent: "never (?:arriv|c[ao]me?|receiv|got|deliver)\\w*|not (?:sent|sending|deliver(?:ed|ing)|arriv(?:ed|ing))|stopped",
  down: "down|outage|offline|50[234]s?",
  broken: "fail(?:s|ed|ing|ures?)?|errors?|broken?|breaks?|corrupt(?:ed|s)?|not work(?:ing)?|(?:do|does|did|is|are|ca|wo)n't(?: work)?|cannot|unable",
};
const TROUBLE = new RegExp(`\\b(?:${Object.entries(TROUBLES).map(([name, words]) => `(?<${name}>${words})`).join("|")})\\b`, "g");
const WAITING = new Set(["timeout", "slow", "stuck"]); // people say one for another
const ALIKE: [RegExp, string][] = [
  [/\b(?:log|sign)(?:s|ged|ging|ing)?[ -]?(?:in|on)\b/g, " login "],
  [/\b(?:sign(?:s|ed|ing)?[ -]?up|regist(?:er|ration)\w*)\b/g, " signup "],
  [/\b(set|check)(?:s|ting|ing)?[ -](up|out)\b/g, " $1$2 "],
  [/\bdownload/g, " export"],
  [/\b(?:billed|billing|invoices?|invoiced)\b/g, " bill "],
];
/** What comes after one of these says where or when, and not what. */
const WHERE = /\b(?:for|when|on|after|in|over|if|before|since|while|during|at|to)\b/;
const FILLER = new Set(
  ("a an the and or of on in to for from with when while after before over under at by as if but so is are was be been has have it its this that " +
    "we our us you your my not no still again very please help urgent hi hey hello re fw fwd issue issues problem problems bug bugs report question " +
    "since today yesterday morning week keeps keep getting get gets got can will all any some just now every each app site website only really me were " +
    "never load loads look looks show shown everything").split(" "),
);

const stem = (word: string) => (word.length > 3 ? word.replace(/^(.{3,})(?:ing|ed|es)$|^(.{2,}[^s])s$/, "$1$2") : word).replace(/y$/, "i").replace(/e$/, "");
const thingsIn = (text: string) =>
  new Set((text.replace(TROUBLE, " ").match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !FILLER.has(w) && !/^\d+$/.test(w)).map(stem));

interface About {
  what: Set<string>;
  /** Where or when it happens. */
  where: Set<string>;
  trouble: string | null;
}

function about(text: string | null): About {
  let plain = (text ?? "").toLowerCase().replace(/[\u2018\u2019`\u00b4]/g, "'");
  const found = [...plain.matchAll(TROUBLE)].map((m) => Object.keys(m.groups!).find((name) => m.groups![name])!);
  const codes = [...plain.matchAll(/\b(50[0-4])s?\b/g)].map((m) => m[1]);
  for (const [words, one] of ALIKE) plain = plain.replace(words, one);
  const cut = WHERE.exec(plain);
  let what = thingsIn(cut ? plain.slice(0, cut.index) : plain);
  let where = thingsIn(cut ? plain.slice(cut.index + cut[0].length) : "");
  if (!what.size) [what, where] = [where, new Set()];
  codes.forEach((c) => what.add(c));
  what.forEach((w) => where.delete(w));
  return { what, where, trouble: found.find((t) => t !== "broken") ?? found[0] ?? null };
}

const count = (of: Set<string>, test: (w: string) => boolean) => [...of].filter(test).length;

/** How many things two sentences share when they are about the same problem, or 0. */
function shared(a: About, b: About): number {
  const [mine, theirs] = [new Set([...a.what, ...a.where]), new Set([...b.what, ...b.where])];
  const both = count(mine, (w) => theirs.has(w));
  // Nothing is wrong, so nearly every word has to agree.
  if (!a.trouble || !b.trouble) return a.trouble === b.trouble && both >= 3 && both > 2 * (mine.size - both) ? both : 0;
  if (a.trouble !== b.trouble && a.trouble !== "broken" && b.trouble !== "broken" && !(WAITING.has(a.trouble) && WAITING.has(b.trouble))) return 0;
  if (a.where.size && b.where.size && !count(a.where, (w) => theirs.has(w)) && !count(b.where, (w) => mine.has(w))) return 0; // Safari only, and the EU server
  if (both < 2 || count(a.what, (w) => b.what.has(w)) < Math.min(2, a.what.size)) return 0;
  const [only, onlyTheirs, apart] = [count(a.what, (w) => !theirs.has(w)), count(b.what, (w) => !mine.has(w)), count(a.where, (w) => !theirs.has(w))];
  if (only && onlyTheirs) return 0; // the CSV and the PDF
  return 2 * only <= both && 2 * onlyTheirs <= both && 2 * apart < both + (both > 2 ? 1 : 0) ? both : 0;
}

const SENTENCES = 8;
const READ = 4000; // characters. What is broken is said near the top

/** The open issue that looks like what an email is about, the one someone is on if there are more. It would rather miss one than name the wrong one. */
export function issueLike<T extends Pick<Issue, "title" | "assignee">>(subject: string | null, issues: T[], body: string | null = null): T | null {
  const reports = [subject, ...((body ?? "").slice(0, READ).match(/[^.!?\n]+/g) ?? []).slice(0, SENTENCES)].map(about);
  let best: { issue: T; score: number } | null = null;
  for (const issue of issues) {
    const theirs = about(issue.title);
    const both = Math.max(...reports.map((r) => shared(r, theirs)));
    const score = both + (issue.assignee ? 1000 : 0);
    if (both && (!best || score > best.score)) best = { issue, score };
  }
  return best?.issue ?? null;
}

export function factsFor(
  email: Pick<EmailSummary, "id" | "from_email" | "subject"> & { body?: string | null; snippet?: string | null },
  { meetings, metrics, investors, issues = [], you = null, customers = [], now }: Known,
): Fact[] {
  const facts: Fact[] = [];
  const meeting = meetingWith(email, meetings, now);

  const customer = [...customers, ...(meeting?.context.customers ?? [])].find((c) => same(text(c.email), email.from_email)) ?? null;
  const pays = amount(customer?.mrr);
  if (customer) {
    const plan = Array.isArray(customer.plans) ? text(customer.plans[0]) : "";
    const name = text(customer.name);
    facts.push({
      kind: "customer",
      value: pays ? `${money(pays, text(customer.currency) || metrics?.currency)} a month` : name || "Customer",
      note: [pays ? name : "", plan].filter(Boolean).join(", ") || "Customer",
    });
  }

  const pr = meeting?.context.pull_requests[0];
  if (pr) facts.push({ kind: "code", value: `PR #${pr.number}${pr.merged ? " merged" : pr.state === "open" ? " open" : ""}`, note: pr.title, url: pr.url || undefined });

  const issue = issueLike(email.subject, issues, ownWords(email.body || email.snippet || ""));
  if (issue) facts.push({ kind: "issue", value: `Issue #${issue.number}, ${assigned(issue, you)}`, note: `Similar: ${issue.title}`, url: issue.url || undefined });

  // An investor asks about the business, so its two numbers stand in for a plan and a pull request.
  if (investors.some((a) => same(a, email.from_email)) || meeting?.kind === "investor") {
    if (metrics?.mrr != null) {
      const change = metrics.mrr_change_pct;
      facts.push({ kind: "revenue", value: `${money(metrics.mrr, metrics.currency)} MRR`, note: change == null ? "From Stripe" : `${change >= 0 ? "Up" : "Down"} ${Math.abs(change)}% this week` });
    }
    if (metrics?.runway_months != null) facts.push({ kind: "runway", value: monthsText(metrics.runway_months), note: "Runway" });
  }

  if (meeting) {
    const over = new Date(meeting.end ?? meeting.start) <= now;
    facts.push({ kind: "meeting", value: clock(meeting.start), note: `${meeting.title}${over ? ", over" : ""}`, over });
  }
  return facts;
}

/** Who wrote these, each of them once. */
export function people(emails: EmailSummary[]): string[] {
  const by = new Map(emails.map((e) => [(e.from_email ?? e.id).toLowerCase(), e.from_name || e.from_email || "Someone"]));
  return [...by.values()];
}

const LOW_MONTHS = 6;
const SHORT_MONTHS = 9;

/** The runway as a thing to know about today, or null while there is enough of it. */
function runwayItem(m: Metrics): BriefItem | null {
  const months = m.runway_months;
  if (months == null || months >= SHORT_MONTHS) return null;
  const detail = [`${money(m.cash_on_hand)} in the bank, ${money(m.net_burn ?? null)} net burn a month.`, ...(m.runway_notes ?? [])].join(" ");
  return { title: `${monthsText(months)} of runway left`, detail, kind: "metric", priority: months < LOW_MONTHS ? "high" : "medium", ref_id: "runway" };
}

function incidentItem(i: Incident): BriefItem {
  const site = i.monitor ?? "A site";
  const minutes = Math.max(1, i.minutes_down);
  const base = { kind: "system" as const, ref_id: String(i.id) };
  if (!i.resolved_at) return { ...base, title: `${site} is down`, detail: `Since ${clock(i.started_at)}.${i.cause ? ` ${i.cause}.` : ""}`, priority: "high" };
  return { ...base, title: `${site} was down for ${i.watched ? "" : "at least "}${minutes} ${minutes === 1 ? "minute" : "minutes"}`, detail: `From ${clock(i.started_at)}. It's back up.`, priority: "medium" };
}

/** The brief is written once a day. What it says about sites and runway is brought up to now, so it never argues with the card beside it. */
function upToNow(items: BriefItem[], { metrics, incidents }: Pick<Known, "metrics" | "incidents">): BriefItem[] {
  const runway = metrics && runwayItem(metrics);
  const out = items.flatMap((item) => {
    if (item.kind === "system" && item.ref_id && incidents) {
      const now = incidents.find((i) => String(i.id) === item.ref_id);
      if (!now) return []; // the site isn't watched any more
      return [Boolean(now.resolved_at) === (item.priority === "high") ? incidentItem(now) : item];
    }
    if (item.ref_id === "runway" && metrics) return runway ? [runway] : [];
    return [item];
  });
  const told = new Set(out.map((i) => i.ref_id));
  const down = (incidents ?? []).filter((i) => !i.resolved_at && !told.has(String(i.id))).map(incidentItem);
  return [...down, ...out, ...(runway && !told.has("runway") ? [runway] : [])];
}

/** The brief's line about everyone waiting, kept to who is waiting now. The brief itself is only written once a day. */
function waitingNow(item: BriefItem, waiting: EmailSummary[]): BriefItem | null {
  if (item.kind !== "email" || !/ waiting on a reply$/.test(item.title)) return item;
  if (waiting.length === 0) return null;
  const names = people(waiting);
  const shown = names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : list(names);
  return { ...item, title: `${names.length} ${names.length === 1 ? "person is" : "people are"} waiting on a reply`, detail: `${shown}.`, ref_id: waiting[0].id, refs: waiting.map((e) => e.id) };
}

export function planDay(
  brief: Brief,
  known: Known & { emails: EmailSummary[] | null; promises?: HomePromise[] | null },
): Day {
  // A customer with a promise has a row of their own, so their emails aren't told again.
  const promised = new Set((known.promises ?? []).flatMap((p) => p.email_ids));
  const decisions: Decision[] = [];
  const rest: BriefItem[] = [];
  let since: BriefItem | null = null;
  const items = upToNow(brief.items, known);
  // Only a few urgent emails get a line of their own in the brief. Here they all do, or the first line would leave some out.
  const told = new Set(items.flatMap((i) => (i.kind === "email" && i.priority === "high" ? [i.ref_id] : [])));
  items.forEach((item, i) => {
    if (item.priority === "high") {
      const email = item.kind === "email" ? (known.emails?.find((e) => e.id === item.ref_id) ?? null) : null;
      // Answered, snoozed or marked done since the brief was written.
      if (item.kind === "email" && item.ref_id && ((known.emails && !email) || promised.has(item.ref_id))) return;
      decisions.push({
        key: `${brief.id}-${i}`,
        title: email?.subject || item.title,
        from: email ? email.from_name || email.from_email || "" : "",
        detail: email ? "" : item.detail,
        facts: email ? factsFor(email, known) : [],
        item,
        email,
      });
    } else if (known.emails && item.kind === "email" && / more urgent emails?$/.test(item.title)) {
      return;
    } else if (known.emails && item.kind === "email") {
      const still = waitingNow(item, known.emails.filter((e) => e.lane === "reply" && !promised.has(e.id)));
      if (still) rest.push(still);
    } else if (!since && item.kind === "metric" && /^since /i.test(item.title)) since = item;
    else rest.push(item);
  });
  // Urgent mail that came in after the brief was written needs the founder just as much.
  for (const email of known.emails ?? []) {
    if (email.lane !== "urgent" || told.has(email.id) || promised.has(email.id)) continue;
    decisions.push({
      key: `${brief.id}-new-${email.id}`,
      title: email.subject || `Reply to ${email.from_name || email.from_email || "someone"}`,
      from: email.from_name || email.from_email || "",
      detail: "",
      facts: factsFor(email, known),
      item: { title: email.subject || "", detail: "", kind: "email", priority: "high", ref_id: email.id },
      email,
    });
  }
  return { decisions, rest, since };
}

const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : (words[0] ?? ""));

/**
 * The first line of the day. It counts what is still open, so it goes down as the founder works.
 * It only calls the day quiet when the mail was read: what wasn't checked is named instead. And it never does while
 * customers wait on a fix. `promised` is the line about them.
 */
export function headline(open: number, written: number, brief: Pick<Brief, "headline" | "checked" | "missing" | "failed">, waiting = 0, promised: string | null = null): string {
  if (open > 0) return `${open} ${open === 1 ? "thing needs" : "things need"} you today`;
  if (promised) return promised;
  if (brief.failed?.length) return `${list(brief.failed)} didn't answer, so this may be incomplete`;
  // An older server or brief doesn't say what it checked. Its own first line does.
  if (!brief.checked) return written > 0 ? "That's everything for today" : brief.headline.replace(/\.$/, "");
  if (brief.checked.length === 0) return "Nothing is linked yet";
  if (brief.missing?.includes("gmail")) {
    // The runway is all that was looked at, and the card beside it shows that.
    const looked = brief.checked.filter((c) => c !== "cash");
    return looked.length ? `Nothing urgent in your ${list(looked)}. Email isn't linked yet` : "Email isn't linked yet";
  }
  if (waiting > 0) return `Nothing urgent. ${waiting} ${waiting === 1 ? "person is" : "people are"} waiting on a reply`;
  return written > 0 ? "That's everything for today" : "Nothing needs you right now";
}

// No lookbehind: Safari 15 can't read one, and a pattern it can't read stops the whole app from starting.
const BUG = /\b(bugs?|errors?|fail(s|ed|ing|ure)?|broken?|crash(es|ed|ing)?|tim(ed|es|ing) ?out|time-?outs?|not working|does(n't| not) (work|load|open)|can(no|')t (log ?in|sign ?in|open|load|export|import|save|access)|(is|are|was|were|went|been|goes) down\b(?! to| for (a|lunch|dinner|coffee))|(is|are|was|gets?|got) stuck|blank (page|screen)|(http|status|code|returns?|gives?|getting)( a| an)? 50[0-4]|50[0-4] (page|response|status)|outage)\b/i;

/** Whether an email reads like something is broken, which is when the fix button leads. */
export const looksLikeBug = (e: Pick<EmailSummary, "subject"> & { body?: string | null; snippet?: string | null }) => BUG.test(`${e.subject ?? ""}\n${(e.body || e.snippet || "").slice(0, 2000)}`.replace(/\btrial and errors?\b/gi, ""));

/** What someone wrote themselves, without the older messages below it. */
const ownWords = (body: string) =>
  body
    .split(/^(?:On .{6,200}(?:\n.{1,200})?wrote:\s*|-{2,}\s*Original Message.*)$/im)[0]
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join("\n");

/** Whether answering an email promises a fix. "Re: Export is broken" with "Thanks, all good" under it doesn't. */
export const reportsBug = (e: Parameters<typeof looksLikeBug>[0]) =>
  looksLikeBug(e) && (!/^\s*(re|aw|sv|fwd?)\s*:/i.test(e.subject ?? "") || looksLikeBug({ subject: null, body: ownWords(e.body || e.snippet || "") }));
