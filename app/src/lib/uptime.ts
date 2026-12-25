import type { Monitor } from "./api";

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

/** "10:42 AM", with the day in front when that wasn't today. */
function since(iso: string, now: Date): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (at.toDateString() === now.toDateString()) return time;
  return `${at.toLocaleDateString([], now.getTime() - at.getTime() < 6 * 86_400_000 ? { weekday: "short" } : { month: "short", day: "numeric" })} ${time}`;
}

/** Said in place of "Up" and the numbers when nobody has looked for a while. Null when somebody has. */
export const notCheckedSince = (m: Pick<Monitor, "stale" | "last_checked_at">, now = new Date()): string | null =>
  m.stale && m.last_checked_at ? `Not checked since ${since(m.last_checked_at, now)}` : null;
