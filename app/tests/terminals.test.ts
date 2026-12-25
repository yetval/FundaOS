import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

/* The real terminals.ts, with the window's parts and the app's own commands made up. */

type Send = (message: { event: string; data: unknown }) => void;
interface Fake {
  /** What a command of the app answers. */
  answer: (cmd: string, args: { onEvent: { onmessage: Send } }) => Promise<unknown>;
  type: ((data: string) => void) | null;
  resize: ((size: { cols: number; rows: number }) => void) | null;
}
const fake: Fake = { answer: async () => 1, type: null, resize: null };
Object.assign(globalThis, { fake, window: { __TAURI_INTERNALS__: {} }, document: { documentElement: {}, createElement: () => ({ isConnected: false, remove() {} }) }, getComputedStyle: () => ({ getPropertyValue: () => "" }) });

const made = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const FAKES: Record<string, string> = {
  "@xterm/addon-fit": made("export class FitAddon { fit() {} }"),
  "@xterm/xterm": made("export class Terminal { options = {}; cols = 80; rows = 24; loadAddon() {} open() {} onData(f) { fake.type = f } onResize(f) { fake.resize = f } write() {} reset() {} focus() {} dispose() {} }"),
  "@xterm/xterm/css/xterm.css": made(""),
  "@tauri-apps/api/core": made("export class Channel {} export const invoke = (cmd, args) => fake.answer(cmd, args)"),
  "./catalog": made("export const isDesktop = () => true"),
};
registerHooks({
  resolve: (name, context, next) => (FAKES[name] ? { url: FAKES[name], shortCircuit: true } : next(name === "./agents" ? "./agents.ts" : name, context)),
});
const settle = () => new Promise((done) => setTimeout(done, 50));
const terminals = await import("../src/workspace/terminals.ts");

test("a program that ends before its number arrives isn't shown as running", async () => {
  const killed: unknown[] = [];
  fake.answer = async (cmd, args) => {
    if (cmd === "pty_spawn") {
      args.onEvent.onmessage({ event: "exit", data: null });
      return 7;
    }
    if (cmd === "pty_kill") killed.push((args as unknown as { id: number }).id);
  };
  await terminals.start("quick", { command: "true" });
  assert.equal(terminals.status("quick").status, "exited");
  await settle();
  assert.deepEqual(killed, [7]);

  // Started again, a program that stays is running.
  fake.answer = async () => 8;
  await terminals.start("quick", { command: "cat" });
  assert.equal(terminals.status("quick").status, "running");
});

test("typing in or resizing a terminal that has just ended is no error", async () => {
  const lost: unknown[] = [];
  const note = (e: unknown) => void lost.push(e);
  process.on("unhandledRejection", note);
  const asked: string[] = [];
  fake.answer = async (cmd) => {
    if (cmd === "pty_spawn") return 9;
    asked.push(cmd);
    throw new Error("no such terminal");
  };
  await terminals.start("gone", {});
  fake.type!("x");
  fake.resize!({ cols: 90, rows: 30 });
  await settle();
  process.off("unhandledRejection", note);
  assert.deepEqual([asked, lost], [["pty_write", "pty_resize"], []]);
});

test("what a founder typed never runs by itself when the app opens again", () => {
  assert.ok(terminals.startsAgain({ preset: "claude", autostart: true }) && terminals.startsAgain({ preset: "shell", autostart: true }));
  assert.ok(!terminals.startsAgain({ preset: "custom", autostart: true }));
  assert.ok(!terminals.startsAgain({ preset: "claude", autostart: false }) && !terminals.startsAgain({}));
});
