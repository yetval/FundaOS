import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
// @ts-expect-error A plain script without types.
import { whyNot } from "../scripts/check-server.mjs";

test("a build with a broken server is noticed, whatever way it's broken", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "fundaos-check-test-"));
  const server = (name: string, script: string) => {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${script}\n`, { mode: 0o700 });
    return path;
  };
  try {
    assert.equal(whyNot(server("works", `echo '{"port": 1, "token": "t"}'`)), null);
    assert.match(whyNot(server("crashes", "echo 'No module named app' >&2; exit 1")), /No module named app/);
    assert.match(whyNot(server("silent", "exit 0")), /without saying why/);
    assert.match(whyNot(server("hangs", "exec sleep 30"), 500), /ETIMEDOUT/);
    assert.match(whyNot(join(dir, "missing")), /ENOENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
