import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/*
 * Where the founder was on each screen: the lane, the open email, what was searched, how far they had scrolled. Kept while
 * the app is open, so coming back to a screen is coming back to the same place. What is typed in a reply, a post or the
 * company's details isn't in here. That is kept and saved where it is written. A key that was pasted and not saved yet is,
 * because it must not be written down anywhere.
 */

const kept = new Map<string, unknown>();

export const recall = <T>(key: string, otherwise: T): T => (kept.has(key) ? (kept.get(key) as T) : otherwise);
export const keep = (key: string, value: unknown) => void kept.set(key, value);

/** Another role or account starts everywhere at the beginning. */
export const forgetPlaces = () => kept.clear();

/** State that is still there the next time the screen opens. `first` may turn down what was kept. */
export function useKeptState<T>(key: string, otherwise: T, first: (was: T) => T = (was) => was): [T, Dispatch<SetStateAction<T>>] {
  const [value, set] = useState<T>(() => first(recall(key, otherwise)));
  useEffect(() => keep(key, value), [key, value]);
  return [value, set];
}

/** How far down a screen starts. An address that asks for something, such as a card or a part of Settings, decides for itself. */
export const startAt = (path: string, search: string): number => (search ? 0 : recall(`scroll:${path}`, 0));

/**
 * Scrolls to where a screen was. Its cards may need a moment to be there, so it tries for up to half a second, and stops
 * as soon as the founder scrolls. Returns a way to stop it.
 */
export function returnTo(el: HTMLElement, top: number, done: () => void = () => undefined): () => void {
  el.scrollTop = top;
  let tries = 30;
  let frame = 0;
  const events = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
  const stop = () => {
    cancelAnimationFrame(frame);
    events.forEach((e) => window.removeEventListener(e, stop, true));
    done();
  };
  const step = () => {
    if (Math.abs(el.scrollTop - top) <= 1 || !tries--) return stop();
    el.scrollTop = top;
    frame = requestAnimationFrame(step);
  };
  events.forEach((e) => window.addEventListener(e, stop, true));
  frame = requestAnimationFrame(step);
  return stop;
}
