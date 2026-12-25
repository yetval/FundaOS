import type { Investor, InvestorUpdate, Metrics, Stage } from "./api";
import { CAP_MONTHS, EMPTY_PLAN, forecast, monthsText, planText, round1, startingPoint, type Plan } from "./runway.ts";
import { money } from "./utils.ts";
import { count, shortDay } from "./format.ts";

/** The month's numbers as they were when the update was written, and what the server left out of the text. */
export type UpdateFacts = Partial<Metrics> & {
  mrr_before?: { mrr: number; on: string; change_pct: number | null };
  /** Work a customer still reports as broken, so it isn't claimed. */
  held_back?: { title: string; who: string | null; email_id: string }[];
  /** What the founder tracks by hand. */
  own_numbers?: { name: string; value: string }[];
};

/** What only the founder can write in an investor update. The server puts these in, and won't send while one is left (api/app/services/updates.py). */
const PROMPTS = ["[Reword these for investors]", "[Two or three wins]", "[One or two honest lines]", "[One specific ask]"];

export const unfilled = (body: string): string[] => PROMPTS.filter((p) => body.includes(p));

/** What is missing before it can go to anyone, in a few words. Null when nothing is. */
export const blank = (subject: string, body: string): string | null => (!subject.trim() ? "Add a subject." : !body.trim() ? "There's nothing in it yet." : null);

export const partsLeft = (n: number) => `${n} ${n === 1 ? "part" : "parts"} to fill in`;

/** Where the update stands this month: the newest draft, the one that went out this month, or neither. `last` is the last one that went out at all. */
export function standing(updates: InvestorUpdate[], now: Date): { draft: InvestorUpdate | null; sent: InvestorUpdate | null; last: InvestorUpdate | null } {
  const draft = updates[0]?.status === "draft" ? updates[0] : null;
  const last = updates.filter((u) => u.status === "sent" && u.sent_at).sort((a, b) => Date.parse(b.sent_at!) - Date.parse(a.sent_at!))[0] ?? null;
  const at = last && new Date(last.sent_at!);
  const thisMonth = !draft && at && at.getMonth() === now.getMonth() && at.getFullYear() === now.getFullYear();
  return { draft, sent: thisMonth ? last : null, last };
}

interface Span {
  start: number;
  end: number;
}

/** The next part to fill in after what is selected, or the one before it. Null when there is none that way, and then Tab leaves the box. */
export function nextPart(body: string, selected: Span, back = false): Span | null {
  const parts: Span[] = [];
  for (const p of PROMPTS) for (let i = body.indexOf(p); i >= 0; i = body.indexOf(p, i + p.length)) parts.push({ start: i, end: i + p.length });
  parts.sort((a, b) => a.start - b.start);
  return (back ? parts.filter((p) => p.start < selected.start).pop() : parts.find((p) => p.end > selected.end)) ?? null;
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A number on its own, so 17 isn't found in 117, 17.5 or 17,000. No lookbehind: Safari 15 can't read it. */
const says = (line: string, n: string) => new RegExp(`(^|[^\\d.,])${escaped(n)}(?![\\d]|[.,]\\d)`, "i").test(line);

/** The ways a sum is written: 18,420, 18420, 18.4k. */
function waysToWrite(n: number): string[] {
  const whole = Math.round(n);
  const short = (size: number, unit: string) => [0, 1, 2].map((digits) => `${Number((n / size).toFixed(digits))}${unit}`);
  return [count(whole), String(whole), ...(n >= 1e6 ? short(1e6, "M") : n >= 1000 ? short(1000, "k") : [])];
}

/** The server writes five months as 5.0. */
const oneDecimal = (n: number) => [String(n), n.toFixed(1)];

/** What the founder should know about the numbers in a draft before it goes to investors. What the runway leaves out only matters when it's in. */
export function numbersMissing(m: UpdateFacts, cashIn = true): string[] {
  const failed = [m.error && "Stripe", m.bank_error && "Mercury"].filter(Boolean);
  if (failed.length) return [`${failed.join(" and ")} didn't answer when this was written, so its numbers may be missing.`, ...(m.mrr_notes ?? [])];
  return [...(m.mrr_notes ?? []), ...(cashIn ? (m.runway_notes ?? []) : [])];
}

function dayOf(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return shortDay(new Date(year, month - 1, day), new Date(year, 0));
}

const signed = (pct: number) => `${pct > 0 ? "+" : ""}${pct}%`;

/** The month's numbers that the text really has, for checking them against their source. */
export function numbersUsed(body: string, m: UpdateFacts): [string, string][] {
  const lines = body.replace(/([.!?])\s/g, "$1\n").split("\n");
  const used = (near: RegExp | null, ways: string[]) => lines.some((line) => (!near || near.test(line)) && ways.some((w) => says(line, w)));
  const percent = (pct: number) => used(/%|percent/i, oneDecimal(Math.abs(pct)));
  const out: [string, string][] = [];
  if (m.mrr != null && used(/mrr|revenue|recurring|\$/i, waysToWrite(m.mrr))) out.push(["MRR", money(m.mrr, m.currency)]);
  const before = m.mrr_before;
  if (before?.change_pct != null && percent(before.change_pct)) out.push([`Since ${dayOf(before.on)}`, signed(before.change_pct)]);
  else if (m.mrr_change_pct != null && percent(m.mrr_change_pct)) out.push(["This week", signed(m.mrr_change_pct)]);
  if (m.new_customers_30d != null && used(/customer/i, [String(m.new_customers_30d)])) out.push(["New customers, 30 days", String(m.new_customers_30d)]);
  if (m.churned_30d != null && used(/churn|\bleft\b|\blost\b|cancel/i, m.churned_30d ? [String(m.churned_30d)] : ["no", "none", "0"])) out.push(["Churn, 30 days", String(m.churned_30d)]);
  if (m.cash_on_hand != null && used(/cash|bank/i, waysToWrite(m.cash_on_hand))) out.push(["Cash", money(m.cash_on_hand)]);
  if (m.runway_months != null && used(/runway|months?\b/i, m.runway_months > CAP_MONTHS ? ["10+ years"] : oneDecimal(m.runway_months))) out.push(["Runway, today's path", monthsText(m.runway_months)]);
  for (const n of m.own_numbers ?? []) if (body.includes(n.name) && body.includes(n.value)) out.push([n.name, n.value]);
  return out;
}

// ---- Cash and runway, only when the founder wants them in ----

/** The two lines, or null when cash or burn isn't known for sure. A raise in the plan isn't in the bank, so it never counts here. */
export function cashLines(m: UpdateFacts, plan: Plan | null, written: Date): string[] | null {
  const unsure = m.bank_error || (m.cash_source === "manual" && m.error);
  const now = unsure ? null : startingPoint({ mrr: null, cash_on_hand: null, monthly_expenses: null, ...m } as Metrics);
  if (!now || now.cash < 0) return null;
  const lasts = (p: Plan) => {
    const { months, profitableFrom } = forecast(now, p, written);
    if (months !== null) return monthsText(round1(months));
    return profitableFrom === null ? "10+ years" : profitableFrom === 0 ? "not burning cash" : "cash doesn't run out";
  };
  const ours = plan && { ...plan, raise: null };
  const withPlan = ours && planText(ours, now, written) ? `${lasts(ours)} with our plan, ` : "";
  return [`- Cash: ${money(now.cash)}`, `- Runway: ${withPlan}${lasts(EMPTY_PLAN)} at today's spending`];
}

const HEADING = /^metrics:?\s*$/i;
const isCashLine = (line: string) => /^- (Cash|Runway): /.test(line);

export const hasCash = (body: string) => body.split("\n").some(isCashLine);

export function withoutCash(body: string): string {
  const all = body.split("\n");
  const lines = all.filter((line) => !isCashLine(line));
  // The heading was only there for them.
  const heading = lines.findIndex((line) => HEADING.test(line));
  if (lines.length < all.length && heading >= 0 && !lines[heading + 1]?.startsWith("- ")) lines.splice(heading, lines[heading + 1] === "" ? 2 : 1);
  return lines.join("\n");
}

/** The lines go under the other numbers. Without any, they get a heading of their own before the sign-off. */
export function withCash(body: string, add: string[]): string {
  const lines = withoutCash(body).split("\n");
  const heading = lines.findIndex((line) => HEADING.test(line));
  if (heading >= 0) {
    let end = heading + 1;
    while (lines[end]?.startsWith("- ")) end++;
    lines.splice(end, 0, ...add);
    return lines.join("\n");
  }
  const bye = lines.findIndex((line) => /^(thanks|thank you|best|cheers),?\s*$/i.test(line));
  lines.splice(bye < 0 ? lines.length : bye, 0, ...(bye < 0 ? [""] : []), "Metrics", ...add, ...(bye < 0 ? [] : [""]));
  return lines.join("\n");
}

// ---- Who gets it ----

type Person = Pick<Investor, "email" | "name" | "stage" | "amount">;

const STAGE: Record<Stage, string> = { contacted: "in touch", meeting: "in meetings", diligence: "in due diligence", term_sheet: "term sheet", committed: "committed", passed: "passed" };

const why = (i: Person) => (i.stage === "committed" && i.amount ? `committed ${money(i.amount)}` : STAGE[i.stage]);

const among = (to: string[]) => {
  const there = new Set(to.map((address) => address.toLowerCase()));
  return (i: Person) => there.has(i.email.toLowerCase());
};

/** People in the raise who aren't addressed yet, the ones who said yes first. Early talks and people who passed aren't offered. */
export function suggested(investors: Person[], to: string[]): { email: string; name: string; why: string }[] {
  const addressed = among(to);
  return (["committed", "term_sheet", "diligence"] as const).flatMap((stage) =>
    investors.filter((i) => i.stage === stage && !addressed(i)).map((i) => ({ email: i.email, name: i.name || i.email, why: why(i) })),
  );
}

/** Addressed, but still deciding or passed. Worth a look before it goes out. */
export function undecided(investors: Person[], to: string[]): string[] {
  const addressed = among(to);
  return investors.filter((i) => i.stage !== "committed" && addressed(i)).map((i) => `${i.name || i.email}, ${why(i)}`);
}
