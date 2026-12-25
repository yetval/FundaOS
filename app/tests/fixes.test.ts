import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadsTheApp, pretendsToBeADesktop } from "./app.ts";

/* What the server and the desktop part would say. */
const world = { busy: true, commits: [] as { id: string; subject: string; mine: boolean }[] };
const asked: { method: string; path: string; body: Record<string, unknown> }[] = [];
let answer: (path: string, body: Record<string, unknown>) => [number, unknown] = () => [200, { promises: [] }];
const kept = pretendsToBeADesktop((command) => {
  if (command === "repo_head") return "b".repeat(40);
  if (command === "repo_changes") return { commits: [], files: [], diff: "" };
  if (command === "repo_work") return { commits: world.commits, open: [] };
  if (command === "repo_picked") return { commits: world.commits.map((c) => c.subject), files: ["a.js"], diff: "+x" };
  return null;
});
globalThis.fetch = (async (url: string, init: { method: string; body?: string }) => {
  const [path, body] = [new URL(url).pathname, JSON.parse(init.body ?? "{}")];
  asked.push({ method: init.method, path, body });
  const [status, out] = answer(path, body);
  return new Response(JSON.stringify(out), { status });
}) as unknown as typeof fetch;

loadsTheApp({
  "/src/workspace/terminals.ts": `
    const fns = new Map();
    export const states = globalThis.terminalStates = new Map();
    export const status = (id) => ({ status: states.get(id) ?? "running" });
    export const subscribe = (id, fn) => (fns.set(id, fn), () => fns.delete(id));
    export const reset = async () => undefined;
    export const dispose = async () => undefined;
    export const busy = async () => false;
    globalThis.terminalChanged = (id) => fns.get(id)?.();`,
});
const { openFix, startAgain, fixTerminal } = await import("../src/workspace/fixes.ts");
const { fixFor, rememberFix, sayFixed } = await import("../src/workspace/fixRecord.ts");
const { current } = await import("../src/lib/notices.ts");
const { loadPromises } = await import("../src/lib/promiseStore.ts");

const pretend = globalThis as unknown as { terminalStates: Map<string, string>; terminalChanged: (id: string) => void };
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};
/** The agent's terminal starts, or ends. */
async function terminal(emailId: string, status: "running" | "exited") {
  pretend.terminalStates.set(fixTerminal(emailId), status);
  pretend.terminalChanged(fixTerminal(emailId));
  await settle();
}
const promise = (more = {}) => ({ id: 7, email: { id: "e1" }, email_ids: ["e1"], fix_email_id: "e1", commits: [], files: 0, ready_at: "2026-12-25T10:00:00Z", fixed_at: null, shipped_at: null, told_at: null, draft: null, ...more });
const FIX = { subject: "Export", name: "Priya", root: "/r", config: {} };
const said = () => asked.filter((a) => a.method === "PATCH" && a.body.fixed === true).length;

beforeEach(() => {
  asked.length = 0;
  world.commits = [];
});

test("a fix that is started again is only fixed once the founder says so again", async () => {
  answer = () => [200, { promises: [promise()] }];
  await loadPromises(true);
  await rememberFix("e1", "/r", "/r");
  openFix("e1", FIX);
  await terminal("e1", "running");
  world.commits = [{ id: "c1", subject: "Stream the export", mine: true }];
  await terminal("e1", "exited");
  sayFixed("e1", { all: true });
  assert.equal(said(), 0);

  await startAgain("e1");
  assert.equal(fixFor("e1")!.said, undefined);
  assert.equal(fixFor("e1")!.base, "b".repeat(40)); // what it changed so far still counts
  await terminal("e1", "running");
  await terminal("e1", "exited");
  assert.ok(asked.some((a) => a.path === "/promises/fix" && a.body.news === "ready"));
  assert.equal(said(), 0);
});

test("a fix the founder said works stays that way when the demo starts over", async () => {
  // The server has forgotten all of it, and the repo and the record on this computer haven't.
  answer = () => [200, { promises: [promise()] }];
  await loadPromises(true);
  world.commits = [{ id: "c1", subject: "Stream the export", mine: true }];
  await rememberFix("e1", "/r", "/r");
  openFix("e1", FIX);
  await terminal("e1", "running");
  sayFixed("e1", { all: true });
  await terminal("e1", "exited");
  assert.equal(said(), 1);
});

test("a fix the founder took over from themselves goes without a word, and one that someone else took doesn't", async () => {
  const claim = { id: "x", who: "Alex", state: "fixing", fixed: false, started_at: "2026-12-25T10:00:00Z", seen_at: "", lapsed: false, email_id: "e2b", name: "Priya", subject: "Export" };
  for (const [id, mine, notices] of [["e2", true, 0], ["e3", false, 1]] as const) {
    answer = (path) => (path === "/promises/fix" ? [409, { detail: "Someone else is fixing this", code: "claimed", claim: { ...claim, mine } }] : [200, { promises: [] }]);
    await rememberFix(id, "/r", "/r");
    openFix(id, FIX);
    await settle();
    assert.equal(current().filter((n) => n.key === `fix:${id}`).length, notices, id);
    const before = asked.length;
    await terminal(id, "exited"); // it is no longer this one's news
    assert.equal(asked.slice(before).filter((a) => a.path === "/promises/fix").length, 0);
  }
  assert.match(current().find((n) => n.key === "fix:e3")!.text, /^Alex took this fix over at/);
});

test("forgetting one company's fixes leaves the others', also the ones from before they were told apart", async () => {
  const { fixesHere } = await import("../src/lib/forgetHere.ts");
  const { claimOf } = await import("../src/lib/claims.ts");
  const start = { cwd: "/r", base: "b" };
  const as = (who: string) => Object.assign(globalThis, { signedIn: who });
  kept.clear();
  kept.set("fundaos.fixes", JSON.stringify({ mine: start, theirs: start }));
  kept.set("fundaos.claims", JSON.stringify({ mine: "c1", theirs: "c2" }));
  as("other");
  await rememberFix("their-new", "/r", "/r");
  as("me");
  await rememberFix("my-new", "/r", "/r");
  assert.ok(fixFor("mine") && fixFor("my-new") && !fixFor("their-new"));
  assert.equal(claimOf("mine"), "c1");

  answer = (path) => (path === "/inbox/mine" ? [200, { id: "mine" }] : [404, { detail: "Email not found" }]);
  (await fixesHere())();
  assert.deepEqual([fixFor("mine"), fixFor("my-new"), claimOf("mine")], [null, null, null]);
  assert.ok(![...kept.values()].some((v) => v.includes('"mine"')));
  as("other");
  assert.ok(fixFor("theirs") && fixFor("their-new"));
  assert.equal(claimOf("theirs"), "c2");
});
