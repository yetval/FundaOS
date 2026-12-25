// Starts a packed server once, with the sample company in a folder of its own, and stops it again.
//
//   node scripts/check-server.mjs path/to/fundaos-server
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Null when it starts. Otherwise why it doesn't. */
export function whyNot(server, timeout = 120_000) {
  const data = mkdtempSync(join(tmpdir(), "fundaos-check-"));
  const { stdout, stderr, error } = spawnSync(server, ["--data-dir", data, "--mode", "demo"], { input: "", encoding: "utf8", timeout });
  rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  if (/"port"/.test(stdout ?? "")) return null;
  return [error?.message, stderr?.trim()].filter(Boolean).join("\n") || "It stopped without saying why.";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const why = process.argv[2] ? whyNot(resolve(process.argv[2])) : "Say where it is.";
  if (why) {
    console.error(`The packed server doesn't start:\n${why}`);
    process.exit(1);
  }
  console.log("The server starts.");
}
