/*
 * How large everything is, for the desktop app: ⌘+ ⌘- and ⌘0, and the same in the View menu. It is kept on this computer,
 * so someone who needs larger text sets it once. Apart from React, so it also works when a screen has failed.
 */

export const LEVELS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
export type Step = "in" | "out" | "reset";
const KEY = "fundaos.zoom";

/** The level after a step. It stops at the ends. */
export function stepped(now: number, step: Step): number {
  if (step === "reset") return 1;
  return (step === "in" ? LEVELS.find((l) => l > now + 0.001) : LEVELS.filter((l) => l < now - 0.001).at(-1)) ?? now;
}

/** What was kept, or the usual size when that is nothing or no level of ours. */
export const kept = (saved: string | null): number => LEVELS.find((l) => String(l) === saved) ?? 1;

/** Which step a key asks for. Plus is Shift and = on many keyboards, and a key of its own on others. */
export function stepOf(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">, mac: boolean): Step | null {
  if (e.altKey || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null;
  return e.key === "=" || e.key === "+" ? "in" : e.key === "-" || e.key === "_" ? "out" : e.key === "0" ? "reset" : null;
}

if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
  void Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/webview")]).then(([{ listen }, { getCurrentWebview }]) => {
    let now = kept(localStorage.getItem(KEY));
    const show = (level: number) => {
      now = level;
      localStorage.setItem(KEY, String(level));
      void getCurrentWebview().setZoom(level).catch(() => undefined);
    };
    if (now !== 1) show(now);
    const mac = /Mac/i.test(navigator.platform || navigator.userAgent);
    window.addEventListener(
      "keydown",
      (e) => {
        const step = stepOf(e, mac);
        if (!step) return;
        // The menu has the same keys. It only gets the ones the page leaves alone, so none counts twice.
        e.preventDefault();
        e.stopImmediatePropagation();
        show(stepped(now, step));
      },
      true,
    );
    void listen<Step>("zoom", (e) => show(stepped(now, e.payload)));
  });
}
