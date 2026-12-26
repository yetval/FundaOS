import { useCallback, useSyncExternalStore } from "react";
import { api, type EmailFull, type EmailSummary, type Lane, type SideView, type Synced } from "./api";
import * as cache from "./cache";
import { withOwn } from "./claims";
import { createDrafts, withTyped, type Typed } from "./drafts";
import { place } from "./place";
import { createReplaced } from "./replaced";

/* The lists of mail, shared by the top bar, the Home panel and the Inbox. "open" is what still needs the founder. */

type View = "open" | SideView;
export type Place = Lane | SideView;

const VIEWS: View[] = ["open", "snoozed", "sent", "done"];
const listKey = (view: View) => (view === "open" ? "inbox" : `inbox:${view}`);
const emailKey = (id: string) => `email:${id}`;
const list = (view: View) => cache.peek<EmailSummary[]>(listKey(view));

/* One subscriber per list, since a new function on every render would subscribe again each time. */
const subscribers = Object.fromEntries(VIEWS.map((v) => [v, (fn: () => void) => cache.subscribe(listKey(v), fn)])) as Record<
  View,
  (fn: () => void) => () => void
>;

export function useMail(view: View): EmailSummary[] | null {
  return useSyncExternalStore(subscribers[view], () => list(view));
}

export const useInbox = () => useMail("open");

/** Emails whose reply was just sent and can still be taken back. They are off the lists, and a list fetched meanwhile must not bring them back. */
const away = new Set<string>();
export const setAway = (id: string, on: boolean) => void (on ? away.add(id) : away.delete(id));

/** Changes on their way to the server. A list fetched before they land would bring back mail that was just handled. */
const changing = new Map<string, Promise<unknown>>();

export function loadMail(view: View, fresh = false) {
  restoreDrafts();
  return cache.load(
    listKey(view),
    async () => {
      await Promise.allSettled([...changing.values()]);
      const { emails } = await api.inbox(view);
      return view === "sent" ? emails : emails.filter((e) => !away.has(e.id));
    },
    fresh,
  );
}

export const loadInbox = (fresh = false) => loadMail("open", fresh);

/** Brings every list that has been shown up to date. */
export function refreshMail() {
  for (const view of VIEWS) if (list(view)) void loadMail(view, true).catch(() => undefined);
}

/** Fetches new mail, then the list. Two screens asking at once share one sync. */
export async function syncInbox() {
  await cache.load("inbox-sync", () => api.syncInbox());
  await loadInbox(true);
}

const onSync = (fn: () => void) => cache.subscribe("inbox-sync", fn);
/** The days whose mail was left out by the last sync. */
export const useMailGap = () => useSyncExternalStore(onSync, () => cache.peek<Synced>("inbox-sync")?.gap ?? null);

/** Where an email is found. */
export function placeOf(e: EmailSummary): Place {
  if (e.status === "sent") return "sent";
  if (e.status === "archived") return "done";
  return e.snoozed ? "snoozed" : (e.lane ?? "reply");
}

/** Takes an email off the lists it is in, and returns a way to put it back where it was. */
export function takeOut(id: string): () => void {
  const undo = VIEWS.map((view) => {
    const before = list(view) ?? [];
    const at = before.findIndex((e) => e.id === id);
    if (at < 0) return () => undefined;
    cache.put(listKey(view), before.filter((e) => e.id !== id));
    return () => {
      const now = list(view) ?? [];
      if (!now.some((e) => e.id === id)) cache.put(listKey(view), [...now.slice(0, at), before[at], ...now.slice(at)]);
    };
  });
  return () => undo.forEach((fn) => fn());
}

export type EmailChange = Partial<Pick<EmailFull, "status" | "snoozed_until">>;

/** Marks an email done, snoozes it or brings it back. Changes to one email reach the server in the order they were made. */
export async function changeEmail(id: string, change: EmailChange): Promise<void> {
  const before = changing.get(id) ?? Promise.resolve();
  const request = before.catch(() => undefined).then(() => api.patchEmail(id, change));
  changing.set(id, request);
  try {
    const { status, snoozed_until, snoozed, lane, reason, summary } = await request;
    const kept = peekEmail(id);
    if (kept) cache.put(emailKey(id), { ...kept, status, snoozed_until, snoozed, lane, reason, summary });
  } finally {
    if (changing.get(id) === request) changing.delete(id);
    refreshMail();
  }
}

export const peekEmail = (id: string) => cache.peek<EmailFull>(emailKey(id));

/** An open email as it is kept, for what changes about it elsewhere. */
export const useKept = (id: string): EmailFull | null =>
  useSyncExternalStore(useCallback((fn) => cache.subscribe(emailKey(id), fn), [id]), () => peekEmail(id));

/** Keeps an open email, with what was typed in its reply, for the next time it is opened. */
export function keepEmail(email: EmailFull) {
  cache.put(emailKey(email.id), email);
  const has_draft = Boolean(email.draft);
  const open = list("open");
  if (open?.some((e) => e.id === email.id && e.has_draft !== has_draft)) {
    cache.put(listKey("open"), open.map((e) => (e.id === email.id ? { ...e, has_draft } : e)));
  }
}

const FOLLOW_UP = "follow-up:";
const drafts = createDrafts(
  (key, { text, sources }) => {
    const change = { draft: text, draft_sources: sources };
    return key.startsWith(FOLLOW_UP) ? api.patchPromise(Number(key.slice(FOLLOW_UP.length)), change) : api.patchEmail(key, change);
  },
  { storage: localStorage, place },
);

/** What a new draft took the place of. */
export const replaced = createReplaced(localStorage, place);

/** Once the fix has shipped, what is written in an email is the news about it, and no longer the first reply. */
export const isFollowUp = (e: Pick<EmailFull, "promise">) => Boolean(e.promise?.shipped_at);

/** Where the text being written in an email is saved. */
export const replyKey = (e: Pick<EmailFull, "id" | "promise">) => (isFollowUp(e) ? `${FOLLOW_UP}${e.promise!.id}` : e.id);

/** What isn't settled about the reply that is written there now. */
export const markOf = (e: Pick<EmailFull, "send" | "promise">) => (isFollowUp(e) ? e.promise!.send : e.send) ?? null;

/** The text being written in an email. A follow-up starts from the reply that never went out, when there is one. */
export function replyIn(e: EmailFull): Typed {
  if (isFollowUp(e) && e.promise!.draft !== null) return { text: e.promise!.draft, sources: e.promise!.draft_sources };
  if (isFollowUp(e) && e.status === "sent") return { text: "", sources: [] };
  return { text: e.draft ?? "", sources: e.draft_sources };
}

export function withReply(e: EmailFull, { text, sources }: Typed): EmailFull {
  return isFollowUp(e) ? { ...e, promise: { ...e.promise!, draft: text, draft_sources: sources } } : { ...e, draft: text, draft_sources: sources };
}

/** Replies the app closed on before the server had them. Once for each account that is opened. */
let restoredFor: string | null = null;
function restoreDrafts() {
  if (restoredFor === place()) return;
  restoredFor = place();
  drafts.restore();
}

/** Saves a typed reply on the server. It is kept and tried again until that worked. */
export const saveDraft = (id: string, draft: Typed) => drafts.save(id, draft);

/** For a reply that was sent or replaced: what was typed before must not be saved over it. */
export const dropDraft = (id: string) => drafts.drop(id);

/** The boxes that are open to write in. What was typed there a moment ago isn't saved yet. */
const boxes = new Set<() => void>();
export function writesIn(keep: () => void) {
  boxes.add(keep);
  return () => void boxes.delete(keep);
}
/** Saves what is being typed now, for what needs the newest text. */
export const keepTyped = () => boxes.forEach((keep) => keep());

/** Waits for a reply that is being saved, whether or not that works. */
export const settleDraft = (id: string) => drafts.flush(id).catch(() => undefined);

/** Replies the server hasn't confirmed go out again, for when it is back. */
export const retryDrafts = () => drafts.retryAll();

/** Whether a reply is still on its way to the server, or couldn't be saved so far. Null when the server has it. */
export const useDraftState = (id: string) => useSyncExternalStore(drafts.subscribe, () => drafts.state(id));

async function read(id: string): Promise<EmailFull> {
  const got = await api.email(id);
  const email = { ...got, promise: withOwn(got.promise) };
  if (email.status === "sent") drafts.drop(id);
  const own = withTyped(email, drafts.get(id));
  const followUp = isFollowUp(own) && drafts.get(replyKey(own));
  return followUp ? withReply(own, followUp) : own;
}

/** Fetches an email, after any change still being saved, so the answer is never older than the screen. */
export async function fetchEmail(id: string): Promise<EmailFull> {
  const kept = peekEmail(id);
  await Promise.allSettled([drafts.flush(id), kept && drafts.flush(replyKey(kept)), changing.get(id)]);
  return read(id);
}

/** Fetches an email before it is opened, so opening it is instant. */
export function warmEmail(id: string) {
  if (!peekEmail(id)) void cache.load(emailKey(id), () => read(id)).catch(() => undefined);
}
