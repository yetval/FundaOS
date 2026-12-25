/*
 * How old what is on screen may get while the app stays open, in minutes. Only what is listed here is asked for again.
 * The ones that make the server ask Stripe, a bank or GitHub wait longer. Sites and mail are looked at every minute
 * already (Shell.tsx), and the brief looks after itself.
 */
export const MINUTES: Record<string, number> = { meetings: 5, leads: 10, updates: 30, raise: 30, issues: 15, metrics: 15, customers: 15, github: 30 };

const MINUTE = 60_000;
const day = (t: number) => new Date(t).toDateString();

/**
 * What to ask for again: whatever is from another day first, then the oldest. When the founder comes `back` to the
 * window, half the time is enough, and never less than five minutes.
 */
export function due(keys: readonly string[], arrived: (key: string) => number | null, now: number, back: boolean): { key: string; otherDay: boolean }[] {
  return keys
    .flatMap((key) => {
      const at = arrived(key);
      if (at === null || !MINUTES[key]) return [];
      const otherDay = day(at) !== day(now);
      const most = (back ? Math.max(5, MINUTES[key] / 2) : MINUTES[key]) * MINUTE;
      // A clock that was set back must not keep something old for hours.
      return otherDay || now - at >= most || at - now > MINUTE ? [{ key, otherDay, at }] : [];
    })
    .sort((a, b) => Number(b.otherDay) - Number(a.otherDay) || a.at - b.at)
    .map(({ key, otherDay }) => ({ key, otherDay }));
}
