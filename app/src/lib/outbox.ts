/*
 * Replies the founder just sent, held for a few seconds so Send can be undone. Kept outside the screens, so moving on
 * changes nothing, and on disk, so closing the app doesn't lose one. Kept free of the app, so tests can run it.
 *
 * One window owns a held reply. Another only takes it over once that window is gone, or an Undo in one could come too
 * late in the other. A reply is sent by its owner or not at all. Two windows can each hold one to the same email: the
 * second to go out is told that it came too late, and Undo in one says nothing about the other.
 */

export const HOLD_MS = 8000;
/** A reply that couldn't go out in time, because the app was closed or the computer slept, may say things that are no longer true. */
const LATE_MS = 10 * 60_000;
/** Without a way to ask whether a window is still there: how long after its time a reply counts as left behind. */
const LEFT_MS = 3000;
const LEFT_SENDING_MS = 200_000;
/** While replies wait for the founder to answer a question: how far ahead their time is put, and how often. */
const WAIT_MS = 180_000;
const BEAT_MS = 30_000;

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
  /** The founder knows that an earlier try may have gone out. */
  again?: boolean;
}

export type Going = "held" | "sending";

interface Kept extends Outgoing {
  due: number;
  going: Going;
  owner: string;
  /** Which of its owner's replies it is, so one that had to wait for its account isn't overwritten. */
  nth?: number;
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
  /**
   * Sends it. Resolves once it went out, and rejects when it didn't or nobody knows. With `unsettled` in the error the
   * server couldn't be asked yet. The reply then stays on the disk until `settled` is called, or for the next window: a
   * page that is being reloaded sees every request fail, and can't ask any more.
   */
  deliver: (o: Outgoing) => Promise<void>;
  /** Whether it went out before the app closed. False when nobody can tell, and news when more is known than that. Rejects when the server can't say now. */
  wentOut: (o: Outgoing) => Promise<boolean | News>;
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
  const going = new Map<string, Promise<boolean>>();
  /** Those that couldn't be written to the disk. */
  const onlyHere = new Set<string>();
  /** Left behind by a window that is gone, while this one holds another reply to the same email. Where they are on the disk, with the email's key. */
  const behind = new Map<string, string>();
  /** Those nobody could say anything about yet, by the email's key. Where they are on the disk. */
  const open = new Map<string, string>();
  /** Since when nothing goes out by itself, because the founder is being asked. */
  let paused: number | null = null;
  let beat: ReturnType<typeof setTimeout> | undefined;
  let count = 0;
  const diskKey = ({ at, key, owner, nth }: Kept) => `${OUTBOX_KEY}${at}|${key}|${owner}.${nth}`;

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
    stop(e.key);
    onDisk(() => storage.removeItem(diskKey(e)));
    leave(e);
  }
  function stop(key: string) {
    clearTimeout(timers.get(key));
    timers.delete(key);
  }
  function leave(e: Kept) {
    onlyHere.delete(e.key);
    put(entries.filter((x) => x.key !== e.key));
    // Once what is said about this one was said, or the two would be told in each other's place.
    for (const [key, about] of behind) {
      if (about !== e.key) continue;
      setTimeout(() => {
        const was = behind.delete(key) && read(key);
        if (was && was.at === place()) void takeOver(key, was);
      });
    }
  }

  /** What became of it is known, or the founder sends it again. */
  function settled(key: string) {
    const kept = open.get(key);
    if (kept) onDisk(() => storage.removeItem(kept));
    open.delete(key);
  }

  function hold(o: Outgoing) {
    settled(o.key);
    const entry: Kept = { ...o, due: Date.now() + (paused === null ? HOLD_MS : WAIT_MS), going: "held", owner: me, nth: ++count, at: place() };
    if (!onDisk(() => (storage.setItem(diskKey(entry), JSON.stringify(entry)), true))) onlyHere.add(o.key);
    put([...entries, entry]);
    if (paused === null) timers.set(o.key, setTimeout(() => go(o.key), HOLD_MS));
    tell(o, { kind: "held" });
  }

  /** Sends a held reply now, whatever is left of its time. */
  function go(key: string) {
    stop(key);
    const entry = find(key);
    if (entry?.going !== "held") return;
    const now = send(entry).finally(() => going.get(key) === now && going.delete(key));
    going.set(key, now);
  }

  /** Puts the time of what is held further ahead, so nobody takes it for left behind. */
  function putOff(ms: number) {
    const due = Date.now() + ms;
    put(
      entries.map((e) => {
        if (e.going !== "held") return e;
        const later = { ...e, due };
        // One that isn't there any more was taken over, or went with the demo that started over.
        if (read(diskKey(e))?.owner === me) onDisk(() => storage.setItem(diskKey(e), JSON.stringify(later)));
        return later;
      }),
    );
  }

  /** False when it couldn't go out. */
  async function send(entry: Kept): Promise<boolean> {
    const kept = !onlyHere.has(entry.key);
    if (find(entry.key) !== entry) return true;
    if (place() !== entry.at) {
      // Another account is open. It stays on disk for when this one is back.
      leave(entry);
      return true;
    }
    const mine = !kept || read(diskKey(entry))?.owner === me;
    if (!mine) {
      leave(entry);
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
    if (kept && news.kind === "failed" && (news.error as { unsettled?: boolean }).unsettled) {
      open.set(entry.key, diskKey(now));
      leave(now);
    } else forget(now);
    tell(entry, news);
    return news.kind === "sent";
  }

  /** A reply whose window is gone. */
  async function takeOver(key: string, was: Kept) {
    const now = read(key);
    if (!now || now.owner !== was.owner || now.due !== was.due) return;
    if (find(was.key)) return void behind.set(key, was.key);
    if (was.going === "held") {
      onDisk(() => storage.removeItem(key));
      if (Date.now() - was.due > LATE_MS) return tell(was, { kind: "late" });
      return hold(was); // from the start, so it can still be undone
    }
    // Another window that opens now asks the same, and gets the same answer.
    const went = await wentOut(was).catch(() => null);
    if (went === null || !read(key)) return;
    onDisk(() => storage.removeItem(key));
    tell(was, typeof went === "object" ? went : { kind: went ? "sent" : "lost" });
  }

  /** Without a way to ask whether its window is still there: takes it over once its time is long past. */
  function wait(key: string, was: Kept) {
    const left = was.due + (was.going === "held" ? LEFT_MS : LEFT_SENDING_MS) - Date.now();
    setTimeout(() => {
      if (was.at !== place()) return;
      const now = read(key);
      if (now && now.owner === was.owner && now.due !== was.due) return wait(key, now); // still there, and it got more time
      void takeOver(key, was);
    }, Math.max(0, left));
  }

  return {
    /** Holds a reply, then sends it. False when it is already on its way. */
    send(o: Outgoing): boolean {
      if (find(o.key) || !o.text.trim()) return false;
      hold(o);
      return true;
    },
    settled,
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
      putOff(HOLD_MS); // however long the question was open, the answer is from now
      for (const e of entries) go(e.key);
      return (await Promise.all(going.values())).every(Boolean);
    },
    /** Takes back everything that is still held. False when something is on its way already, and can't be. */
    takeBack(): boolean {
      for (const e of entries) this.undo(e.key);
      return entries.length === 0;
    },
    /** Nothing goes out by itself while the founder is asked what to do with it. It stays on the disk, and stays this window's. */
    pause() {
      if (paused !== null) return;
      paused = Date.now();
      timers.forEach((_, key) => stop(key));
      const again = () => {
        putOff(WAIT_MS);
        beat = setTimeout(again, BEAT_MS);
      };
      again();
    },
    /** Each one gets its whole time to undo again. After a question that was open for long, it stays a draft. */
    resume() {
      if (paused === null) return;
      const late = Date.now() - paused > LATE_MS;
      paused = null;
      clearTimeout(beat);
      if (!late) putOff(HOLD_MS);
      for (const e of entries) {
        if (e.going !== "held") continue;
        if (!late) timers.set(e.key, setTimeout(() => go(e.key), HOLD_MS));
        else {
          forget(e);
          tell(e, { kind: "late" });
        }
      }
    },
    /** Picks up what the app closed on. */
    async restore() {
      const mine = `${OUTBOX_KEY}${place()}|`;
      const keys = onDisk(() => Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "")) ?? [];
      for (const key of keys.filter((k) => k.startsWith(mine))) {
        const was = read(key);
        if (typeof was?.text !== "string" || typeof was.due !== "number" || !was.email?.id) continue;
        if (entries.some((e) => diskKey(e) === key) || [...open.values()].includes(key)) continue;
        if (was.owner === me) {
          void takeOver(key, was); // this window had another account open meanwhile
        } else if (ifGone) {
          await ifGone(was.owner, () => void takeOver(key, was));
        } else {
          wait(key, was);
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
