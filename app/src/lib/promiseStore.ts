import { useSyncExternalStore } from "react";
import { api, type HomePromise } from "./api";
import * as cache from "./cache";
import { withOwn } from "./claims";
import { keepEmail, peekEmail } from "./inbox";
import { dismiss, notify } from "./notices";
import { nameOf } from "./promises";

/* The customers who wait to hear about their problem, as the server keeps them. Every screen reads the same list. */

const KEY = "promises";

export const peekPromises = () => cache.peek<HomePromise[]>(KEY);
const subscribe = (fn: () => void) => cache.subscribe(KEY, fn);
export const usePromises = (): HomePromise[] | null => useSyncExternalStore(subscribe, peekPromises);

/** Every answer about promises is the whole list, so the newest one asked for wins. */
async function put(ask: () => Promise<{ promises: HomePromise[] }>, fresh = true): Promise<HomePromise[]> {
  const before = peekPromises() ?? [];
  await cache.load(KEY, async () => (await ask()).promises.map(withOwn), fresh);
  const now = peekPromises() ?? [];
  // An email that is open shows what was decided on Home, or in the terminal beside it.
  for (const id of new Set([...before, ...now].map((p) => p.email.id))) {
    const email = peekEmail(id);
    if (!email) continue;
    const { email: _, email_ids: __, ...mine } = now.find((p) => p.email.id === id && !p.told_at) ?? ({} as Partial<HomePromise>);
    const promise = mine.id === undefined ? null : ({ ...mine, draft: email.promise?.id === mine.id ? email.promise.draft : mine.draft } as HomePromise);
    if (JSON.stringify(promise) !== JSON.stringify(email.promise ?? null)) keepEmail({ ...email, promise });
  }
  return now;
}

export const loadPromises = (fresh = false) => put(() => api.promises(), fresh);

export const sendFixNews = (...news: Parameters<typeof api.fixNews>) => put(() => api.fixNews(...news));

/** A merged pull request can only ship a fix that has commits. */
export async function checkMerges() {
  if (peekPromises()?.some((p) => p.ready_at && p.commits.length && !p.shipped_at && !p.told_at)) await put(() => api.checkMerges());
}

const change = (id: number, patch: Parameters<typeof api.patchPromise>[1]) => put(() => api.patchPromise(id, patch));

export const sawTold = (id: number) => change(id, { seen: true });

/** Moving on to the next step settles the last one, and its notice would lie over the reply. */
export const dismissDecision = (p: { id: number }) => dismiss(`promise:${p.id}`);

/** Something the founder decided about a customer, with a way back. */
async function decide(p: { id: number }, text: string, patch: Parameters<typeof api.patchPromise>[1], onUndo?: () => void) {
  const key = `promise:${p.id}`;
  const failed = (e: unknown) => notify({ key, text: (e as Error).message, tone: "bad" });
  const [field, value] = Object.entries(patch)[0];
  try {
    await change(p.id, patch);
    notify({ key, text, tone: "good", undo: { run: () => (onUndo?.(), void change(p.id, { [field]: !value }).catch(failed)) } });
  } catch (e) {
    failed(e);
  }
}

export function markShipped(p: { id: number }, shipped = true) {
  dismissDecision(p);
  return decide(p, shipped ? "Marked as shipped" : "Not shipped yet", { shipped });
}

/** The founder says it works. `parts` is what they said the fix is, when this computer has it. */
export function markFixed(p: { id: number }, parts: { commits?: string[]; files?: number } = {}, onUndo?: () => void) {
  dismissDecision(p);
  return decide(p, "Marked as fixed", { fixed: true, ...parts }, onUndo);
}

/** The same, for a fix they said it about before. */
export const stillFixed = (p: { id: number }) => change(p.id, { fixed: true });

export const drop = (p: { id: number }, email: Parameters<typeof nameOf>[0]) => decide(p, `${nameOf(email)} dropped`, { dropped: true });
