import { useSyncExternalStore } from "react";

/* Two choices for keyboards and screen readers. Kept on this computer, since they go with the person at it. */

type Choice = "singleKeys" | "screenReader";
const USUAL: Record<Choice, boolean> = { singleKeys: true, screenReader: false };
const listeners = new Set<() => void>();

export const isOn = (choice: Choice): boolean => {
  const kept = localStorage.getItem(`fundaos.${choice}`);
  return kept === null ? USUAL[choice] : kept === "on";
};

export function turn(choice: Choice, on: boolean) {
  localStorage.setItem(`fundaos.${choice}`, on ? "on" : "off");
  listeners.forEach((fn) => fn());
}

export function onChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export const useChoice = (choice: Choice) => useSyncExternalStore(onChange, () => isOn(choice));

/** Whether a key alone is a shortcut now. The arrows, Escape and the like always are, they can't be typed or dictated by accident. */
export const isShortcut = (key: string) => key.length > 1 || isOn("singleKeys");
