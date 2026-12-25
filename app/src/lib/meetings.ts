/** The day's meetings as they stand now: the ones that are over, and the one that is on with those still to come. */
export function aroundNow<T extends { start: string; end?: string | null }>(meetings: T[], now: Date): { earlier: T[]; ahead: T[] } {
  const over = (m: T) => new Date(m.end || m.start) < now;
  return { earlier: meetings.filter(over), ahead: meetings.filter((m) => !over(m)) };
}
