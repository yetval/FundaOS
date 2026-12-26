import type { InvestorUpdate } from "./api";
import { NOT_SAVED } from "./drafts.ts";
import { problemText } from "./mailErrors.ts";
import { parseEmails } from "./utils.ts";
import { doubtOf, stateOf, type Doubt } from "./whatWent.ts";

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
  /** Something in `text` isn't on the server yet: these fields. Only they are saved, so another window's work on the rest stays. */
  unsaved: boolean;
  changed: readonly (keyof Typed)[];
  /** The body on the server that the typed one started from. */
  base: string | null;
  /** Another window changed the body too. Nothing is saved until the founder says whose stays. */
  conflict: boolean;
  save: "" | "saving" | "saved" | "waiting" | "refused";
  error: Error | null;
  sending: boolean;
  /** The founder said that it went out, and the server writes that down. */
  writing: boolean;
  sendError: Error | null;
}

interface Failure extends Error {
  status?: number;
  code?: string;
  provider?: string;
}

interface Deps {
  /** `was` is the body this one replaces. With another on the server, it says so instead of saving. Null replaces any. */
  patch: (id: number, change: Partial<Typed>, was: string | null) => Promise<InvestorUpdate>;
  /** `again`: the founder knows that an earlier try may have gone out. */
  send: (id: number, again: boolean) => Promise<InvestorUpdate>;
  /** The founder says that it went out. */
  wentOut: (id: number) => Promise<InvestorUpdate>;
  /** A row as the server has it now. */
  onRow: (row: InvestorUpdate) => void;
  /** The server knows better than this list. False when it couldn't be asked. */
  refresh: () => Promise<unknown>;
  /** The row in the list, after a refresh. */
  row: (id: number) => InvestorUpdate | undefined;
  /** Which company this is, so text never reaches another one's update. */
  place: () => string;
  /** For the founder on another screen. Null takes it back. */
  tell: (key: string, notice: { text: string; tone: "good" | "bad" } | null) => void;
}

const EMPTY: DraftState = { text: null, unsaved: false, changed: [], base: null, conflict: false, save: "", error: null, sending: false, writing: false, sendError: null };
const RETRY_MS = 3000;
/** How long after the last key what was typed is saved. */
export const IDLE_MS = 1000;
const LONGEST_MS = 60_000;
/** How often, and how many times, to look whether a try to send is over. */
const LOOK_MS = 2000;
const LOOKS = 15;
/** How long until a server that couldn't be reached is asked again what became of an update. */
const ASK_AGAIN_MS = 20_000;

/** What isn't settled about an update, and what to say of it. Null when nothing is, or while this window sends it. */
export function unsettled(u: InvestorUpdate, state: DraftState): { how: "not_saved" | "unknown"; text: string } | null {
  const how = stateOf(u.send ?? null);
  if (u.status === "sent" || state.sending || how === "no" || how === "going") return null;
  return { how, text: how === "not_saved" ? `Your investor update ${NOT_SAVED}` : MAY_HAVE_GONE };
}
const MAY_HAVE_GONE = "Your investor update may have been sent. Look in Sent in Gmail before you send it again.";

export const typedFrom = (u: InvestorUpdate): Typed => ({ subject: u.subject, body: u.body, to: u.recipients.join(", ") });

/** What the boxes show: the text typed here while it is newer than the server's, or the same. */
export function textOf(u: InvestorUpdate, state: DraftState): Typed {
  const { text, changed } = state;
  const there = typedFrom(u);
  if (!text || u.status === "sent") return there;
  const mine = (key: keyof Typed) => changed.includes(key);
  return {
    subject: mine("subject") ? text.subject : there.subject,
    body: mine("body") ? text.body : there.body,
    // As it was typed, while it still means the addresses that are saved.
    to: mine("to") || parseEmails(text.to).valid.join() === u.recipients.join() ? text.to : there.to,
  };
}

export function createDrafts({ patch, send: sendNow, wentOut, onRow, refresh, row, place, tell }: Deps) {
  const states = new Map<string, DraftState>();
  const queues = new Map<string, Promise<unknown>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const tries = new Map<string, number>();
  const shown = new Map<string, number>();
  const listeners = new Set<() => void>();
  const keyOf = (id: number) => `${place()}|${id}`;
  const stateNow = (key: string) => states.get(key) ?? EMPTY;

  function set(key: string, change: Partial<DraftState>) {
    states.set(key, { ...stateNow(key), ...change });
    listeners.forEach((fn) => fn());
  }

  function forget(key: string) {
    clearTimeout(timers.get(key));
    states.delete(key);
    tries.delete(key);
    listeners.forEach((fn) => fn());
  }

  /** One at a time for each update, always with the newest text. True when nothing is left to save. */
  function save(id: number, mine = false): Promise<boolean> {
    const key = keyOf(id);
    const run = (queues.get(key) ?? Promise.resolve()).then(async () => {
      const { text, unsaved, changed, base, conflict } = stateNow(key);
      if (!unsaved || !text) return true;
      if (conflict && !mine) return false;
      if (key !== keyOf(id)) return false; // another company is open. It waits until this one is back
      clearTimeout(timers.get(key));
      set(key, { save: "saving" });
      let row: InvestorUpdate;
      try {
        row = await patch(id, Object.fromEntries(changed.map((k) => [k, text[k]])), mine ? null : base);
        onRow(row);
      } catch (e) {
        failed(id, key, e as Failure);
        return false;
      }
      tries.delete(key);
      tell(`update-save-${id}`, null);
      const now = stateNow(key);
      const left = now.changed.filter((k) => !changed.includes(k) || now.text?.[k] !== text[k]);
      const newer = left.length > 0;
      set(key, { unsaved: newer, changed: left, base: row.body, conflict: false, save: newer ? "" : "saved", error: null });
      return !newer;
    });
    queues.set(key, run);
    return run;
  }

  function failed(id: number, key: string, e: Failure) {
    if (e.code === "changed") {
      set(key, { save: "refused", error: e, conflict: true });
      if (!shown.get(key)) tell(`update-save-${id}`, { tone: "bad", text: `Your investor update isn't saved. ${e.message}` });
      void refresh();
      return;
    }
    if (e.status === 409 || e.status === 404) {
      // Sent or removed in the meantime. There is nothing to save it to.
      forget(key);
      void refresh();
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

  /** It wasn't sent, or nobody knows. What it was about stays with it, so the page can offer the way out. */
  function stop(id: number, key: string, text: string, because?: Failure) {
    if (stateNow(key).sendError?.message === text) return set(key, { sending: false }); // said already, and maybe put away
    set(key, { sending: false, sendError: Object.assign(new Error(text), because && { code: because.code, provider: because.provider }) });
    if (!shown.get(key)) tell(`update-send-${id}`, { tone: "bad", text });
  }

  function wentTo(id: number, key: string, sent: InvestorUpdate | undefined, demo = false) {
    forget(key);
    const n = sent?.recipients.length ?? 0;
    if (sent && !shown.get(key)) tell(`update-send-${id}`, { tone: "good", text: demo ? "This is the sample company, so nothing was sent." : `Your investor update went to ${n} ${n === 1 ? "investor" : "investors"}` });
  }

  /** What the server has written down, once no try to send is under way any more. */
  async function settled(id: number, doubt: Doubt): Promise<"sent" | ReturnType<typeof stateOf> | "unreachable"> {
    for (let n = 0; ; n++) {
      if ((await refresh()) === false) return "unreachable";
      const now = row(id);
      if (!now || now.status === "sent") return "sent";
      const how = stateOf(now.send, doubt === "refused");
      // A request that got lost can still arrive a moment later, so one look isn't a no.
      if (n === LOOKS || !(how === "going" || (how === "no" && n === 0 && doubt === "lost"))) return how;
      await new Promise((go) => setTimeout(go, LOOK_MS));
    }
  }

  /** Says how a try ended that the server didn't call a yes or a clear no. No answer isn't a no. See whatWent.ts. `later`: it was looked into before. */
  async function conclude(id: number, key: string, failure: Failure, later = false) {
    const doubt = doubtOf(failure);
    const how = await settled(id, doubt);
    if (key !== keyOf(id)) return set(key, { sending: false }); // another company is open. Its server says it once it is back
    if (how === "sent") return wentTo(id, key, doubt === "lost" ? row(id) : undefined);
    if (doubt === "not_saved" || how === "not_saved") return stop(id, key, `Your investor update ${NOT_SAVED}`);
    if (how === "going") {
      stop(id, key, "Your investor update is still being sent. Look in Sent in Gmail before you send it again.");
      return askLater(id, key, failure);
    }
    if (doubt === "unknown" || how === "unknown") return stop(id, key, MAY_HAVE_GONE);
    if (how === "no") return stop(id, key, `Your investor update wasn't sent. ${doubt === "refused" && !later ? problemText(failure) : "It's still a draft."}`, failure);
    stop(id, key, MAY_HAVE_GONE);
    askLater(id, key, failure);
  }

  /** Looks again, unless the founder did something about it since. */
  function askLater(id: number, key: string, failure: Failure) {
    const said = stateNow(key).sendError;
    setTimeout(() => key === keyOf(id) && stateNow(key).sendError === said && void conclude(id, key, failure, true), ASK_AGAIN_MS);
  }

  return {
    get: (id: number) => stateNow(keyOf(id)),
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },

    type(u: InvestorUpdate, change: Partial<Typed>) {
      const key = keyOf(u.id);
      const { changed, base, conflict } = stateNow(key);
      const now = [...new Set([...changed, ...(Object.keys(change) as (keyof Typed)[])])];
      set(key, { text: { ...textOf(u, stateNow(key)), ...change }, unsaved: true, changed: now, base: changed.includes("body") ? base : u.body, sendError: null, ...(!conflict && { save: "" }) });
      clearTimeout(timers.get(key));
      timers.set(key, setTimeout(() => key === keyOf(u.id) && void save(u.id), IDLE_MS));
    },
    save,
    /** Drops what was typed here for an update that is gone. */
    drop: (id: number) => forget(keyOf(id)),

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

    /** Writes down that it went out, with the text that Gmail was given then. */
    async wentOut(id: number) {
      const key = keyOf(id);
      if (stateNow(key).sending || stateNow(key).writing) return;
      set(key, { writing: true, sendError: null });
      try {
        onRow(await wentOut(id));
        forget(key);
        tell(`update-send-${id}`, null);
      } catch (e) {
        set(key, { writing: false, sendError: new Error(`FundaOS couldn't write that down. ${problemText(e as Failure)}`) });
      }
    },

    /** Sends the newest text, after it was saved. Goes on when the founder leaves the page. */
    async send(id: number, demo = false, again = false) {
      const key = keyOf(id);
      if (stateNow(key).sending || stateNow(key).writing) return;
      set(key, { sending: true, sendError: null });
      if (!(await save(id))) return stop(id, key, stateNow(key).conflict ? "Your investor update wasn't sent, because it was changed in another window too." : "Your investor update wasn't sent, because the last changes aren't saved yet.");
      try {
        const sent = await sendNow(id, again);
        onRow(sent);
        wentTo(id, key, sent, demo);
      } catch (e) {
        const failure = e as Failure;
        if (doubtOf(failure) === "none") {
          stop(id, key, `Your investor update wasn't sent. ${problemText(failure)}`, failure);
          return void refresh();
        }
        await conclude(id, key, failure);
      }
    },
  };
}
