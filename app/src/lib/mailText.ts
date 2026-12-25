/* Email bodies are untrusted plain text. These only decide how to show them, and never open anything. */

// Newsletters pad their preview with characters nobody can see.
const INVISIBLE = /[\u00ad\u034f\u200b-\u200d\u2060\ufeff]/g;

const WROTE = /^On .{6,300}wrote:$/;

const isQuoted = (line: string) => /^\s*>/.test(line);

/** Whether something else follows a quoted line. */
function answeredBelow(lines: string[]): boolean {
  const first = lines.findIndex(isQuoted);
  return first >= 0 && lines.slice(first).some((l) => l.trim() && !isQuoted(l));
}

/** Splits off the earlier messages a reply carries below it. Everything is kept, so nothing is ever lost. */
export function splitQuoted(body: string): { text: string; quoted: string } {
  const lines = body
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, (c) => (c === "\u200d" ? c : "")) // joins emoji such as family or flags
    .replace(/\n([ \t\u00a0]*\n){2,}/g, "\n\n")
    .trim()
    .split("\n");
  let at = lines.findIndex((line, i) => {
    const text = line.trim();
    const next = lines[i + 1]?.trim() ?? "";
    if (WROTE.test(text) || /^-{2,}\s*Original Message\s*-{2,}$/i.test(text)) return true;
    if (/^_{20,}$/.test(text)) return next.startsWith("From:"); // Outlook. On its own it is just a divider.
    return WROTE.test(`${text} ${next}`); // mail apps wrap that line when it is long
  });
  if (at < 0) {
    at = lines.length;
    while (at > 0 && /^\s*(>|$)/.test(lines[at - 1])) at--;
  } else if (answeredBelow(lines.slice(at + 1))) {
    // An answer typed between or below the quoted lines has to stay in view.
    at = lines.length;
  }
  const text = lines.slice(0, at).join("\n").trim();
  return text ? { text, quoted: lines.slice(at).join("\n").trim() } : { text: lines.join("\n"), quoted: "" };
}

export type Piece = string | { url: string; host: string };

const END = ".,;:!?']}*";

/** Finds web links, so they can be opened by a click. The full address stays on screen. */
export function linkPieces(text: string): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    let end = m[0].length;
    while (END.includes(m[0][end - 1])) end--;
    let extra = 0; // closing brackets without an opening one belong to the sentence around the link
    for (let i = 0; i < end; i++) extra += m[0][i] === ")" ? 1 : m[0][i] === "(" ? -1 : 0;
    for (; extra > 0 && m[0][end - 1] === ")"; extra--) end--;
    const url = m[0].slice(0, end);
    let host: string;
    try {
      const u = new URL(url);
      if (u.username || u.password) continue; // https://bank.com@elsewhere.com reads as the wrong site
      host = u.host;
    } catch {
      continue;
    }
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push({ url, host });
    last = m.index + url.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Said when some mail was left out after a long break. */
export function gapText(gap: { from: string; to: string }): string {
  const day = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
  const [from, to] = [day(gap.from), day(gap.to)];
  return `Mail from ${from === to ? from : `${from} to ${to}`} isn't here. Find it in Gmail.`;
}
