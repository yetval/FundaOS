import type { Role, Workspace } from "../lib/api";
import { typedIn, type Before } from "./carry.ts";

/*
 * Saves the boards shortly after they change. One save runs at a time, so an older one can never land last.
 * Until the server has a change, a copy stays on this computer, so closing or reloading the app loses nothing.
 * Each company and account has its own copy: every local server knows its founder by the same id.
 */

const KEY = "fundaos.unsavedBoards";
const DELAY_MS = 600;

interface Unsaved {
  /** The server and account it belongs to. */
  place: string;
  user: string;
  /** Versions the server may have right now. With any other, the boards were changed or reset elsewhere. */
  known: (string | null)[];
  ws: Workspace;
  /** What was typed in the cards when they were last the same as on the server. Left out by older versions. */
  before?: Before;
}

interface Owner {
  id: string;
  workspace: Workspace | null;
  role?: Role | null;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface Handlers {
  onSaved: (ws: Workspace) => void;
  onError: (e: Error) => void;
}

const newRev = () => Math.random().toString(36).slice(2, 12);

/** `place` names the server and account that requests go to right now. `mend` puts right a copy the server would refuse. */
export function createSaver(put: (ws: Workspace, known?: (string | null)[]) => Promise<{ workspace: Workspace }>, store: Store, place: () => string = () => "", mend: (ws: Workspace) => Workspace = (ws) => ws) {
  let unsaved: Unsaved | null = null;
  let known: (string | null)[] = [];
  let knownFor = "";
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let handlers: Handlers | null = null;

  function remember(rev: string | null) {
    known = [...known.filter((k) => k !== rev), rev].slice(-4);
  }

  const keyOf = (where: string, user: string) => `${KEY}:${where}:${user}`;

  function keep(next: Unsaved | null) {
    const last = unsaved;
    unsaved = next;
    try {
      if (next) store.setItem(keyOf(next.place, next.user), JSON.stringify(next));
      else if (last) store.removeItem(keyOf(last.place, last.user));
    } catch {
      /* storage is full: the normal save still runs */
    }
  }

  function stored(user: string): Unsaved | null {
    try {
      const kept = JSON.parse(store.getItem(keyOf(place(), user)) ?? "null") as Unsaved | null;
      return kept && { ...kept, ws: mend(kept.ws) };
    } catch {
      return null;
    }
  }

  function find(me: Owner): Unsaved | null {
    const found = unsaved?.user === me.id && unsaved.place === place() ? unsaved : stored(me.id);
    // Each role has its own boards. The ones of another view never open here.
    if (found?.ws.role && found.ws.role !== (me.role ?? "ceo")) return null;
    return found?.known.includes(me.workspace?.rev ?? null) ? found : null;
  }

  const typedBefore = (me: Owner): Before => (unsaved?.user === me.id && unsaved.place === place() && unsaved.before) || typedIn(me.workspace);

  async function send(ws: Workspace, known_?: (string | null)[]): Promise<Workspace> {
    const { workspace } = await put(ws, known_);
    if (ws.boards?.length && !workspace.boards) {
      remember(null);
      throw new Error("Your FundaOS server is an older version that keeps only the first board. Update the server to save the others.");
    }
    known = [workspace.rev ?? null];
    return workspace;
  }

  async function push() {
    // After a switch to another company or account, the copy waits on this computer until the founder is back.
    while (unsaved && unsaved.place === place()) {
      const told = handlers;
      clearTimeout(timer);
      timer = undefined;
      remember(unsaved.ws.rev ?? null);
      const sending: Unsaved = { ...unsaved, known };
      keep(sending);
      try {
        const saved = await send(sending.ws, sending.known);
        if (unsaved === sending) keep(null);
        else if (unsaved?.place === sending.place && unsaved.user === sending.user) keep({ ...unsaved, known, before: typedIn(sending.ws) });
        told?.onSaved(saved);
      } catch (e) {
        told?.onError(e as Error);
        // Kept for the next change, the next visit to Home, or when the server is back.
        return;
      }
    }
  }

  function flush(): Promise<void> {
    running ??= push().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    /** The boards as this computer last had them, saved or not. */
    current: (me: Owner): Workspace | null => find(me)?.ws ?? me.workspace,

    /** What was typed in the cards when they were last the same here and on the server. */
    typedBefore,

    /** What was typed here and never saved, because the boards were changed somewhere else first. Ask before `resume`, which lets go of it. */
    left(me: Owner): { ws: Workspace; before: Before } | null {
      const found = unsaved?.user === me.id && unsaved.place === place() ? unsaved : stored(me.id);
      if (!found?.before || !me.workspace || (found.ws.role ?? "ceo") !== (me.role ?? "ceo")) return null;
      return found.known.includes(me.workspace.rev ?? null) ? null : { ws: found.ws, before: found.before };
    },

    /** True while something here isn't on the server yet. */
    pending: (me: Owner): boolean => find(me) !== null,

    /** Picks up a change from before a reload, and forgets one that no longer fits what the server has. */
    resume(me: Owner, h: Handlers) {
      handlers = h;
      const here = keyOf(place(), me.id);
      if (here !== knownFor) known = [];
      knownFor = here;
      const found = find(me);
      if (found) {
        known = found.known;
        unsaved = found;
        void flush();
      } else {
        clearTimeout(timer);
        unsaved = null; // one from another company or account keeps its copy
        this.forget(me.id);
      }
    },

    /** Drops what isn't saved yet, for when the company it belongs to starts over. */
    forget(user: string) {
      if (unsaved?.user === user && unsaved.place === place()) {
        clearTimeout(timer);
        unsaved = null;
      }
      store.removeItem(keyOf(place(), user));
    },

    schedule(me: Owner, ws: Workspace, h: Handlers) {
      handlers = h;
      const before = typedBefore(me);
      remember(me.workspace?.rev ?? null);
      keep({ place: place(), user: me.id, known, ws: { ...ws, role: me.role ?? "ceo", rev: newRev() }, before });
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), DELAY_MS);
    },

    flush,

    /** Saves right away and says whether it worked. `ws` has to start from `current`. */
    async saveNow(ws: Workspace): Promise<{ workspace: Workspace }> {
      clearTimeout(timer);
      while (running) await running;
      const before = unsaved;
      const next = { ...ws, rev: newRev() };
      remember(next.rev);
      const sending = send(next);
      running = sending.then(
        () => undefined,
        () => undefined,
      );
      try {
        const workspace = await sending;
        if (unsaved === before) keep(null);
        else if (unsaved) keep({ ...unsaved, known });
        return { workspace };
      } finally {
        running = null;
        if (unsaved !== before) void flush(); // changed on Home while this was on its way
      }
    },
  };
}
