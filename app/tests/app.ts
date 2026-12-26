import { registerHooks } from "node:module";

/*
 * Lets a test load parts of the app that import each other without an ending, which Vite finds and Node doesn't. What
 * can't run here gets a stand-in: `standIns` has the source to use instead, by the end of the file's path.
 */

const AUTH = `export const signedInAs = () => globalThis.signedIn ?? ""; export const getToken = async () => "token"; export const devToken = () => "token";`;

export function loadsTheApp(standIns: Record<string, string> = {}) {
  const instead = { "/src/lib/auth.tsx": AUTH, ...standIns };
  registerHooks({
    resolve(specifier, context, next) {
      if (!specifier.startsWith(".") || /\.\w+$/.test(specifier)) return next(specifier, context);
      try {
        return next(`${specifier}.ts`, context);
      } catch {
        return next(`${specifier}.tsx`, context);
      }
    },
    load(url, context, next) {
      const found = Object.entries(instead).find(([end]) => url.endsWith(end));
      return found ? { format: "module", source: found[1], shortCircuit: true } : next(url, context);
    },
  });
}

/** The browser's storage, and the little of the window that the app looks at when it is loaded. */
export function pretendsToBeADesktop(invoke: (command: string, args: Record<string, unknown>) => unknown) {
  const kept = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  };
  const window = { __TAURI_INTERNALS__: { invoke: async (command: string, args: Record<string, unknown>) => invoke(command, args) }, setInterval: () => 0, addEventListener() {} };
  Object.assign(globalThis, { localStorage, window, document: { hidden: false } });
  return kept;
}
