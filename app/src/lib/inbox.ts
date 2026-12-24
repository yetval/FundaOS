import { useSyncExternalStore } from "react";
import { api, type EmailFull, type EmailSummary, type Lane, type SideView } from "./api";
import { signedInAs } from "./auth";
import * as cache from "./cache";
import { createDrafts, withTyped, type Typed } from "./drafts";
import { serverName } from "./server";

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

/** Changes on their way to the server. A list fetched before they land would bring back mail that was just handled. */
const changing = new Map<string, Promise<unknown>>();

export function loadMail(view: View, fresh = false) {
  restoreDrafts();
  return cache.load(
    listKey(view),
    async () => {
      await Promise.allSettled([...changing.values()]);
      return (await api.inbox(view)).emails;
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
    const { status, snoozed_until, snoozed } = await request;
    const kept = peekEmail(id);
    if (kept) cache.put(emailKey(id), { ...kept, status, snoozed_until, snoozed });
  } finally {
    if (changing.get(id) === request) changing.delete(id);
    refreshMail();
  }
}

export const peekEmail = (id: string) => cache.peek<EmailFull>(emailKey(id));

/** Keeps an open email, with what was typed in its reply, for the next time it is opened. */
export function keepEmail(email: EmailFull) {
  cache.put(emailKey(email.id), email);
  const has_draft = Boolean(email.draft);
  const open = list("open");
  if (open?.some((e) => e.id === email.id && e.has_draft !== has_draft)) {
    cache.put(listKey("open"), open.map((e) => (e.id === email.id ? { ...e, has_draft } : e)));
  }
}

const place = () => `${serverName()}:${signedInAs()}`;
const drafts = createDrafts((id, { text, sources }) => api.patchEmail(id, { draft: text, draft_sources: sources }), { storage: localStorage, place });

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

/** Waits for a reply that is being saved, whether or not that works. */
export const settleDraft = (id: string) => drafts.flush(id).catch(() => undefined);

/** Replies the server hasn't confirmed go out again, for when it is back. */
export const retryDrafts = () => drafts.retryAll();

/** Whether a reply is still on its way to the server, or couldn't be saved so far. Null when the server has it. */
export const useDraftState = (id: string) => useSyncExternalStore(drafts.subscribe, () => drafts.state(id));

async function read(id: string): Promise<EmailFull> {
  const email = await api.email(id);
  if (email.status === "sent") drafts.drop(id);
  return withTyped(email, drafts.get(id));
}

/** Fetches an email, after any change still being saved, so the answer is never older than the screen. */
export async function fetchEmail(id: string): Promise<EmailFull> {
  await Promise.allSettled([drafts.flush(id), changing.get(id)]);
  return read(id);
}

/** Fetches an email before it is opened, so opening it is instant. */
export function warmEmail(id: string) {
  if (!peekEmail(id)) void cache.load(emailKey(id), () => read(id)).catch(() => undefined);
}
