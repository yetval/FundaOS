import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { isOn, onChange } from "../lib/access";
import { agentsFor, onWindows } from "./agents";
import { isDesktop } from "./catalog";

/*
 * Terminal sessions live outside React so a running CLI keeps going when you
 * switch to Inbox or another board and come back. A panel only borrows the view.
 *
 * The terminal itself is a large part of the app's code, so it is only read once a terminal is on screen.
 */

export type TerminalStatus = "idle" | "starting" | "running" | "exited" | "error";

export interface TerminalPreset {
  id: string;
  label: string;
  command: string;
}

const SHELL: TerminalPreset = { id: "shell", label: "Shell", command: "" };
const ALWAYS = ["claude", "codex", "antigravity"];

/** What a terminal can start: the three best-known agents, the ones that are installed or in the founder's stack, and a plain shell. */
export const presets = (stack: string[], programs: string[] = []): TerminalPreset[] => [
  ...agentsFor(onWindows()).filter((a) => ALWAYS.includes(a.id) || stack.includes(a.id) || programs.includes(a.program)).map((a) => ({ id: a.id, label: a.name, command: a.program })),
  SHELL,
];

/**
 * Whether what was open when the app closed may start by itself the next time. An agent or a shell waits to be told what to
 * do. A command of the founder's own could be a deploy, so it is only filled in.
 */
export const startsAgain = (config: { preset?: unknown; autostart?: unknown }) => Boolean(config.autostart) && config.preset !== "custom";

type PtyEvent = { event: "output"; data: string } | { event: "exit"; data: number | null };

interface View {
  term: Terminal;
  fit: FitAddon;
}

interface Session {
  /** Null until the terminal's code is here. */
  view: View | null;
  opening: Promise<View> | null;
  host: HTMLDivElement;
  ptyId: number | null;
  /** Counts the programs started here. What an earlier one still has to say is not about the one on screen. */
  run: number;
  status: TerminalStatus;
  error: string | null;
  listeners: Set<() => void>;
  resizeObserver: ResizeObserver | null;
}

const sessions = new Map<string, Session>();
onChange(() => sessions.forEach((s) => s.view && (s.view.term.options.screenReaderMode = isOn("screenReader"))));

const FONT = 13;
/**
 * A terminal measures each character once, when it first draws it. The lines and boxes agents draw with are in a file of
 * their own, which the browser only gets when it needs it, so the first terminal would measure another font and draw
 * every box two columns short. No program starts and nothing is drawn before the fonts are there, or are taking too long.
 */
const LETTERS = "a─│╭█ąЖ";
let fonts: Promise<unknown> | null = null;
const fontsReady = () => (fonts ??= Promise.race([document.fonts?.load(`${FONT}px "Geist Mono Variable"`, LETTERS).catch(() => undefined), new Promise((late) => setTimeout(late, 2000))]));

function cssColor(name: string, alpha = 1): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v ? `rgba(${v.split(/\s+/).join(",")},${alpha})` : "";
}

function theme() {
  return {
    background: cssColor("--bg"),
    foreground: cssColor("--fg"),
    cursor: cssColor("--accent"),
    cursorAccent: cssColor("--bg"),
    selectionBackground: cssColor("--accent", 0.3),
  };
}

function notify(s: Session) {
  s.listeners.forEach((fn) => fn());
}

function setStatus(s: Session, status: TerminalStatus, error: string | null = null) {
  s.status = status;
  s.error = error;
  notify(s);
}

function session(panelId: string): Session {
  let s = sessions.get(panelId);
  if (s) return s;
  const host = document.createElement("div");
  host.className = "h-full w-full";
  s = { view: null, opening: null, host, ptyId: null, run: 0, status: "idle", error: null, listeners: new Set(), resizeObserver: null };
  sessions.set(panelId, s);
  return s;
}

const viewOf = (s: Session): Promise<View> => (s.opening ??= draw(s).catch((e) => ((s.opening = null), Promise.reject(e))));

async function draw(current: Session): Promise<View> {
  const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/xterm/css/xterm.css"), fontsReady()]);
  const term = new Terminal({
    fontFamily: '"Geist Mono Variable", ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    fontSize: FONT,
    lineHeight: 1.2,
    cursorBlink: true,
    allowProposedApi: false,
    scrollback: 5000,
    screenReaderMode: isOn("screenReader"),
    theme: theme(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(current.host);
  term.onData((data) => {
    if (current.ptyId !== null) void invokePty("pty_write", { id: current.ptyId, data }).catch(() => undefined); // it has just ended
  });
  term.onResize(({ cols, rows }) => {
    if (current.ptyId !== null) void invokePty("pty_resize", { id: current.ptyId, cols, rows }).catch(() => undefined);
  });
  return (current.view = { term, fit });
}

async function invokePty<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function status(panelId: string): { status: TerminalStatus; error: string | null } {
  const s = sessions.get(panelId);
  return { status: s?.status ?? "idle", error: s?.error ?? null };
}

/** Whether a program runs in it. False once the agent ended, or when it wasn't found: its shell stays open either way. */
export async function busy(panelId: string): Promise<boolean> {
  const id = sessions.get(panelId)?.ptyId;
  return id == null ? false : invokePty<boolean>("pty_busy", { id });
}

export function subscribe(panelId: string, fn: () => void): () => void {
  const s = session(panelId);
  s.listeners.add(fn);
  return () => s.listeners.delete(fn);
}

function refit(s: Session) {
  if (!s.host.isConnected || s.host.clientWidth === 0) return;
  try {
    s.view?.fit.fit();
  } catch {
    /* not laid out yet */
  }
}

/** Shows the terminal inside a panel's container. */
export function attach(panelId: string, container: HTMLElement) {
  const s = session(panelId);
  container.appendChild(s.host);
  void viewOf(s).then(({ term }) => {
    term.options.theme = theme();
    refit(s);
  }, () => undefined); // starting one says what is wrong
  s.resizeObserver?.disconnect();
  s.resizeObserver = new ResizeObserver(() => refit(s));
  s.resizeObserver.observe(container);
  requestAnimationFrame(() => refit(s));
}

/** Takes the view off screen without stopping the program. */
export function detach(panelId: string) {
  const s = sessions.get(panelId);
  if (!s) return;
  s.resizeObserver?.disconnect();
  s.resizeObserver = null;
  s.host.remove();
}

export function focus(panelId: string) {
  sessions.get(panelId)?.view?.term.focus();
}

export async function start(panelId: string, opts: { command?: string; cwd?: string }) {
  const s = session(panelId);
  if (!isDesktop()) {
    setStatus(s, "error", "The terminal runs in the FundaOS desktop app.");
    return;
  }
  if (s.status === "running" || s.status === "starting") return;
  const run = ++s.run;
  setStatus(s, "starting");
  try {
    const { term } = await viewOf(s);
    refit(s);
    const { Channel } = await import("@tauri-apps/api/core");
    const channel = new Channel<PtyEvent>();
    let ended = false;
    channel.onmessage = (msg) => {
      if (run !== s.run) return;
      if (msg.event === "output") term.write(msg.data);
      else {
        ended = true;
        const finished = s.ptyId;
        s.ptyId = null;
        if (finished !== null) void invokePty("pty_kill", { id: finished }).catch(() => undefined);
        term.write("\r\n\x1b[2m[process exited]\x1b[0m\r\n");
        setStatus(s, "exited");
      }
    };
    // Removed, or back at the start, while all of that was read.
    if (sessions.get(panelId) !== s || run !== s.run) return;
    term.reset();
    const id = await invokePty<number>("pty_spawn", {
      cols: term.cols,
      rows: term.rows,
      cwd: opts.cwd?.trim() || null,
      command: opts.command?.trim() || null,
      onEvent: channel,
    });
    if (sessions.get(panelId) !== s || run !== s.run) {
      // The panel was removed for good, or went back to the start, while the program was starting.
      void invokePty("pty_kill", { id }).catch(() => undefined);
      return;
    }
    if (ended) {
      // It said so before its number got here, so there is nothing left to wait for.
      void invokePty("pty_kill", { id }).catch(() => undefined);
      return;
    }
    s.ptyId = id;
    setStatus(s, "running");
    term.focus();
  } catch (e) {
    if (run !== s.run) return;
    setStatus(s, "error", e instanceof Error ? e.message : String(e));
  }
}

export async function stop(panelId: string) {
  const s = sessions.get(panelId);
  if (!s || s.ptyId === null) return;
  const id = s.ptyId;
  const run = ++s.run;
  s.ptyId = null;
  await invokePty("pty_kill", { id }).catch(() => undefined);
  if (run === s.run) setStatus(s, "exited");
}

/** Stops the program and empties the terminal, so the panel can offer what to start again. */
export async function reset(panelId: string) {
  const s = sessions.get(panelId);
  if (!s) return;
  await stop(panelId);
  s.run++; // also lets go of one that was still starting
  s.view?.term.reset();
  setStatus(s, "idle");
}

/** Stops the program and forgets the panel's terminal for good. */
export async function dispose(panelId: string) {
  const s = sessions.get(panelId);
  if (!s) return;
  await stop(panelId);
  detach(panelId);
  void s.opening?.then(({ term }) => term.dispose(), () => undefined);
  sessions.delete(panelId);
}
