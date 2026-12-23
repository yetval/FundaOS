/* Email bodies are untrusted plain text. These only decide how to show them, and never open anything. */

// Newsletters pad their preview with characters nobody can see.
const INVISIBLE = /[\u00ad\u034f\u200b-\u200d\u2060\ufeff]/g;

const WROTE = /^On .{6,300}wrote:$/;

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
  } else if (lines.slice(at + 1).some((l, i, rest) => /^\s*>/.test(l) && rest.slice(i).some((x) => x.trim() && !/^\s*>/.test(x)))) {
    // An answer typed between or below the quoted lines has to stay in view.
    at = lines.length;
  }
  const text = lines.slice(0, at).join("\n").trim();
  return text ? { text, quoted: lines.slice(at).join("\n").trim() } : { text: lines.join("\n"), quoted: "" };
}

export type Piece = string | { url: string; host: string };

/** Finds web links, so they can be opened by a click. The full address stays on screen. */
export function linkPieces(text: string): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    let url = m[0].replace(/[.,;:!?'\]}*]+$/, "");
    while (url.endsWith(")") && url.split(")").length > url.split("(").length) url = url.slice(0, -1);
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
