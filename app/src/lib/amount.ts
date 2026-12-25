import { count, decimals } from "./format.ts";

/*
 * Reads amounts the way people type them, in any country: "1,200,000", "1.200.000", "1 200 000", "$1.2M", "85k".
 *
 * A point and a comma swap places between countries, so some amounts can be read in two ways. The rule: money has two
 * decimals at most, so a separator with exactly three digits after it is for thousands. "1.500" and "1,500" are both
 * fifteen hundred, "1.5" and "1,5" are both one and a half. Where that rule doesn't settle it, as in "1.250M", nothing
 * is guessed: it is refused, with both readings. And what was read is shown next to the field before it counts (`reading`).
 */

const UNITS: [RegExp, number][] = [
  [/^$/, 1],
  [/^(k|thousand)$/i, 1e3],
  [/^(m|mm|mil|mio\.?|millions?)$/i, 1e6],
  [/^(b|bn|mrd\.?|billions?)$/i, 1e9],
];

/** The most each amount can be. The server has the same limits (api/app/routes), and tests/amount.test.ts holds them together. */
export const LIMITS = { cash: 1e12, expenses: 1e12, raise: 1e11, tokens: 2e9 };

/** Groups of three from the right: 1.200.000. */
const grouped = (sep: string) => new RegExp(`^[1-9]\\d{0,2}(?:\\${sep}\\d{3})+$`);
/** As in India: 12,00,000. Nothing else is written like it. */
const LAKHS = /^\d{1,2}(?:,\d{2})+,\d{3}$/;

/** The number in digits and separators, or null when it isn't one. */
function digits(text: string, scaled: boolean): number | null {
  // Spaces and apostrophes only ever stand between thousands.
  const [whole, ...rest] = text.split(/(?=[.,]\d*$)/);
  for (const sep of [" ", "'"])
    if (whole.includes(sep)) return grouped(sep).test(whole) && !/[.,]\d{3}$/.test(rest.join("")) ? digits(whole.split(sep).join("") + rest.join(""), scaled) : null;

  if (/^\d+$/.test(text)) return Number(text);
  if (LAKHS.test(text)) return Number(text.replaceAll(",", ""));
  const last = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
  const [sep, other] = text[last] === "." ? [".", ","] : [",", "."];
  const [before, after] = [text.slice(0, last), text.slice(last + 1)];
  if (!/^\d*$/.test(after)) return null;

  // Both kinds: the last one is the decimal point, and the others have to be in the right places.
  if (before.includes(other)) return !before.includes(sep) && grouped(other).test(before) && after.length && after.length < 3 ? Number(`${before.split(other).join("")}.${after}`) : null;
  // The same one more than once can only be thousands.
  if (before.includes(sep)) return grouped(sep).test(text) ? Number(text.split(sep).join("")) : null;
  if (!/^\d*$/.test(before) || (!before && !after)) return null;

  if (after.length === 3 && grouped(sep).test(text)) {
    if (!scaled) return Number(before + after);
    return NaN; // 1.250M: a decimal here, and thousands there
  }
  // "1,2345" is a slip. With a unit after it, more decimals make sense: "1.2345M".
  if (after.length > 2 && !scaled && !/^0?$/.test(before)) return null;
  return Number(`${before || "0"}.${after || "0"}`);
}

/**
 * The amount typed in a field. Empty is null. Throws, in one sentence for the founder, on anything that isn't one amount
 * and on more than the field can hold. Every amount in the app is read here, so they all follow the same rule.
 */
export function parseAmount(text: string, label: string, max = Infinity): number | null {
  const plain = text.normalize("NFKC").replace(/[’‘ʼ´`]/g, "'").replace(/\s+/g, " ").trim();
  const bare = plain.replace(/^(?:\$|usd\b) ?|(?: ?\$| ?\busd)$/gi, "").trim();
  if (!bare) return null;
  if (/^[-−–] ?\$?[\d.,]*\d/.test(bare)) throw new Error(`${label} can't be less than zero.`);
  const match = /^([\d., ']*\d[.,]?) ?([a-z]*\.?)$/i.exec(bare);
  const scale = match && UNITS.find(([unit]) => unit.test(match[2]))?.[1];
  const n = match && scale ? digits(match[1], scale > 1) : null;
  if (n === null || !scale) throw new Error(`${label} should be a number, like 1,200,000 or 1.2M.`);
  if (Number.isNaN(n)) {
    const [a, b] = match![1].split(/[.,]/);
    throw new Error(`${label} could be ${count(Number(`${a}.${b}`) * scale)} or ${count(Number(a + b) * scale)}. Write it in full.`);
  }
  const amount = Math.round(n * scale * 100) / 100;
  if (amount > max) throw new Error(`${label} can be ${count(max)} at most.`);
  return amount;
}

/** The same for a field where empty means 0. */
export const readAmount = (text: string, label: string, max: number): number => parseAmount(text, label, max) ?? 0;

/** An amount as it stands in a field: always "1,450,000", with cents only when there are some. */
export const editable = (n: number | null | undefined) => (n ? decimals(n, 2, n % 1 ? 2 : 0) : "");

/** The same with its dollar sign, for the fields that have no "USD" beside them. */
export const editableMoney = (n: number | null | undefined) => (n ? `$${editable(n)}` : "");

/** What was typed, in the one way amounts are shown. Left alone when it can't be read, for the founder to correct. */
export function tidied(text: string): string {
  try {
    const n = parseAmount(text, "");
    return n === null ? "" : n === 0 ? "0" : editable(n);
  } catch {
    return text;
  }
}

/**
 * What a typed amount is read as, to show while it is typed. Null when it says so itself ("85000", "$1,450,000"),
 * when the field is empty, and when it can't be read, which is for the error to say.
 */
export function reading(text: string, sign = "$"): string | null {
  const typed = text.trim().replace(/^\$ ?/, "");
  if (!typed || /^\d+$/.test(typed)) return null;
  try {
    parseAmount(text, "");
  } catch {
    return null;
  }
  const shown = tidied(text);
  return !shown || shown === typed ? null : `${sign}${shown}`;
}
