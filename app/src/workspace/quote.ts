/*
 * Text a customer wrote ends up in a command typed into a terminal, so it must stay one argument whatever is in it.
 *
 * On a Mac or Linux, single quotes do that: only a straight ' ends them. In fish, a \ before it takes that away again,
 * so both stand outside the quotes, where every shell reads them the same. Windows has three places where it can go wrong:
 *
 * - PowerShell ends a '...' at a curly ’ too, which is in most emails.
 * - Windows PowerShell hands a " on to programs without escaping it, so the text could add options of its own.
 * - Agents installed with npm start through cmd, which fills in %NAME% even between quotes. One of those holds a ".
 *
 * So on Windows none of these characters get through at all. It's a bug report for an agent to read, and it stays readable.
 */

// Everything PowerShell takes for a quote, and what older Windows programs turn into one when they convert text.
const QUOTES = /["'`\u00b4\u02b9-\u02bd\u02c8\u02dd\u02ee\u0300\u0301\u030b\u030e\u0312-\u0315\u2018-\u201f\u2032-\u2037\u2039\u203a\u275b-\u275e\u301d-\u301f]/g;
const PERCENT = /\s*[%\u066a\u2030\u2031]/g;
// Letters, digits, plain ASCII and a few signs. No control characters, invisible marks or line separators.
const REST = /[^\p{L}\p{M}\p{N}\x20-\x7e\u20ac\u00a3\u00a5\u00a7\u00a9\u00ae\u00b0\u00b1\u00b7\u00d7\u2013\u2014\u2022\u2026\u2190-\u2193]+/gu;

/** One line, no control characters, so it can be typed into a shell as a single argument. */
function flatten(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
}

/** What a customer's text becomes before it goes into a command on Windows. */
export function plainForWindows(text: string): string {
  // Full-width signs such as ＂ and ％ first, because Windows can turn those into the plain ones later.
  const plain = flatten(text).normalize("NFKC").replace(PERCENT, " percent").replace(QUOTES, "'").replace(REST, " ");
  // Ends in a space: PowerShell then always puts quotes around it for cmd, and a last \ can't undo the closing one.
  return `${flatten(plain)} `;
}

/** The text as one argument, for the shell FundaOS's terminal starts: PowerShell on Windows, the founder's own elsewhere. */
export function shellQuote(text: string, windows: boolean): string {
  return windows ? `'${plainForWindows(text).replace(/'/g, "''")}'` : `'${flatten(text).replace(/['\\]/g, (c) => `'\\${c}'`)}'`;
}
