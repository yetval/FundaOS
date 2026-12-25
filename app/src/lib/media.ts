import type { SocialPost } from "./api";

const URL = /https?:\/\/\S+/g;
const EMOJI = /\p{Extended_Pictographic}(?:\u200d\p{Extended_Pictographic}|\ufe0f|\p{Emoji_Modifier})*/gu;

/** X counts a letter as one, and everything outside the Latin, Greek, Cyrillic, Hebrew and Arabic ranges as two. */
const onX = (text: string) => [...text].reduce((n, c) => n + (/[\u0000-\u10ff\u2000-\u200d\u2010-\u201f\u2032-\u2037]/.test(c) ? 1 : 2), 0);

/** What a reader sees as one character. A family emoji is one, and not five. */
const graphemes = (text: string) => [...new Intl.Segmenter().segment(text)].length;

/** Whether a file starts the way a JPG, PNG or WebP does. The server looks at the same bytes (api/app/routes/media.py). */
export function isPicture(start: Uint8Array): boolean {
  const is = (at: number, ...bytes: number[]) => bytes.every((b, i) => start[at + i] === b);
  return is(0, 0xff, 0xd8, 0xff) || is(0, 0x89, 0x50, 0x4e, 0x47) || (is(0, 0x52, 0x49, 0x46, 0x46) && is(8, 0x57, 0x45, 0x42, 0x50));
}

/** How long a post is, the way its network counts. X and Mastodon count a link as 23, whatever its length. */
export function postLength(network: string, text: string): number {
  switch (network) {
    case "x":
      return onX(text.replace(URL, "x".repeat(23)).replace(EMOJI, "xx"));
    case "mastodon":
      return text.replace(URL, "x".repeat(23)).length;
    case "linkedin":
      return text.replace(URL, "x".repeat(24)).length;
    case "bluesky":
      return graphemes(text);
    case "threads":
      return [...text].length;
    case "instagram":
      return text.length + (text.match(/\n/g)?.length ?? 0);
    default:
      return text.length;
  }
}

/** The numbers of a post in a few words. Empty when the network gave none. */
export function numbers(post: Pick<SocialPost, "metrics">, most = 3): string {
  return post.metrics
    .slice(0, most)
    .map((m) => (m.unit === "percentage" ? `${m.value.toFixed(1)}% ${m.name.toLowerCase()}` : `${Math.round(m.value).toLocaleString("en-US")} ${m.name.toLowerCase()}`))
    .join(" · ");
}

/** When a planned post goes out, in the founder's own time. */
export function goesOut(iso: string | null, now = new Date()): string {
  if (!iso) return "In the queue";
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Tomorrow, ${time}`;
  return `${at.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}, ${time}`;
}

/** What the box for a date and time takes: local time, without seconds. */
export function forInput(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
