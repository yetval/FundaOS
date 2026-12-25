import type { Metrics, Raise } from "./api";
import { relinkPart } from "./relink.ts";
import { money } from "./utils.ts";

/*
 * How long the cash lasts. The Home panel and the runway page both use this, so they always agree.
 *
 * Time is counted in months from today: first what is left of this month, then whole calendar months.
 * Costs, revenue growth and one-time amounts change on the 1st. "This month" means from today.
 */

export interface Hire {
  id: string;
  name: string;
  start: string; // "2027-02"
  monthly: number;
}

export interface OneTime {
  amount: number;
  month: string;
}

export interface Plan {
  hires: Hire[];
  growth_pct: number | null;
  one_off: OneTime | null;
  raise: OneTime | null;
}

export const EMPTY_PLAN: Plan = { hires: [], growth_pct: null, one_off: null, raise: null };

/** What a saved plan can hold. The server has the same limits (api/app/routes/runway.py). */
export const MAX_HIRES = 50;
export const MAX_MONTHLY = 1e9;
export const MAX_ONCE = 1e12;

/** A hire's monthly cost until the founder says another. Home, Runway and ⌘K start from the same one. */
export const HIRE_COST = 12_000;

/** Past ten years a forecast says nothing, so everything stops there and says so. */
export const CAP_MONTHS = 120;

export interface Now {
  cash: number;
  burn: number; // net, per month. Zero or less means money in covers money out
  mrr: number | null;
  /** What each coming calendar month is expected to add to today's burn, from the bank's spending. The last one stays. */
  extra?: number[];
}

const extraIn = (now: Now, month: number) => (month > 0 && now.extra?.length ? now.extra[Math.min(month, now.extra.length) - 1] : 0);

/** Today's numbers, or null when cash or expenses are missing. */
export function startingPoint(m: Metrics): Now | null {
  if (m.cash_on_hand === null || m.monthly_expenses === null) return null;
  // Cash and costs are in dollars. Revenue in another currency can't be set against them without a rate nobody gave.
  const mrr = (m.currency ?? "usd") === "usd" ? m.mrr : null;
  const start = { cash: m.cash_on_hand, burn: m.net_burn ?? m.monthly_expenses - (mrr ?? 0), mrr };
  const coming = m.spending?.projection;
  if (!coming?.trend_pct) return start;
  return { ...start, extra: coming.months.map((x) => x.out - m.monthly_expenses!) };
}

export const round1 = (n: number) => Math.round(Number((n * 10).toFixed(6))) / 10;

// ---- Months ----

export function monthKey(today: Date, ahead = 0): string {
  const d = new Date(today.getFullYear(), today.getMonth() + ahead, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Whole calendar months from today's month to this one. Negative is in the past. */
export function monthsAhead(key: string, today: Date): number {
  const [year, month] = key.split("-").map(Number);
  return (year - today.getFullYear()) * 12 + (month - 1 - today.getMonth());
}

const daysIn = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

/** The part of this month that is left, counting today. */
function restOfMonth(today: Date): number {
  const days = daysIn(today.getFullYear(), today.getMonth());
  return (days - today.getDate() + 1) / days;
}

/** How far away the 1st of a month is. This month has already started, so it's 0. */
const startsAt = (ahead: number, today: Date) => (ahead <= 0 ? 0 : restOfMonth(today) + ahead - 1);

export function dateAfter(months: number, today: Date): Date {
  const y = today.getFullYear();
  const m = today.getMonth();
  const rest = restOfMonth(today);
  if (months < rest) return new Date(y, m, today.getDate() + Math.floor(months * daysIn(y, m)));
  const whole = Math.floor(months - rest);
  const first = new Date(y, m + 1 + whole, 1);
  return new Date(first.getFullYear(), first.getMonth(), 1 + Math.floor((months - rest - whole) * daysIn(first.getFullYear(), first.getMonth())));
}

/** How many of the hires tried on Home the plan doesn't have yet. Trying the same one twice doesn't make it two. */
export function hiresToAdd(plan: Plan, tried: { hires?: number; cost?: number }, today: Date): number {
  if (!tried.hires || !tried.cost) return 0;
  const start = monthKey(today);
  const there = plan.hires.filter((h) => h.start === start && h.monthly === tried.cost).length;
  return Math.max(0, Math.min(tried.hires - there, MAX_HIRES - plan.hires.length));
}

const join = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? ""));

/** What in a plan changes the forecast, in words: "2 hires and a $4,000,000 raise". Empty when nothing does, so there is no second number to show. */
export function planText(plan: Plan, now: Now, today: Date): string {
  const ahead = (month: string) => monthsAhead(month, today) >= 0;
  const hires = plan.hires.filter((h) => h.monthly && ahead(h.start)).length;
  return join([
    ...(hires ? [`${hires} ${hires === 1 ? "hire" : "hires"}`] : []),
    ...(plan.growth_pct && now.mrr ? [`${plan.growth_pct}% growth a month`] : []),
    ...(plan.one_off?.amount && ahead(plan.one_off.month) ? [`a ${money(plan.one_off.amount)} one-off cost`] : []),
    ...(plan.raise?.amount && ahead(plan.raise.month) ? [`a ${money(plan.raise.amount)} raise`] : []),
  ]);
}

export const raiseAhead = (plan: Plan, today: Date) => (plan.raise?.amount && monthsAhead(plan.raise.month, today) >= 0 ? plan.raise : null);

/** Whether the cash is gone before the plan's raise comes in, so the raise changes nothing. */
export function raiseTooLate(now: Now, plan: Plan, today: Date): boolean {
  const raise = raiseAhead(plan, today);
  const ahead = raise ? monthsAhead(raise.month, today) : 0;
  const { months } = forecast(now, { ...plan, raise: null }, today);
  return ahead > 0 && months !== null && startsAt(ahead, today) >= months;
}

/** What a number with the plan is called. A raise in it isn't in the bank, so the name says so. */
export const planLabel = (plan: Plan, today: Date, now?: Now): string => {
  const raise = raiseAhead(plan, today);
  if (raise && now && raiseTooLate(now, plan, today)) return `With your plan, before the ${money(raise.amount)} arrives`;
  return raise ? `With your plan, once ${money(raise.amount)} arrives` : "With your plan";
};

// ---- The round ----

const said = (r: Pick<Raise, "round">) => r.round.by === "you";

/** Whether a round is going on. What the founder said wins over what the mail looks like. */
export const underway = (r: Pick<Raise, "round" | "committed" | "investors">): boolean =>
  r.round.value !== null || (!said(r) && (r.committed > 0 || r.investors.some((i) => ["diligence", "term_sheet", "committed"].includes(i.stage))));

/** The amount a round is for, or null when there is none to plan with. It isn't in the bank, so nothing counts it by itself. */
export const roundTarget = (r: Pick<Raise, "round" | "target">): number | null => (said(r) && r.round.value === null ? null : r.target.value || null);

// ---- The forecast ----

export interface Forecast {
  /** Months until cash runs out, or null when it doesn't within the cap. */
  months: number | null;
  /** The month, counted from this one, from which money in covers money out for good. Null when it never does. */
  profitableFrom: number | null;
  /** Cash today, then on the 1st of each month, for as long as there is any. */
  starts: { at: number; cash: number }[];
  /** The line to draw. A raise or a one-off cost is a step, so a month can have two points. */
  line: { at: number; cash: number }[];
}

export function forecast(now: Now, plan: Plan, today: Date): Forecast {
  const hires = plan.hires.map((h) => ({ from: monthsAhead(h.start, today), monthly: h.monthly })).filter((h) => h.from >= 0);
  const once = [
    plan.raise && { month: monthsAhead(plan.raise.month, today), amount: plan.raise.amount },
    plan.one_off && { month: monthsAhead(plan.one_off.month, today), amount: -plan.one_off.amount },
  ].filter((o) => o !== null);
  const growth = (plan.growth_pct ?? 0) / 100;

  const starts: Forecast["starts"] = [];
  const line: Forecast["line"] = [];
  let cash = now.cash;
  let burn = now.burn;
  let at = 0;
  let profitableFrom: number | null = null;
  const outAt = (months: number): Forecast => {
    if (months > CAP_MONTHS) return { months: null, profitableFrom: null, starts, line };
    line.push({ at: months, cash: 0 });
    return { months, profitableFrom: null, starts, line };
  };

  for (let i = 0; at < CAP_MONTHS; i++) {
    const step = once.reduce((sum, o) => (o.month === i ? sum + o.amount : sum), 0);
    if (step) line.push({ at, cash });
    cash += step;
    burn = now.burn + extraIn(now, i) + hires.reduce((sum, h) => (h.from <= i ? sum + h.monthly : sum), 0) - (now.mrr ?? 0) * ((1 + growth) ** i - 1);
    if (cash < 0 || (cash === 0 && burn > 0)) return outAt(at);
    profitableFrom = burn > 0 ? null : (profitableFrom ?? i);
    starts.push({ at, cash });
    line.push({ at, cash });
    const length = i === 0 ? restOfMonth(today) : 1;
    if (burn > 0 && cash - burn * length <= 0) return outAt(at + cash / burn);
    cash -= burn * length;
    at += length;
  }
  return { months: null, profitableFrom, starts, line };
}

// ---- In words ----

/** Where today's numbers come from, and what is missing from them. */
export function runwaySource(m: Metrics, sample = false): string {
  if (m.cash_source === "mercury") return sample ? "Sample bank data" : "Live from Mercury";
  if (relinkPart(m.bank_error)) return "The numbers you entered, until Mercury is linked again";
  if (m.bank_error) return "Mercury didn't answer. These are the numbers you entered";
  if (m.error) return "Stripe didn't answer, so revenue counts as zero";
  if (!m.cash_as_of) return "From the numbers you entered";
  const at = new Date(m.cash_as_of);
  const thisYear = at.getFullYear() === new Date().getFullYear();
  return `From the numbers you entered on ${at.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }) })}`;
}

export function monthsText(months: number): string {
  return months > CAP_MONTHS ? "10+ years" : `${Math.max(0, months).toFixed(1)} mo`;
}

/** "1 month", "15.5 months", or "10+ years". */
export function monthsInWords(months: number): string {
  return months > CAP_MONTHS ? "10+ years" : `${Math.max(0, months)} ${months === 1 ? "month" : "months"}`;
}

export function forecastText(f: Forecast): string {
  if (f.months !== null) return monthsText(round1(f.months));
  if (f.profitableFrom === null) return "10+ years";
  return f.profitableFrom === 0 ? "Profitable" : "Doesn't run out";
}

const monthYear = (d: Date) => d.toLocaleDateString(undefined, { month: "long", year: "numeric" });

export function untilText(f: Forecast, today: Date): string {
  if (f.months === 0) return "No cash left";
  if (f.months !== null) return `Cash lasts until ${monthYear(dateAfter(f.months, today))}`;
  if (f.profitableFrom === null) return "Cash lasts more than 10 years";
  if (f.profitableFrom === 0) return "Cash isn't running out";
  return `Money in covers costs from ${monthYear(new Date(today.getFullYear(), today.getMonth() + f.profitableFrom, 1))}`;
}

export type PlanItem = { hire: string } | "growth_pct" | "one_off" | "raise";

function without(plan: Plan, item: PlanItem): Plan {
  if (typeof item === "object") return { ...plan, hires: plan.hires.filter((h) => h.id !== item.hire) };
  return { ...plan, [item]: null };
}

/** What one item does: the plan as it is, against the same plan without that item. Null when there is nothing in it yet. */
export function effectText(now: Now, plan: Plan, item: PlanItem, today: Date): string | null {
  let month: string | null = null;
  if (item === "growth_pct") {
    if (!plan.growth_pct || !now.mrr) return null;
  } else {
    const entry = typeof item === "object" ? plan.hires.find((h) => h.id === item.hire) : plan[item];
    if (!entry || !("monthly" in entry ? entry.monthly : entry.amount)) return null;
    month = "start" in entry ? entry.start : entry.month;
    if (monthsAhead(month, today) < 0) return "In the past, so it's already in today's numbers.";
  }

  const a = forecast(now, plan, today);
  const b = forecast(now, without(plan, item), today);
  if (a.months !== null && b.months !== null) {
    if (a.months === 0 && b.months === 0 && item !== "raise") return "There's no cash left to spend.";
    if (month && startsAt(monthsAhead(month, today), today) >= a.months && a.months === b.months) {
      return item === "raise" ? "Cash runs out before it arrives." : "Cash runs out before it starts.";
    }
    const change = round1(round1(a.months) - round1(b.months));
    if (change === 0) return "Changes runway by less than a tenth of a month.";
    const size = `${Math.abs(change)} ${Math.abs(change) === 1 ? "month" : "months"}`;
    if (change > 0) return `Adds ${size}.`;
    const raiseAt = plan.raise?.amount && item !== "raise" ? startsAt(monthsAhead(plan.raise.month, today), today) : null;
    const missed = raiseAt !== null && raiseAt >= a.months && raiseAt < b.months;
    return `Takes ${size} off${missed ? ", because cash runs out before the raise" : ""}.`;
  }
  if (a.months !== null) return b.profitableFrom !== null ? "Without it, cash wouldn't run out." : "Without it, cash lasts more than 10 years.";
  if (b.months !== null) return a.profitableFrom !== null ? "With it, cash doesn't run out." : "With it, cash lasts more than 10 years.";
  return a.profitableFrom !== null && b.profitableFrom !== null ? "Cash doesn't run out either way." : "Cash lasts more than 10 years either way.";
}
