import type { Investor, Raise, Round, Stage } from "./api";

/*
 * What the founder corrects on the raise, on its way to the server. It lives outside the page, so a change made while the
 * server is away stays on screen, is tried again, and is saved in the order it was made. Kept free of the app, for tests.
 */

export type RoundEdit = { round?: Round | "none" | null; target?: number | null };
export type InvestorEdit = { email: string; name?: string; firm?: string; stage?: Stage; amount?: number | null; hidden?: boolean };
export type Edit = { raise: RoundEdit } | { investor: InvestorEdit };

export interface EditsState {
  waiting: readonly Edit[];
  /** Why the last one isn't saved: it waits for the server, or the server turned it down and it's gone. */
  problem: { text: string; waits: boolean } | null;
}

interface Deps {
  send: (edit: Edit) => Promise<Raise>;
  /** The raise as the server has it, after each edit. */
  onSaved: (raise: Raise) => void;
  /** Which company this is, so an edit never reaches another one. */
  place: () => string;
}

const EMPTY: EditsState = { waiting: [], problem: null };
const RETRY_MS = 3000;
const LONGEST_MS = 60_000;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The raise with what is on its way already in it. */
export function withEdits(raise: Raise, edits: readonly Edit[]): Raise {
  if (!edits.length) return raise;
  let { round, target, investors } = raise;
  for (const edit of edits) {
    if ("raise" in edit) {
      // Back to what the email says: only the server knows what that is.
      if (edit.raise.round) round = { value: edit.raise.round === "none" ? null : edit.raise.round, from: null, by: "you" };
      if (typeof edit.raise.target === "number") target = { value: edit.raise.target, from: null, by: "you" };
      continue;
    }
    const { email, hidden, ...change } = edit.investor;
    const set = Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined && v !== null)) as Partial<Investor>;
    if (hidden) investors = investors.filter((i) => !same(i.email, email));
    else if (investors.some((i) => same(i.email, email))) investors = investors.map((i) => (same(i.email, email) ? { ...i, ...set } : i));
    else if (change.name !== undefined || change.stage) investors = [...investors, { email: email.toLowerCase(), name: null, firm: "", stage: "contacted", next_step: null, emails: 0, last: null, days_quiet: null, score: 0, likelihood: "Early", ...set }];
  }
  const committed = investors.reduce((sum, i) => sum + (i.stage === "committed" ? (i.amount ?? 0) : 0), 0);
  return { ...raise, round, target, investors, committed };
}

/** Somebody with this address who is on the list already, or null. Adding them again would only rename them. */
export const onList = (raise: Raise, email: string): Investor | null => raise.investors.find((i) => same(i.email, email.trim())) ?? null;

export function createRaiseEdits({ send, onSaved, place }: Deps) {
  const states = new Map<string, EditsState>();
  const running = new Map<string, Promise<boolean>>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  const get = () => states.get(place()) ?? EMPTY;

  function set(at: string, change: Partial<EditsState>) {
    states.set(at, { ...(states.get(at) ?? EMPTY), ...change });
    listeners.forEach((fn) => fn());
  }

  /** Saves what is waiting, oldest first, one at a time. True when nothing is left and nothing was turned down. */
  function flush(): Promise<boolean> {
    const at = place();
    const now = running.get(at);
    if (now) return now;
    const run = (async () => {
      let fine = true;
      for (let edit = states.get(at)?.waiting[0]; edit; edit = states.get(at)?.waiting[0]) {
        if (place() !== at) return false; // another company is open. The rest waits until this one is back
        clearTimeout(timer);
        const done = edit;
        const rest = () => (states.get(at)?.waiting ?? []).filter((e) => e !== done);
        try {
          const raise = await send(edit);
          tries = 0;
          set(at, { waiting: rest(), ...(fine && { problem: null }) });
          if (place() === at) onSaved(raise);
        } catch (e) {
          const { status = 0, message } = e as Error & { status?: number };
          if (!status || status >= 500 || status === 429) {
            // Every edit says how it should be, so sending one twice does no harm.
            set(at, { problem: { text: "Not saved yet. It saves when the server is back.", waits: true } });
            timer = setTimeout(() => void flush(), Math.min(LONGEST_MS, RETRY_MS * 2 ** tries++));
            return false;
          }
          fine = false;
          set(at, { waiting: rest(), problem: { text: message, waits: false } });
        }
      }
      return fine;
    })().finally(() => running.delete(at));
    running.set(at, run);
    return run;
  }

  return {
    get,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    flush,
    /** Shows it at once and saves it. False when the server turned it down, and true also while it waits. */
    async edit(edit: Edit): Promise<boolean> {
      set(place(), { waiting: [...get().waiting, edit], problem: null });
      await flush();
      const { waiting, problem } = get();
      return waiting.includes(edit) || problem === null || problem.waits;
    },
  };
}
