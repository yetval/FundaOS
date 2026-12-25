import { useSyncExternalStore } from "react";

/* Dark or light. Settings and ⌘K both change it, so it is kept in one place. public/theme.js sets it when the app opens. */

const listeners = new Set<() => void>();

export const isDark = () => document.documentElement.classList.contains("dark");

/** The title bar and what is behind the page are the desktop part's, see src-tauri/src/window.rs. */
function tellWindow() {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  void import("@tauri-apps/api/core").then(({ invoke }) => invoke("window_theme", { dark: isDark() })).catch(() => undefined);
}
tellWindow(); // the page's own choice counts, also when the window opened by an older one

export function setDark(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  localStorage.setItem("fundaos.theme", dark ? "dark" : "light");
  tellWindow();
  listeners.forEach((fn) => fn());
}

export function useDark(): boolean {
  return useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, isDark);
}
