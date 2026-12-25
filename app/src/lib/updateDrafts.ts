import type { InvestorUpdate } from "./api";
import { problemText } from "./mailErrors.ts";
import { parseEmails } from "./utils.ts";

/*
 * What is typed in an investor update, on its way to the server. It lives outside the page, so leaving it loses nothing:
 * a save that failed is tried again, and an older text never lands on top of a newer one.
 */

export interface Typed {
  subject: string;
  body: string;
  /** The addresses as they were typed, the ones that can't be mailed included. */
  to: string;
}

export interface DraftState {
  text: Typed | null;
  /** Something in `text` isn't on the server yet. */
  unsaved: boolean;
  save: "" | "saving" | "saved" | "waiting" | "refused";
  error: Error | null;
  sending: boolean;
  sendError: Error | null;
}

interface Failure extends Error {
  status?: number;
  code?: string;
  provider?: string;
}

interface Deps {
  patch: (id: number, text: Typed) => Promise<InvestorUpdate>;
  send: (id: number) => Promise<InvestorUpdate>;
  /** A row as the server has it now. */
  onRow: (row: InvestorUpdate) => void;
  /** The server knows better than this list. */
  refresh: () => void;
  /** Which company this is, so text never reaches another one's update. */
  place: () => string;
  /** For the founder on another screen. Null takes it back. */
  tell: (key: string, notice: { text: string; tone: "good" | "bad" } | null) => void;
}

const EMPTY: DraftState = { text: null, unsaved: false, save: "", error: null, sending: false, sendError: null };
const RETRY_MS = 3000;
/** How long after the last key what was typed is saved. */
export const IDLE_MS = 1000;
const LONGEST_MS = 60_000;

export const typedFrom = (u: InvestorUpdate): Typed => ({ subject: u.subject, body: u.body, to: u.recipients.join(", ") });

/** What the boxes show: the text typed here while it is newer than the server's, or the same. */
export function textOf(u: InvestorUpdate, state: DraftState): Typed {
  const { text, unsaved } = state;
  if (!text || u.status === "sent") return typedFrom(u);
  const same = text.subject === u.subject && text.body === u.body && parseEmails(text.to).valid.join() === u.recipients.join();
  return unsaved || same ? text : typedFrom(u);
}

export function createDrafts({ patch, send: sendNow, onRow, refresh, place, tell }: Deps) {
  const states = new Map<string, DraftState>();
  const queues = new Map<string, Promise<unknown>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const tries = new Map<string, number>();
  const shown = new Map<string, number>();
  const listeners = new Set<() => void>();
  const keyOf = (id: number) => `${place()}|${id}`;
  const stateOf = (key: string) => states.get(key) ?? EMPTY;

  function set(key: string, change: Partial<DraftState>) {
    states.set(key, { ...stateOf(key), ...change });
    listeners.forEach((fn) => fn());
  }

  function forget(key: string) {
    clearTimeout(timers.get(key));
    states.delete(key);
    tries.delete(key);
    listeners.forEach((fn) => fn());
  }

  /** One at a time for each update, always with the newest text. True when nothing is left to save. */
  function save(id: number): Promise<boolean> {
    const key = keyOf(id);
    const run = (queues.get(key) ?? Promise.resolve()).then(async () => {
      const { text, unsaved } = stateOf(key);
      if (!unsaved || !text) return true;
      if (key !== keyOf(id)) return false; // another company is open. It waits until this one is back
      clearTimeout(timers.get(key));
      set(key, { save: "saving" });
      try {
        onRow(await patch(id, text));
      } catch (e) {
        failed(id, key, e as Failure);
        return false;
      }
      tries.delete(key);
      tell(`update-save-${id}`, null);
      const newer = stateOf(key).text !== text;
      set(key, { unsaved: newer, save: newer ? "" : "saved", error: null });
      return !newer;
    });
    queues.set(key, run);
    return run;
  }

  function failed(id: number, key: string, e: Failure) {
    if (e.status === 409 || e.status === 404) {
      // Sent or removed in the meantime. There is nothing to save it to.
      forget(key);
      refresh();
      return;
    }
    const again = !e.status || e.status >= 500 || e.status === 429;
    set(key, { save: again ? "waiting" : "refused", error: e });
    if (again) {
      const n = tries.get(key) ?? 0;
      tries.set(key, n + 1);
      clearTimeout(timers.get(key));
      timers.set(key, setTimeout(() => key === keyOf(id) && void save(id), Math.min(LONGEST_MS, RETRY_MS * 2 ** n)));
    }
    if (!shown.get(key)) tell(`update-save-${id}`, { tone: "bad", text: again ? "Your investor update isn't saved yet. FundaOS keeps trying while it's open." : `Your investor update isn't saved. ${e.message}` });
  }

  return {
    get: (id: number) => stateOf(keyOf(id)),
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },

    type(u: InvestorUpdate, change: Partial<Typed>) {
      const key = keyOf(u.id);
      set(key, { text: { ...textOf(u, stateOf(key)), ...change }, unsaved: true, save: "", sendError: null });
      clearTimeout(timers.get(key));
      timers.set(key, setTimeout(() => key === keyOf(u.id) && void save(u.id), IDLE_MS));
    },
    save,

    /** Tries everything again that couldn't be saved, for when the server is back. */
    resume() {
      const here = `${place()}|`;
      for (const [key, state] of states) if (state.unsaved && key.startsWith(here)) void save(Number(key.slice(here.length)));
    },

    /** Says that an update is on screen. Taking it off saves it. */
    watch(id: number) {
      const key = keyOf(id);
      shown.set(key, (shown.get(key) ?? 0) + 1);
      // The page says it itself.
      tell(`update-save-${id}`, null);
      tell(`update-send-${id}`, null);
      return () => {
        shown.set(key, (shown.get(key) ?? 1) - 1);
        if (key === keyOf(id)) void save(id);
      };
    },

    /** Sends the newest text, after it was saved. Goes on when the founder leaves the page. */
    async send(id: number) {
      const key = keyOf(id);
      if (stateOf(key).sending) return;
      set(key, { sending: true, sendError: null });
      const elsewhere = () => !shown.get(key);
      const stop = (text: string, because?: Failure) => {
        // What it was about stays with it, so the page can offer the way out.
        set(key, { sending: false, sendError: Object.assign(new Error(text), because && { code: because.code, provider: because.provider }) });
        if (elsewhere()) tell(`update-send-${id}`, { tone: "bad", text });
      };
      if (!(await save(id))) return stop("Your investor update wasn't sent, because the last changes aren't saved yet.");
      try {
        const row = await sendNow(id);
        onRow(row);
        forget(key);
        if (elsewhere()) tell(`update-send-${id}`, { tone: "good", text: `Your investor update went to ${row.recipients.length} ${row.recipients.length === 1 ? "investor" : "investors"}` });
      } catch (e) {
        const failure = e as Failure;
        const { code } = failure;
        // No answer isn't a no. Saying "not sent" here would get it sent twice.
        const unsure = code === "timeout" || code === "offline";
        stop(unsure ? "Your investor update may have been sent: the server didn't answer in time. Look in your sent mail before you send it again." : `Your investor update wasn't sent. ${problemText(failure)}`, failure);
        refresh();
      }
    },
  };
}
