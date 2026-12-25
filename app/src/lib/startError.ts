/* Why the server on this computer didn't start, and what the founder can do about it. The reasons come from src-tauri/src/server.rs. */

export class StartError extends Error {
  kind: "damaged" | "crashing" | "";
  /** When the newest copy of the company's data was made. Null when there is none. */
  copy: Date | null;
  constructor(message: string, kind: StartError["kind"] = "", copy: number | null = null) {
    super(message);
    this.kind = kind;
    this.copy = copy === null ? null : new Date(copy);
  }
}

/** What the desktop part answered with: an object with the reason, or only words. */
export function startError(e: unknown): StartError {
  if (e instanceof StartError) return e;
  if (e instanceof Error) return new StartError(e.message);
  if (typeof e !== "object" || e === null || !("message" in e)) return new StartError(String(e));
  const { message, kind, copy } = e as { message: unknown; kind?: unknown; copy?: unknown };
  return new StartError(String(message), kind === "damaged" || kind === "crashing" ? kind : "", typeof copy === "number" ? copy : null);
}

const TITLES = { damaged: "FundaOS can't open your data", crashing: "FundaOS keeps stopping", "": "FundaOS couldn't start" };

export interface StartHelp {
  title: string;
  description: string;
  /** Set when an earlier copy can be opened: what the button says. */
  openCopy: string | null;
}

/** The words on the screen that takes the app's place. */
export function startHelp(e: StartError, now = new Date()): StartHelp {
  const title = TITLES[e.kind];
  if (e.kind !== "damaged") return { title, description: "Your data is still on this computer.", openCopy: null };
  if (!e.copy) return { title, description: "There is no earlier copy on this computer yet. The damaged file is still there.", openCopy: null };
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(e.copy).setHours(0, 0, 0, 0)) / 86_400_000);
  const day = e.copy.toLocaleDateString([], { month: "short", day: "numeric" });
  const time = e.copy.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const when = days <= 0 ? `${time} today` : days === 1 ? `${time} yesterday` : `${day}, ${time}`;
  return {
    title,
    description: `There is a copy from ${when}. What you did after that isn't in it, but new mail comes back by itself. The damaged file is kept.`,
    openCopy: days <= 0 ? "Open today's copy" : days === 1 ? "Open yesterday's copy" : `Open the copy from ${day}`,
  };
}
