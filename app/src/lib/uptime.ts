import type { Monitor } from "./api";
import { shortDay, when } from "./format.ts";

type Watched = Pick<Monitor, "uptime_24h" | "watched_24h_minutes">;

const MOST_OF_A_DAY = 20 * 60;

/** True when the site was watched for much less than the last 24 hours. */
export const watchedBriefly = (m: Watched) => m.uptime_24h !== null && (m.watched_24h_minutes ?? MOST_OF_A_DAY) < MOST_OF_A_DAY;

/** How long a site was up, and out of how much. Null while there is too little to go by. */
export function uptimeText(m: Watched): string | null {
  if (m.uptime_24h === null) return null;
  if (!watchedBriefly(m)) return `${m.uptime_24h}% in 24 h`;
  const minutes = m.watched_24h_minutes!;
  if (minutes < 10) return null;
  return `${m.uptime_24h}% in the ${minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 60)} h`} watched`;
}

const RANK = { down: 0, unknown: 1, up: 2 } as const;
type Seen = Pick<Monitor, "status" | "stale">;
/** How a site is, as far as anybody knows now. What it was at the last look says nothing once that is a while ago. */
export const statusNow = (m: Seen): Monitor["status"] => (m.stale ? "unknown" : m.status);
/** The sites with the ones that need a look on top. */
export const downFirst = <T extends Seen>(monitors: T[]): T[] => [...monitors].sort((a, b) => RANK[statusNow(a)] - RANK[statusNow(b)]);

/** "10:42 AM", "yesterday 10:05 PM" or "Dec 2". */
function since(iso: string, now: Date): string {
  const at = when(iso, now);
  return at.startsWith("today ") ? at.slice(6) : at.startsWith("yesterday ") ? at : shortDay(iso, now);
}

/** Said in place of "Up" and the numbers when nobody has looked for a while. Null when somebody has. */
export const notCheckedSince = (m: Pick<Monitor, "stale" | "last_checked_at">, now = new Date()): string | null =>
  m.stale && m.last_checked_at ? `Not checked since ${since(m.last_checked_at, now)}` : null;
