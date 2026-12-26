/*
 * What each screen last showed, kept in memory, so going back to a screen shows it at once
 * and refreshes it behind the scenes. Nothing here is written to disk.
 */

type Entry = { value: unknown; at: number; when: number };

const entries = new Map<string, Entry>();
const loading = new Map<string, Promise<unknown>>();
const listeners = new Map<string, Set<() => void>>();
let clock = 0;
let epoch = 0;

export function peek<T>(key: string): T | null {
  return (entries.get(key)?.value as T | undefined) ?? null;
}

function set(key: string, value: unknown, at: number) {
  entries.set(key, { value, at, when: Date.now() });
  listeners.get(key)?.forEach((fn) => fn());
}

/** Whether this arrived less than `ms` ago. */
export const isFresh = (key: string, ms: number) => Date.now() - (entries.get(key)?.when ?? -Infinity) < ms;

/** Stores a change made here. Answers to requests that started before it are ignored. */
export function put<T>(key: string, value: T) {
  set(key, value, ++clock);
}

export function subscribe(key: string, fn: () => void): () => void {
  const fns = listeners.get(key) ?? new Set();
  listeners.set(key, fns.add(fn));
  return () => void fns.delete(fn);
}

/** Fetches and stores a value. Callers asking for the same thing share one request, unless they need it `fresh`. */
export function load<T>(key: string, fn: () => Promise<T>, fresh = false): Promise<T> {
  const running = loading.get(key) as Promise<T> | undefined;
  if (running && !fresh) return running;
  const started = ++clock;
  const from = epoch;
  const request = fn()
    .then((value) => {
      // A slow, older answer must not undo a newer one, or bring back an email that was just sent.
      if (from === epoch && started > (entries.get(key)?.at ?? 0)) set(key, value, started);
      return value;
    })
    .finally(() => {
      if (loading.get(key) === request) loading.delete(key);
    });
  loading.set(key, request);
  return request;
}

/** Forgets everything, for when the account or its settings change. */
export function clear() {
  epoch++;
  entries.clear();
  loading.clear();
  listeners.forEach((fns) => fns.forEach((fn) => fn()));
}

/** When this arrived, or null when it isn't here. */
export const arrived = (key: string): number | null => entries.get(key)?.when ?? null;
