/*
 * Replies the founder just sent, held for a few seconds so Send can be undone. Kept outside the screens, so moving on
 * changes nothing, and on disk, so closing the app doesn't lose one. Kept free of the app, so tests can run it.
 *
 * One window owns a held reply. Another only takes it over once that window is gone, or an Undo in one could come too
 * late in the other. A reply is sent by its owner or not at all.
 */

export const HOLD_MS = 8000;
/** A reply that couldn't go out in time, because the app was closed or the computer slept, may say things that are no longer true. */
const LATE_MS = 10 * 60_000;
/** Without a way to ask whether a window is still there: how long after its time a reply counts as left behind. */
const LEFT_MS = 3000;
const LEFT_SENDING_MS = 200_000;

export interface Outgoing {
  /** Which reply it is. The same as where its text is saved. */
  key: string;
  email: { id: string; subject: string | null; from_name: string | null; from_email: string | null };
  /** Set for a follow-up. */
  promiseId: number | null;
  text: string;
  /** Who it goes to, for what is said about it. */
  name: string;
  bug: boolean;
  demo: boolean;
}

export type Going = "held" | "sending";

interface Kept extends Outgoing {
  due: number;
  going: Going;
  owner: string;
  /** The account it was sent from. */
  at: string;
}

export type News =
  | { kind: "held" | "sending" | "undone" | "sent" | "late" }
  /** Another window took it, or the demo started over. */
  | { kind: "gone" }
  /** The app closed on it while it was on its way. */
  | { kind: "lost" }
  | { kind: "failed"; error: Error };

export interface Ports {
  /** Sends it. Resolves once it went out, and rejects when it didn't or nobody knows. */
  deliver: (o: Outgoing) => Promise<void>;
  /** Whether it went out before the app closed. Rejects when the server can't say now. */
  wentOut: (o: Outgoing) => Promise<boolean>;
  tell: (o: Outgoing, news: News) => void;
  /** Which server and account is open. A reply never goes out from another one. */
  place: () => string;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
  /** Runs `take` if the window that owned a reply is gone. Null when there is no way to ask. */
  ifGone: ((owner: string, take: () => void) => Promise<unknown>) | null;
  me: string;
}

export const OUTBOX_KEY = "fundaos.sending|";

export function createOutbox({ deliver, wentOut, tell, place, storage, ifGone, me }: Ports) {
  let entries: readonly Kept[] = [];
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();
  /** Sends each one now, whatever is left of its time. */
  const early = new Map<string, () => void>();
  const going = new Map<string, Promise<boolean>>();
  const diskKey = ({ at, key }: Pick<Kept, "at" | "key">) => `${OUTBOX_KEY}${at}|${key}`;

  function onDisk<T>(use: () => T): T | undefined {
    try {
      return use();
    } catch {
      return undefined; // full or turned off. The reply is still in memory
    }
  }
  function put(next: readonly Kept[]) {
    entries = next;
    listeners.forEach((fn) => fn());
  }
  const read = (key: string) => onDisk(() => JSON.parse(storage.getItem(key) ?? "null") as Kept | null) ?? null;
  const find = (key: string) => entries.find((e) => e.key === key);

  function forget(e: Kept) {
    clearTimeout(timers.get(e.key));
    timers.delete(e.key);
    onDisk(() => storage.removeItem(diskKey(e)));
    put(entries.filter((x) => x.key !== e.key));
  }

  function hold(o: Outgoing) {
    const entry: Kept = { ...o, due: Date.now() + HOLD_MS, going: "held", owner: me, at: place() };
    const kept = onDisk(() => (storage.setItem(diskKey(entry), JSON.stringify(entry)), true)) ?? false;
    const go = () => {
      clearTimeout(timers.get(o.key));
      const now = send(entry, kept).finally(() => going.get(o.key) === now && going.delete(o.key));
      going.set(o.key, now);
    };
    early.set(o.key, go);
    put([...entries, entry]);
    timers.set(o.key, setTimeout(go, HOLD_MS));
    tell(o, { kind: "held" });
  }

  /** False when it couldn't go out. */
  async function send(entry: Kept, kept: boolean): Promise<boolean> {
    if (find(entry.key) !== entry) return true;
    if (place() !== entry.at) {
      // Another account is open. It stays on disk for when this one is back.
      timers.delete(entry.key);
      put(entries.filter((e) => e !== entry));
      return true;
    }
    const mine = !kept || read(diskKey(entry))?.owner === me;
    if (!mine) {
      timers.delete(entry.key);
      put(entries.filter((e) => e !== entry));
      tell(entry, { kind: "gone" });
      return true;
    }
    if (Date.now() - entry.due > LATE_MS) {
      forget(entry);
      tell(entry, { kind: "late" });
      return false;
    }
    const now: Kept = { ...entry, going: "sending", due: Date.now() };
    if (kept) onDisk(() => storage.setItem(diskKey(entry), JSON.stringify(now)));
    put(entries.map((e) => (e === entry ? now : e)));
    tell(entry, { kind: "sending" });
    let news: News = { kind: "sent" };
    try {
      await deliver(entry);
    } catch (error) {
      news = { kind: "failed", error: error as Error };
    }
    forget(now);
    tell(entry, news);
    return news.kind === "sent";
  }

  /** A reply whose window is gone. */
  async function takeOver(key: string, was: Kept) {
    const now = read(key);
    if (!now || now.owner !== was.owner || now.due !== was.due || find(was.key)) return;
    if (was.going === "held") {
      onDisk(() => storage.removeItem(key));
      if (Date.now() - was.due > LATE_MS) return tell(was, { kind: "late" });
      return hold(was); // from the start, so it can still be undone
    }
    // Another window that opens now asks the same, and gets the same answer.
    const went = await wentOut(was).catch(() => null);
    if (went === null || !read(key)) return;
    onDisk(() => storage.removeItem(key));
    tell(was, { kind: went ? "sent" : "lost" });
  }

  return {
    /** Holds a reply, then sends it. False when it is already on its way. */
    send(o: Outgoing): boolean {
      if (find(o.key) || !o.text.trim()) return false;
      hold(o);
      return true;
    },
    /** Takes a held reply back. False when it is too late. */
    undo(key: string): boolean {
      const entry = find(key);
      if (!entry || entry.going !== "held") return false;
      forget(entry);
      tell(entry, { kind: "undone" });
      return true;
    },
    /** Sends what is held right now, for when the app closes. True once everything went out. */
    async sendNow(): Promise<boolean> {
      for (const e of entries) if (e.going === "held") early.get(e.key)?.();
      return (await Promise.all(going.values())).every(Boolean);
    },
    /** Takes back everything that is still held. */
    takeBack() {
      for (const e of entries) if (e.going === "held") this.undo(e.key);
    },
    /** Picks up what the app closed on. */
    async restore() {
      const mine = `${OUTBOX_KEY}${place()}|`;
      const keys = onDisk(() => Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "")) ?? [];
      for (const key of keys.filter((k) => k.startsWith(mine))) {
        const was = read(key);
        if (typeof was?.text !== "string" || typeof was.due !== "number" || !was.email?.id || find(was.key)) continue;
        if (was.owner === me) {
          void takeOver(key, was); // this window had another account open meanwhile
        } else if (ifGone) {
          await ifGone(was.owner, () => void takeOver(key, was));
        } else {
          const wait = was.due + (was.going === "held" ? LEFT_MS : LEFT_SENDING_MS) - Date.now();
          setTimeout(() => was.at === place() && void takeOver(key, was), Math.max(0, wait));
        }
      }
    },
    all: () => entries as readonly (Outgoing & { going: Going })[],
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
