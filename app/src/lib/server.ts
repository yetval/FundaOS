/*
 * Which FundaOS server the app talks to: the one that comes with the app and runs on this computer,
 * or one at an address the founder typed in (or that was built in).
 */

import { cleanAddress, isServer, savedAddress } from "./address.ts";
import { startError, type StartError } from "./startError.ts";

const API_URL_KEY = "fundaos.apiUrl";

export type LocalMode = "demo" | "company";
export type ServerKey =
  | "ANTHROPIC_API_KEY"
  | "STRIPE_API_KEY"
  | "MERCURY_API_TOKEN"
  | "GITHUB_TOKEN"
  | "GMAIL_ADDRESS"
  | "GMAIL_APP_PASSWORD"
  | "CALENDAR_ICS_URL";

/** Who signed in on this computer. Each account keeps its company in a folder of its own. */
export interface Account {
  id: string;
  email: string;
  name: string;
}

export interface LocalServer {
  /** False in a browser, and in a build that doesn't include the server. */
  available: boolean;
  mode: LocalMode | null;
  url: string | null;
  token: string | null;
  keys: ServerKey[];
  account: Account | null;
  /** Signing in with Google is set up in this copy. */
  google: boolean;
}

let local: LocalServer = { available: false, mode: null, url: null, token: null, keys: [], account: null, google: false };

const builtIn = () => import.meta.env?.VITE_API_URL || "";
const saved = () => savedAddress(localStorage.getItem(API_URL_KEY));

async function call(command: string, args: Record<string, unknown> = {}): Promise<LocalServer> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    local = await invoke<LocalServer>(command, args);
  } catch (e) {
    throw startError(e);
  }
  return local;
}

export const localServer = () => local;

/** True when requests go to the server on this computer. */
export const usingLocal = () => Boolean(local.url) && !saved();

export function apiUrl(): string {
  return (saved() || local.url || builtIn() || "http://localhost:8000").replace(/\/$/, "");
}

/** Stays the same between starts. The address of the server on this computer doesn't. */
export const serverName = () => (usingLocal() ? `local-${local.mode}${local.account ? `-${local.account.id}` : ""}` : apiUrl());

/** Where posts being written are kept. The demo and each account have their own, because everyone here has the same id. */
export const deskKey = (id: string) => `fundaos.media.${usingLocal() && serverName() !== "local-company" ? `${serverName()}.` : ""}${id}`;


/**
 * Finds the server when the app opens. False means the founder hasn't chosen one yet.
 * An address that was saved or built in always wins. `again` is the founder asking for another try after it stopped too often.
 */
export async function findServer(again = false): Promise<boolean> {
  if (!("__TAURI_INTERNALS__" in window) || builtIn()) return true;
  if (saved()) {
    await call("local_server", { start: false }).catch(() => undefined);
    return true;
  }
  setStuck(null);
  const { available, mode } = await call("local_server", { start: true, again });
  return !available || Boolean(mode);
}

/** Uses the server on this computer, for whoever is signed in here. `account` opens the company of who signed in, `fresh` starts the sample company over. */
export async function openLocal(mode: LocalMode, { fresh = false, account = null }: { fresh?: boolean; account?: Account | null } = {}) {
  await call("local_server_choose", { mode, fresh, account });
  localStorage.removeItem(API_URL_KEY);
}

/** Starts a server only to sign in with. The next start doesn't know about it. */
export const openForSignIn = () => call("local_server_choose", { mode: "demo", fresh: false, account: null, remember: false });

/** Back to the first screen. Nothing is deleted. */
export async function leave() {
  await call("local_server_choose", { mode: null, fresh: false, account: null });
  localStorage.removeItem(API_URL_KEY);
  window.location.hash = "#/";
  window.location.reload();
}

/** The app starts its own server when it opens, instead of going to one at an address. */
export const startsHere = () => "__TAURI_INTERNALS__" in window && !builtIn() && !saved();

/** Whether the sample company can run here, without an account or a server somewhere. */
export async function hasLocal(): Promise<boolean> {
  if (!("__TAURI_INTERNALS__" in window)) return false;
  return call("local_server", { start: false }).then((s) => s.available, () => false);
}

/** Uses the server at an address someone typed, and stops the one on this computer. An address where no FundaOS server answers changes nothing. */
export async function openRemote(typed: string) {
  const url = cleanAddress(typed);
  if (!(await isServer(url, 10_000))) throw new Error(`No FundaOS server answers at ${url}. Check the address, and that the server is running and lets this app in (ALLOWED_ORIGINS).`);
  localStorage.setItem(API_URL_KEY, url);
  if (local.url) await call("local_server_choose", { mode: null, fresh: false, account: null });
}

/** Goes back to the first choice, after a server at another address didn't work out. */
export function forgetServer() {
  localStorage.removeItem(API_URL_KEY);
}

export async function saveKeys(values: Partial<Record<ServerKey, string>>) {
  await call("local_server_keys", { values });
}

/** Opens the last good copy of the company's data. The damaged file is kept beside it. */
export const openCopy = () => call("local_server_restore");

/** Opens the folder with the founder's data in Finder or Explorer. */
export async function showFolder() {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("local_server_folder");
}

/** Why the server on this computer isn't started again by itself any more. Null while there is nothing to say. */
let stuck: StartError | null = null;
const listeners = new Set<() => void>();
function setStuck(now: StartError | null) {
  if (now === stuck || now?.message === stuck?.message) return;
  stuck = now;
  listeners.forEach((fn) => fn());
}
export const stuckNow = () => stuck;
export function onStuck(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

let reviving = false;

/** Starts the server on this computer again if it stopped. The app keeps asking, and carries on when it answers. */
export function revive() {
  if (!usingLocal() || reviving) return;
  reviving = true;
  void call("local_server", { start: true })
    .then(() => setStuck(null), setStuck)
    .finally(() => {
      reviving = false;
    });
}
