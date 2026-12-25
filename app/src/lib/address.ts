/* The address of a FundaOS server, as someone types it. Kept free of the app, so tests can run it. */

const EXAMPLE = "https://fundaos.yourcompany.com";
/** This computer and the ones on the same network rarely have a certificate. */
const NEARBY = /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[::1\]|[^.]+\.local\b|[^.:/]+(?=[:/]|$))/i;

/** The address in full: "api.acme.com" is https://api.acme.com. Throws, in words for the founder, when it can't be one. */
export function cleanAddress(typed: string): string {
  const wrong = () => new Error(`That isn't an address. Write it like ${EXAMPLE}.`);
  const text = typed.trim();
  if (!text || /\s/.test(text)) throw wrong();
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `${NEARBY.test(text) ? "http" : "https"}://${text}`;
  let url: URL;
  try {
    url = new URL(full);
  } catch {
    throw wrong();
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password) throw wrong();
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/** The same, for an address that was saved before it was checked. Empty when it can't be one, so nothing wrong is ever used. */
export function savedAddress(saved: string | null): string {
  try {
    return saved ? cleanAddress(saved) : "";
  } catch {
    return "";
  }
}

/** Whether a FundaOS server answers there. Anything else that answers, such as another website, isn't one. */
export async function isServer(url: string, ms: number, get: typeof fetch = fetch): Promise<boolean> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const res = await get(`${url}/health`, { signal: stop.signal, cache: "no-store" });
    return res.ok && ((await res.json()) as { status?: unknown } | null)?.status === "ok";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
