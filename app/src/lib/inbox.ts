import { useSyncExternalStore } from "react";
import { api, type EmailFull, type EmailSummary } from "./api";
import * as cache from "./cache";

/* One list of open emails, shared by the top bar, the Home panel and the Inbox. */

const KEY = "inbox";
const emailKey = (id: string) => `email:${id}`;

const subscribe = (fn: () => void) => cache.subscribe(KEY, fn);
const current = () => cache.peek<EmailSummary[]>(KEY);

export function useInbox(): EmailSummary[] | null {
  return useSyncExternalStore(subscribe, current);
}

export const loadInbox = (fresh = false) => cache.load(KEY, () => api.inbox().then((r) => r.emails), fresh);

/** Fetches new mail, then the list. Two screens asking at once share one sync. */
export async function syncInbox() {
  await cache.load("inbox-sync", () => api.syncInbox());
  await loadInbox(true);
}

/** Takes an email off the list, and returns a way to put it back where it was. */
export function takeOut(id: string): () => void {
  const list = current() ?? [];
  const at = list.findIndex((e) => e.id === id);
  if (at < 0) return () => undefined;
  cache.put(KEY, list.filter((e) => e.id !== id));
  return () => {
    const now = current() ?? [];
    if (!now.some((e) => e.id === id)) cache.put(KEY, [...now.slice(0, at), list[at], ...now.slice(at)]);
  };
}

export const peekEmail = (id: string) => cache.peek<EmailFull>(emailKey(id));

/** Keeps an open email, with what was typed in its reply, for the next time it is opened. */
export function keepEmail(email: EmailFull) {
  cache.put(emailKey(email.id), email);
  const list = current();
  const has_draft = Boolean(email.draft);
  if (list?.some((e) => e.id === email.id && e.has_draft !== has_draft)) {
    cache.put(KEY, list.map((e) => (e.id === email.id ? { ...e, has_draft } : e)));
  }
}

const saving = new Map<string, Promise<unknown>>();

/** Saves a typed reply on the server. */
export function saveDraft(id: string, draft: string): Promise<unknown> {
  const request = api.patchEmail(id, { draft }).finally(() => {
    if (saving.get(id) === request) saving.delete(id);
  });
  saving.set(id, request);
  return request;
}

/** Fetches an email, after any reply still being saved, so the answer never has the old text. */
export async function fetchEmail(id: string): Promise<EmailFull> {
  await saving.get(id)?.catch(() => undefined);
  return api.email(id);
}

/** Fetches an email before it is opened, so opening it is instant. */
export function warmEmail(id: string) {
  if (!peekEmail(id)) void cache.load(emailKey(id), () => api.email(id)).catch(() => undefined);
}
