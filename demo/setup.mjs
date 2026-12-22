// Creates the sample repo used in the demo: a small app with a real, unfixed export bug.
//
//   node demo/setup.mjs [folder]           create it (default: ~/lumen-app)
//   node demo/setup.mjs [folder] --reset   undo a fix, ready for the next run
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const START_TAG = "fundaos-demo-start";
const args = process.argv.slice(2);
const reset = args.includes("--reset");
const target = resolve(args.find((a) => !a.startsWith("--")) ?? join(homedir(), "lumen-app"));
const git = (...a) => execFileSync("git", ["-C", target, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (reset) {
  // Only touch a folder that this script made: its own git repo, carrying the demo's tag.
  if (!existsSync(join(target, ".git"))) fail(`${target} is not the sample repo. Create it first, without --reset.`);
  try {
    git("rev-parse", "--verify", `refs/tags/${START_TAG}`);
  } catch {
    fail(`${target} was not created by this script, so it was left alone.`);
  }
  git("checkout", "-q", "-f", "-B", "main", START_TAG);
  git("clean", "-fdq");
  console.log(`Reset ${target} to the start of the demo.`);
} else {
  if (existsSync(target)) fail(`${target} already exists. Add --reset to start the demo again.`);
  cpSync(fileURLToPath(new URL("./lumen-app", import.meta.url)), target, { recursive: true });
  git("init", "-q");
  git("checkout", "-q", "-b", "main");
  git("config", "user.name", "Lumen Labs");
  git("config", "user.email", "founder@lumenlabs.example");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  git("add", ".");
  git("commit", "-q", "-m", "Export a workspace to CSV");
  const file = join(target, "src/export.js");
  writeFileSync(file, readFileSync(file, "utf8").replace("EXPORT_TIMEOUT_MS = 2000", "EXPORT_TIMEOUT_MS = 5000"));
  git("commit", "-q", "-am", "Raise CSV export timeout from 2s to 5s (#142)");
  git("tag", START_TAG);
  console.log(`Created ${target}\nSee the bug: cd "${target}" && npm run export -- brightpath`);
}
