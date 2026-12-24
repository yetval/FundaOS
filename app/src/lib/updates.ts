import type { Metrics } from "./api";
import { CAP_MONTHS, monthsText } from "./runway.ts";
import { money } from "./utils.ts";

/** What only the founder can write in an investor update. The server puts these in, and won't send while one is left (api/app/services/updates.py). */
const PROMPTS = ["[Reword these for investors]", "[Two or three wins]", "[One or two honest lines]", "[One specific ask]"];

export const unfilled = (body: string): string[] => PROMPTS.filter((p) => body.includes(p));

export const partsLeft = (n: number) => `${n} ${n === 1 ? "part" : "parts"} to fill in`;

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A number on its own, so 17 isn't found in 117, 17.5 or 17,000. No lookbehind: Safari 15 can't read it. */
const says = (line: string, n: string) => new RegExp(`(^|[^\\d.,])${escaped(n)}(?![\\d]|[.,]\\d)`, "i").test(line);

/** The ways a sum is written: 18,420, 18420, 18.4k. */
function waysToWrite(n: number): string[] {
  const whole = Math.round(n);
  const short = (size: number, unit: string) => [0, 1, 2].map((digits) => `${Number((n / size).toFixed(digits))}${unit}`);
  return [whole.toLocaleString("en-US"), String(whole), ...(n >= 1e6 ? short(1e6, "M") : n >= 1000 ? short(1000, "k") : [])];
}

/** The server writes five months as 5.0. */
const oneDecimal = (n: number) => [String(n), n.toFixed(1)];

/** What the founder should know about the numbers in a draft before it goes to investors. */
export function numbersMissing(m: Partial<Metrics> & { mrr_notes?: string[]; runway_notes?: string[] }): string[] {
  const failed = [m.error && "Stripe", m.bank_error && "Mercury"].filter(Boolean);
  if (failed.length) return [`${failed.join(" and ")} didn't answer when this was written, so its numbers may be missing.`, ...(m.mrr_notes ?? [])];
  return [...(m.mrr_notes ?? []), ...(m.runway_notes ?? [])];
}

/** The month's numbers that the text really has, for checking them against their source. */
export function numbersUsed(body: string, m: Partial<Metrics>): [string, string][] {
  const lines = body.replace(/([.!?])\s/g, "$1\n").split("\n");
  const used = (near: RegExp | null, ways: string[]) => lines.some((line) => (!near || near.test(line)) && ways.some((w) => says(line, w)));
  const out: [string, string][] = [];
  if (m.mrr != null && used(/mrr|revenue|recurring|\$/i, waysToWrite(m.mrr))) out.push(["MRR", money(m.mrr, m.currency)]);
  const change = m.mrr_change_pct;
  if (change != null && used(/%|percent/i, oneDecimal(Math.abs(change)))) out.push(["This week", `${change > 0 ? "+" : ""}${change}%`]);
  if (m.new_customers_30d != null && used(/customer/i, [String(m.new_customers_30d)])) out.push(["New customers, 30 days", String(m.new_customers_30d)]);
  if (m.runway_months != null && used(/runway|months?\b/i, m.runway_months > CAP_MONTHS ? ["10+ years"] : oneDecimal(m.runway_months))) out.push(["Runway", monthsText(m.runway_months)]);
  return out;
}
