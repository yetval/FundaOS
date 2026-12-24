import type { PostResult } from "./api";

/*
 * The posts being written, and whether they went out. They live outside the page and are written down before anything is
 * sent, so coming back never shows a post as unsent while it is on its way.
 */

export interface Draft {
  network: string;
  text: string;
  /** Facts the AI put in that weren't in the note. */
  added: string[];
  channel?: string;
  /** On its way. */
  posting?: boolean;
  done?: boolean;
  /** Planned for later, not posted right away. */
  later?: boolean;
  /** It had gone out a moment before, so it wasn't posted again. */
  repeated?: boolean;
  error?: string | null;
}

export interface Desk {
  note: string;
  picked: string[];
  drafts: Draft[];
}

type Disk = Pick<Storage, "getItem" | "setItem">;

const LOOK = "Look in Buffer before you post it again.";

/** Why a post has no "done". Only a clear no is called one. */
function whyNot(e: Error & { code?: string }): string {
  if (e.code === "timeout") return `The server didn't answer in time, so this may have been posted. ${LOOK}`;
  if (e.code === "offline") return `FundaOS lost its server on the way, so this may have been posted. ${LOOK}`;
  return e.message;
}

export function createDesk(key: string, disk: Disk) {
  const start: Desk = { note: "", picked: ["instagram", "linkedin", "x"], drafts: [] };
  let desk = start;
  try {
    desk = { ...start, ...(JSON.parse(disk.getItem(key) ?? "{}") as Partial<Desk>) };
  } catch {
    // Unreadable, so it starts empty.
  }
  // Nothing is on its way when the app starts, so this one was cut off.
  if (desk.drafts.some((d) => d.posting)) desk = { ...desk, drafts: desk.drafts.map((d) => (d.posting ? { ...d, posting: false, error: `FundaOS closed while this was being posted. ${LOOK}` } : d)) };
  let replaced: Draft[] | null = null;
  const listeners = new Set<() => void>();

  function change(patch: Partial<Desk>) {
    desk = { ...desk, ...patch };
    try {
      disk.setItem(key, JSON.stringify(desk));
    } catch {
      // A full disk only means it won't be there after a restart.
    }
    listeners.forEach((fn) => fn());
  }
  const edit = (network: string, patch: Partial<Draft>) => change({ drafts: desk.drafts.map((d) => (d.network === network ? { ...d, ...patch } : d)) });

  return {
    get: () => desk,
    /** The posts the last writing took the place of. */
    replaced: () => replaced,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    change,
    edit,

    /** New posts in place of the ones there, which can still be brought back. */
    write(drafts: Draft[]) {
      replaced = desk.drafts.some((d) => !d.done && d.text.trim()) ? desk.drafts : null;
      change({ drafts });
    },
    bringBack() {
      if (!replaced) return;
      const drafts = replaced;
      replaced = null;
      change({ drafts });
    },

    /** Sends the chosen posts and writes down what became of each. Null when some are still on their way. */
    async post(chosen: { network: string; channel: string }[], later: boolean, send: () => Promise<{ results: PostResult[] }>): Promise<{ ok: number; failed: number } | null> {
      if (!chosen.length || desk.drafts.some((d) => d.posting)) return null;
      replaced = null;
      const names = new Set(chosen.map((c) => c.network));
      change({ drafts: desk.drafts.map((d) => (names.has(d.network) ? { ...d, posting: true, error: null } : d)) });
      let results: PostResult[] = [];
      let lost: string | null = null;
      try {
        results = (await send()).results;
      } catch (e) {
        lost = whyNot(e as Error);
      }
      let ok = 0;
      for (const { network, channel } of chosen) {
        const r = results.find((x) => x.channel === channel);
        if (r?.ok) ok++;
        edit(network, r?.ok ? { posting: false, done: true, later, repeated: r.repeated } : { posting: false, error: lost ?? r?.error ?? `There was no answer about this one. ${LOOK}` });
      }
      return { ok, failed: chosen.length - ok };
    },
  };
}
