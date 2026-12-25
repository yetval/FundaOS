import { useSyncExternalStore } from "react";

/* Dark or light. Settings and ⌘K both change it, so it is kept in one place. public/theme.js sets it when the app opens. */

const listeners = new Set<() => void>();

export const isDark = () => document.documentElement.classList.contains("dark");

export function setDark(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  localStorage.setItem("fundaos.theme", dark ? "dark" : "light");
  listeners.forEach((fn) => fn());
}

export function useDark(): boolean {
  return useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, isDark);
}
