/*
 * Replies on their way to the server. A typed reply stays here until the server has confirmed it, whatever went
 * wrong, so no failed save and no older copy of the email can lose it. Until then it is also on disk, for when the
 * app closes first. Kept free of the app, so tests can run it.
 */

import { problemText } from "./mailErrors.ts";
import { doubtOf } from "./whatWent.ts";

export interface Typed {
  text: string;
  /** What the text is based on. Empty once the founder has rewritten it. */
  sources: string[];
}

interface Entry {
  draft: Typed;
  failed: boolean;
  tries: number;
  running: Promise<void> | null;
  timer?: ReturnType<typeof setTimeout>;
  /** Where it is on disk. Names the account too, so text never reaches another one. */
  key: string;
  /** Read from disk, so another window may have saved something newer since. */
  restored?: boolean;
}

export interface Disk {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
  /** Which server and account is open. */
  place: () => string;
}

const FIRST_RETRY_MS = 3000;
const LONGEST_RETRY_MS = 60_000;

/** The server refused the text itself. Asking again by itself won't change that, but the text is still kept. */
function refused(e: unknown): boolean {
  const status = (e as { status?: number } | null)?.status ?? 0;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

const AUTOSAVE_MS = 1500;
const LONGEST_UNSAVED_MS = 5000;

/** How long to wait before saving text that was first changed at `since`. Someone who types without a pause is saved too. */
export const autosaveIn = (since: number, now = Date.now()) => Math.max(0, Math.min(AUTOSAVE_MS, since + LONGEST_UNSAVED_MS - now));

export function createDrafts(put: (id: string, draft: Typed) => Promise<unknown>, disk?: Disk) {
  const prefix = () => `fundaos.reply|${disk?.place() ?? ""}|`;
  /** The disk can be full or turned off. The text is still in memory then. */
  function onDisk<T>(use: (storage: Disk["storage"]) => T): T | undefined {
    try {
      return disk && use(disk.storage);
    } catch {
      return undefined;
    }
  }
  const forget = (entry: Entry) => onDisk((s) => s.removeItem(entry.key));
  const entries = new Map<string, Entry>();
  /** The last request for each email. The next one waits for it, or an older text could land last. */
  const landing = new Map<string, Promise<unknown>>();
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((fn) => fn());

  async function run(id: string, entry: Entry): Promise<void> {
    clearTimeout(entry.timer);
    try {
      for (;;) {
        await landing.get(id);
        if (entries.get(id) !== entry) return;
        if (entry.key !== prefix() + id) return; // another account is open. It waits until this one is back
        const sending = entry.draft;
        if (entry.restored && !onDisk((s) => s.getItem(entry.key) === JSON.stringify(sending))) {
          entries.delete(id);
          return tell();
        }
        const request = put(id, sending);
        const landed = request.then(
          () => undefined,
          () => undefined,
        );
        landing.set(id, landed);
        void landed.then(() => landing.get(id) === landed && landing.delete(id));
        await request;
        if (entries.get(id) !== entry) return;
        if (entry.draft === sending) {
          entries.delete(id);
          forget(entry);
          return tell();
        }
      }
    } catch (e) {
      if (entries.get(id) === entry) {
        entry.failed = true;
        if ((e as { status?: number } | null)?.status === 404) forget(entry); // the email is gone, so there is nothing to bring it back to
        if (!refused(e)) {
          entry.timer = setTimeout(() => void start(id, entry).catch(() => undefined), Math.min(FIRST_RETRY_MS * 2 ** entry.tries++, LONGEST_RETRY_MS));
        }
        tell();
      }
      throw e;
    } finally {
      entry.running = null;
    }
  }

  const start = (id: string, entry: Entry) => (entry.running ??= run(id, entry));

  return {
    /** Keeps the text and saves it. Rejects when that didn't work; it is tried again by itself. */
    save(id: string, draft: Typed): Promise<void> {
      let entry = entries.get(id);
      if (entry) {
        entry.draft = draft;
        entry.tries = 0;
        entry.restored = false;
      } else {
        entry = { draft, failed: false, tries: 0, running: null, key: prefix() + id };
        entries.set(id, entry);
      }
      const { key } = entry;
      onDisk((s) => s.setItem(key, JSON.stringify(draft)));
      const saving = start(id, entry);
      tell();
      return saving;
    },
    /** Tries again now, and waits for a save that is under way. */
    async flush(id: string): Promise<void> {
      const entry = entries.get(id);
      await (entry ? start(id, entry) : landing.get(id));
    },
    retryAll() {
      for (const [id, entry] of entries) void start(id, entry).catch(() => undefined);
    },
    /** Picks up what the app closed on before the server had it. */
    restore() {
      const mine = prefix();
      const keys = onDisk((s) => Array.from({ length: s.length }, (_, i) => s.key(i) ?? "")) ?? [];
      for (const key of keys.filter((k) => k.startsWith(mine))) {
        const id = key.slice(mine.length);
        const draft = onDisk((s) => JSON.parse(s.getItem(key) ?? "null") as Typed | null);
        if (entries.has(id) || typeof draft?.text !== "string" || !Array.isArray(draft.sources)) continue;
        const entry: Entry = { draft, failed: true, tries: 0, running: null, key, restored: true };
        entries.set(id, entry);
        void start(id, entry).catch(() => undefined);
      }
      if (keys.length) tell();
    },
    /** For text that no longer matters, because the reply was sent or replaced. */
    drop(id: string) {
      const entry = entries.get(id);
      clearTimeout(entry?.timer);
      if (entry) forget(entry);
      if (entries.delete(id)) tell();
    },
    /** The text the server hasn't confirmed yet. */
    get: (id: string): Typed | undefined => entries.get(id)?.draft,
    state: (id: string): "saving" | "failed" | null => {
      const entry = entries.get(id);
      return entry ? (entry.failed ? "failed" : "saving") : null;
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}

/** The email as the server has it, with text it hasn't confirmed yet in place of its older copy. */
export function withTyped<T extends { status: string; draft: string | null; draft_sources: string[]; has_draft: boolean }>(email: T, typed: Typed | undefined): T {
  // What was sent wins over what was typed.
  if (!typed || email.status === "sent") return email;
  return { ...email, draft: typed.text, draft_sources: typed.sources, has_draft: Boolean(typed.text) };
}

/** The server's label for a reply it wrote by itself because the AI failed. See NO_AI_SOURCE in api/app/services/inbox.py. */
export const NO_AI_SOURCE = "Fixed wording, AI didn't answer";

/* The server's fixed replies. See _plain_draft in api/app/services/inbox.py. */
const TEMPLATES = {
  general: "Thanks for reaching out\\. I'm on it and will get back to you shortly\\.",
  fix: "Thanks for reporting this\\. We found the cause and have a fix ready\\. I'll write again as soon as it's live\\.",
  live: "The fix for this is live now\\. Could you try it again and tell me if anything is still off\\?",
  numbers: "Here (?:are today's numbers|are our numbers as of [^:\\n]+): .+\\. Happy to go deeper on any of it\\.",
};

export type Template = keyof typeof TEMPLATES;

/** Which fixed reply a text is, word for word. Null once the founder changed anything. */
export function templateOf(text: string): Template | null {
  const kinds = Object.keys(TEMPLATES) as Template[];
  return kinds.find((kind) => new RegExp(`^Hi [^\\n]*,\\n\\n${TEMPLATES[kind]}\\n\\nBest,\\n?[^\\n]*$`).test(text)) ?? null;
}

const LABEL: Record<Template, string> = {
  general: "Template, not written for this email",
  fix: "Template. Check that it's true before you send",
  live: "Template. Check that it's true before you send",
  numbers: "Fixed wording, your own numbers",
};

/** The labels above a reply: where its facts came from, and whether a template wrote it. */
export function draftLabels(text: string, sources: string[]): string[] {
  const kind = templateOf(text);
  // The server's own label already says it is fixed wording. Only a claim about a fix needs more.
  if (!kind || (sources.includes(NO_AI_SOURCE) && kind !== "fix" && kind !== "live")) return sources;
  return [...sources, LABEL[kind]];
}

/** What a reworded reply still rests on. A request in the founder's own words can change any fact in it. */
export function sourcesAfter(how: "shorter" | "warmer" | "custom", sources: string[]): string[] {
  return how === "custom" ? [] : sources.filter((s) => s !== NO_AI_SOURCE);
}

/** After the name of what went out, when only the server's note of it is missing. */
export const NOT_SAVED = "went out, but FundaOS couldn't write that down.";

/** The answer got lost on the way, or was an error of the server's own, so the reply may well have gone out. */
export const mayHaveGone = (error: Error & { status?: number; code?: string }) => ["unknown", "lost"].includes(doubtOf(error));

/** What to say when a reply didn't go out, or may have. */
export function sendProblem(error: Error & { status?: number; code?: string; provider?: string }, name: string): string {
  if (doubtOf(error) === "not_saved") return `Your reply to ${name} ${NOT_SAVED}`;
  if (error.code !== "offline" && mayHaveGone(error)) return `Your reply to ${name} may have been sent. Look in Sent in Gmail before you try again.`;
  // A server that was never reached looks the same as one whose answer got lost.
  if (error.code === "offline") return `The connection dropped, so your reply to ${name} may not have gone out. The text is kept. Look in Sent before you send it again.`;
  return `Your reply to ${name} wasn't sent. ${problemText(error).replace(/^Not sent\. /, "")}`;
}
