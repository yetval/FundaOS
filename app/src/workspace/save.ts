import type { Workspace } from "../lib/api";

/*
 * Saves the boards shortly after they change. One save runs at a time, so an older one can never land last.
 * Until the server has a change, a copy stays on this computer, so closing or reloading the app loses nothing.
 */

const KEY = "fundaos.unsavedBoards";
const DELAY_MS = 600;

interface Unsaved {
  user: string;
  /** Versions the server may have right now. With any other, the boards were changed or reset elsewhere. */
  known: (string | null)[];
  ws: Workspace;
}

interface Owner {
  id: string;
  workspace: Workspace | null;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface Handlers {
  onSaved: (ws: Workspace) => void;
  onError: (e: Error) => void;
}

const newRev = () => Math.random().toString(36).slice(2, 12);

export function createSaver(put: (ws: Workspace) => Promise<{ workspace: Workspace }>, store: Store) {
  let unsaved: Unsaved | null = null;
  let known: (string | null)[] = [];
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let handlers: Handlers | null = null;

  function remember(rev: string | null) {
    known = [...known.filter((k) => k !== rev), rev].slice(-4);
  }

  function keep(next: Unsaved | null) {
    unsaved = next;
    try {
      if (next) store.setItem(KEY, JSON.stringify(next));
      else store.removeItem(KEY);
    } catch {
      /* storage is full: the normal save still runs */
    }
  }

  function stored(): Unsaved | null {
    try {
      return JSON.parse(store.getItem(KEY) ?? "null") as Unsaved | null;
    } catch {
      return null;
    }
  }

  function find(me: Owner): Unsaved | null {
    const found = unsaved ?? stored();
    return found?.user === me.id && found.known.includes(me.workspace?.rev ?? null) ? found : null;
  }

  async function send(ws: Workspace): Promise<Workspace> {
    const { workspace } = await put(ws);
    if (ws.boards?.length && !workspace.boards) {
      remember(null);
      throw new Error("Your FundaOS server is an older version that keeps only the first board. Update the server to save the others.");
    }
    known = [workspace.rev ?? null];
    return workspace;
  }

  async function push() {
    while (unsaved) {
      clearTimeout(timer);
      timer = undefined;
      remember(unsaved.ws.rev ?? null);
      const sending: Unsaved = { ...unsaved, known };
      keep(sending);
      try {
        const saved = await send(sending.ws);
        if (unsaved === sending) keep(null);
        else if (unsaved) keep({ ...unsaved, known });
        handlers?.onSaved(saved);
      } catch (e) {
        handlers?.onError(e as Error);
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

    /** Picks up a change from before a reload, and forgets one that no longer fits what the server has. */
    resume(me: Owner, h: Handlers) {
      handlers = h;
      const found = find(me);
      if (found) {
        known = found.known;
        unsaved = found;
        void flush();
      } else if (unsaved || stored()) {
        keep(null);
      }
    },

    schedule(me: Owner, ws: Workspace, h: Handlers) {
      handlers = h;
      remember(me.workspace?.rev ?? null);
      keep({ user: me.id, known, ws: { ...ws, rev: newRev() } });
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), DELAY_MS);
    },

    flush,

    /** Saves right away and says whether it worked. `ws` has to start from `current`. */
    async saveNow(ws: Workspace): Promise<{ workspace: Workspace }> {
      clearTimeout(timer);
      await running;
      const workspace = await send({ ...ws, rev: newRev() });
      clearTimeout(timer);
      keep(null);
      return { workspace };
    },
  };
}
