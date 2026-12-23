/* When snoozed mail comes back. All in the founder's own time zone, so 8:00 stays 8:00 across a clock change. */

const MORNING = 8;
const HOUR = 3_600_000;

const morning = (now: Date, days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, MORNING);

export function snoozeOptions(now = new Date()): { label: string; at: Date }[] {
  // Three hours from now on the next half hour, but not in the middle of the night.
  const soon = new Date(Math.ceil((now.getTime() + 3 * HOUR) / (HOUR / 2)) * (HOUR / 2));
  const today = morning(now, 0);
  const later = soon > today ? soon : today;
  const sameDay = later.toDateString() === now.toDateString() && later.getHours() < 22;
  return [
    ...(sameDay ? [{ label: "Later today", at: later }] : []),
    { label: "Tomorrow morning", at: morning(now, 1) },
    { label: "Next week", at: morning(now, (8 - now.getDay()) % 7 || 7) },
  ];
}

/** "today 4:30 PM", "tomorrow 8:00 AM" or "Mon, Jan 4, 8:00 AM". */
export function whenLabel(at: Date | string, now = new Date()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `today ${time}`;
  if (d.toDateString() === morning(now, 1).toDateString()) return `tomorrow ${time}`;
  const year = d.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year })}, ${time}`;
}

/** The value a date and time field takes, in local time. */
export function fieldValue(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Reads the date and time field. Throws with what to fix. */
export function readField(value: string, now = new Date()): Date {
  const at = new Date(value);
  if (!value || Number.isNaN(at.getTime())) throw new Error("Choose a date and time.");
  if (at <= now) throw new Error("Choose a time that's still ahead.");
  if (at.getFullYear() > now.getFullYear() + 5) throw new Error("Choose a date in the next five years.");
  return at;
}
