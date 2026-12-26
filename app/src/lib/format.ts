/*
 * How the app writes numbers, money, times and dates. All of it is here, so a thing looks the same wherever it shows.
 *
 * The app is in English, so these are too, whatever language the computer is set to: "50.000 $" in an English sentence
 * reads as fifty to half its readers. The one thing taken from the computer is whether its clock counts to 12 or to 24.
 */

const LOCALE = "en-US";
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === false ? ({ hourCycle: "h23" } as const) : ({ hour12: true } as const);

type When = Date | string;
const written = (d: When, options: Intl.DateTimeFormatOptions) => new Date(d).toLocaleString(LOCALE, options);

// ---- Numbers ----

/** 12,045 */
export const count = (n: number) => n.toLocaleString(LOCALE);

const few = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 1 });
/** 7.7M */
export const compact = (n: number) => few.format(n);

/** 1,204.5, with at most this many decimals, and at least so many. */
export const decimals = (n: number, most: number, least = 0) => n.toLocaleString(LOCALE, { maximumFractionDigits: most, minimumFractionDigits: least });

/** 182 ms, and 12 s once the thousands say nothing more. */
export const latency = (ms: number) => (ms < 10_000 ? `${count(Math.round(ms))} ms` : `${decimals(ms / 1000, 1)} s`);

// ---- Money ----

export function money(value: number | null | undefined, currency = "usd"): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat(LOCALE, { style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: 0 }).format(value);
}

/** $1.5M, for the side of a chart. */
export const shortMoney = (n: number) => new Intl.NumberFormat(LOCALE, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(n);

// ---- Lengths of time ----

/** 15.5, and 3 rather than 3.0. */
export const tenths = (n: number) => String(Math.round(n * 10) / 10);

/** "15.5 months" and "1 month". */
export const months = (n: number) => `${tenths(n)} ${tenths(n) === "1" ? "month" : "months"}`;

// ---- Dates ----

/** 10:02 PM, or 22:02 on a computer that writes it so. */
export const clock = (d: When | null | undefined) => (d ? written(d, { hour: "numeric", minute: "2-digit", ...CLOCK }) : "");

/** Friday, December 25 */
export const longDay = (d: When) => written(d, { weekday: "long", month: "long", day: "numeric" });

const thisYear = (d: When, now: Date) => new Date(d).getFullYear() === now.getFullYear();
const year = (d: When, now: Date) => (thisYear(d, now) ? undefined : ("numeric" as const));

/** Dec 25, with the year when it's another one. */
export const shortDay = (d: When, now = new Date()) => written(d, { month: "short", day: "numeric", year: year(d, now) });

/** Fri, Dec 25 */
export const weekday = (d: When, now = new Date()) => written(d, { weekday: "short", month: "short", day: "numeric", year: year(d, now) });

/** Fri, Dec 25, 10:02 PM */
export const moment = (d: When, now = new Date()) => `${weekday(d, now)}, ${clock(d)}`;

const dayOf = (d: Date, ahead: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + ahead).toDateString();

/** "today 4:30 PM", "tomorrow 8:00 AM", "yesterday 10:02 PM" or "Mon, Jan 4, 8:00 AM". */
export function when(d: When, now = new Date()): string {
  const day = new Date(d).toDateString();
  const near = ([["today", 0], ["tomorrow", 1], ["yesterday", -1]] as const).find(([, ahead]) => day === dayOf(now, ahead));
  return near ? `${near[0]} ${clock(d)}` : moment(d, now);
}

/** Dec 1, 2026 */
export const fullDay = (d: When) => written(d, { month: "short", day: "numeric", year: "numeric" });

/** December 2026 */
export const longMonth = (d: When) => written(d, { month: "long", year: "numeric" });

/** Dec 2026 */
export const shortMonth = (d: When) => written(d, { month: "short", year: "numeric" });

/** December, or Dec */
export const monthName = (d: When, length: "long" | "short" = "long") => written(d, { month: length });

/** The 1st of a month written as "2027-02". */
export function monthOf(key: string): Date {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1);
}
