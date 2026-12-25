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

const RANK = { down: 0, unknown: 1, up: 2 } as const;
/** The sites with the ones that need a look on top. */
export const downFirst = <T extends Pick<Monitor, "status">>(monitors: T[]): T[] => [...monitors].sort((a, b) => RANK[a.status] - RANK[b.status]);
