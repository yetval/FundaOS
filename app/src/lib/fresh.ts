import { useEffect, useSyncExternalStore, type RefObject } from "react";
import { api, type EmailSummary, type Issues } from "./api";
import * as cache from "./cache";
import { due, MINUTES } from "./stale";

/*
 * Keeps what is on screen up to date while the app stays open: after a while, on coming back to the window, on a new
 * day, and when mail came in or was handled. One request at a time, and none while nobody can see the window.
 */

const TICK_MS = 60_000;
const APART_MS = 600;

interface Reader {
  /** Again, with the error in the card when it fails. */
  loud: (fresh: boolean) => Promise<unknown>;
  /** Again, and what is there stays when it fails. */
  quiet: () => Promise<unknown>;
}

const readers = new Map<string, Set<Reader>>();
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

let going = false;
async function refresh(back: boolean) {
  if (going || document.hidden) return;
  going = true;
  try {
    for (const { key, otherDay } of due([...readers.keys()], cache.arrived, Date.now(), back)) {
      if (document.hidden) return;
      const [first, ...others] = readers.get(key) ?? [];
      if (!first) continue;
      // Yesterday's meetings must not stand there as today's, so a failure shows. The others share the request.
      if (otherDay) [first.loud(true), ...others.map((r) => r.loud(false))].forEach((p) => void p.catch(() => undefined));
      else void first.quiet().catch(() => undefined);
      await pause(APART_MS);
    }
  } finally {
    going = false;
  }
}

// ---- The date ----

let today = new Date().toDateString();
const days = new Set<() => void>();
function lookAtDate() {
  const now = new Date().toDateString();
  if (now === today) return;
  today = now;
  days.forEach((fn) => fn());
}
const onDay = (fn: () => void) => {
  days.add(fn);
  return () => void days.delete(fn);
};
/** Draws a screen again when the date changes. */
export const useToday = () => useSyncExternalStore(onDay, () => today);

// ---- What follows from mail ----

const mailNow = () => cache.peek<EmailSummary[]>("inbox")?.map((e) => `${e.id} ${e.lane}`).join("\n") ?? null;
let mail = mailNow();
let soon: ReturnType<typeof setTimeout> | undefined;

/** Reports and leads are read from the mail. GitHub isn't asked again for that. */
function followMail() {
  const now = mailNow();
  if (now === null || now === mail) return;
  mail = now;
  clearTimeout(soon);
  soon = setTimeout(() => {
    const [leads] = readers.get("leads") ?? [];
    if (leads) void leads.quiet().catch(() => undefined);
    const had = cache.peek<Issues>("issues");
    if (had && readers.has("issues")) void cache.load("issues", async () => ({ ...(await api.issues(false)), github: cache.peek<Issues>("issues")?.github ?? had.github }), true).catch(() => undefined);
  }, 400);
}

let started = false;
function start() {
  if (started) return;
  started = true;
  const look = (back: boolean) => {
    if (document.hidden) return;
    lookAtDate();
    void refresh(back);
  };
  window.setInterval(() => look(false), TICK_MS);
  window.addEventListener("focus", () => look(true));
  document.addEventListener("visibilitychange", () => look(true));
  cache.subscribe("inbox", followMail);
}

/** For useAsync: what a card shows is asked for again in time. */
export function useFresh<T>(key: string, run: (fresh: boolean) => Promise<T | null>, fn: RefObject<() => Promise<T>>) {
  useEffect(() => {
    if (!MINUTES[key]) return;
    start();
    const reader: Reader = { loud: run, quiet: () => cache.load(key, () => fn.current(), true) };
    const here = readers.get(key) ?? new Set();
    readers.set(key, here.add(reader));
    return () => {
      here.delete(reader);
      if (!here.size && readers.get(key) === here) readers.delete(key);
    };
  }, [key, run, fn]);
}
