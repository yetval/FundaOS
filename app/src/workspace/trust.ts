import { apiUrl, usingLocal } from "../lib/server.ts";

/*
 * Boards come from the server, and a terminal card on one can hold a command that runs when the board opens.
 * A server on this computer is the founder's own. Any other could put a command there that they never saw,
 * so what it sends only runs after they said yes, once each time the app is open.
 */

/** Whether an address is this computer. */
export function isLoopback(url: string): boolean {
  try {
    return /^(localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

const started = new Set<string>();
const key = (panelId: string, command = "", cwd = "") => JSON.stringify([panelId, command.trim(), cwd.trim()]);

/** The founder started this here, so it may start again until the app closes. */
export const allow = (panelId: string, command?: string, cwd?: string) => void started.add(key(panelId, command, cwd));

/** Whether this may run without asking. Any change to it, or the same on another card, is something new. */
export const mayRun = (panelId: string, command?: string, cwd?: string) => !command?.trim() || usingLocal() || isLoopback(apiUrl()) || started.has(key(panelId, command, cwd));

/** The command with everything that could hide a part of it written out. */
export const plainly = (command: string) => command.replace(/[^\P{C}\n]|[\u2028\u2029]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
