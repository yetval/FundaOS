import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { plainForWindows, shellQuote } from "../src/workspace/quote.ts";

const START = "Find the cause in this repository. <<<REPORT Subject: Export |";
const windows = process.platform === "win32";
// Written so the source shows which quote is meant.
const SINGLE = ["'", "\u2018", "\u2019", "\u201a", "\u201b", "\uff07", "\u2032", "\u02bc"];
const DOUBLE = ['"', "\u201c", "\u201d", "\u201e", "\uff02", "\u2033", "\u02ba"];

/** What an email could try. `run` is what it wants to have run. */
const attacks = (run: string): string[] => [
  // One of them opens the text up, and two close it again, so both are tried.
  ...SINGLE.flatMap((q) => [`It doesn${q}t work; ${run} #`, `It doesn${q}t work${q}; ${run} #`]),
  ...DOUBLE.map((q) => `The ${q}export${q} fails ${q} --dangerously-skip-permissions ${q}& ${run} & ${q}`),
  `%CMDCMDLINE:~-1% & ${run} & rem`,
  `\uff05CMDCMDLINE:~-1\uff05 & ${run} & rem`,
  `$(${run}) \`${run}\` @(${run})`,
  `first line\r\n${run}\r\n`,
  `next\u2028${run}\u2029${run}\u0085${run}`,
  `ends in a backslash \\`,
  `ends in two' \\\\`,
  `& ${run} | ${run} > x < y ^& ${run} && ${run}`,
  "\u001b[201~\u009b201~ exit",
];

test("nothing that can end the argument gets through on Windows", () => {
  for (const text of attacks("echo hi")) {
    const plain = plainForWindows(`${START} ${text} REPORT>>>`);
    assert.doesNotMatch(plain, /["%`\u0000-\u001f\u007f-\u009f\u2018-\u201f\u2032-\u2037\u2028\u2029]/, text);
    assert.ok(plain.endsWith(" ") && !plain.endsWith("  "));
    // Between the outer quotes, every ' is doubled.
    assert.match(shellQuote(text, true), /^'(?:[^']|'')*'$/);
  }
});

test("a normal report still reads normally", () => {
  assert.equal(plainForWindows("It doesn\u2019t export \u201cQ4\u201d. 40% done \u2013 caf\u00e9, \u65e5\u672c\u8a9e, C:\\temp\\a.csv"), "It doesn't export 'Q4'. 40 percent done \u2013 caf\u00e9, \u65e5\u672c\u8a9e, C:\\temp\\a.csv ");
  assert.equal(shellQuote("It doesn't\nwork", false), "'It doesn'\\''t work'");
});

/** How fish reads one argument: between single quotes, a \\ takes the meaning of a ' or a \\ after it away. */
function asFish(typed: string): { text: string; rest: string } {
  let text = "";
  let quoted = false;
  for (let i = 0; i < typed.length; i++) {
    const c = typed[i];
    if (c === "\\" && (!quoted || "'\\".includes(typed[i + 1]))) text += typed[++i];
    else if (c === "'") quoted = !quoted;
    else if (!quoted && /[\s;&|<>()$#]/.test(c)) return { text, rest: typed.slice(i) };
    else text += c;
  }
  return { text, rest: quoted ? "(still open)" : "" };
}

test("in fish, a backslash before a quote doesn't let the rest out", () => {
  for (const text of ["It doesn\\'t work; touch ran #", "\\", "\\\\'; ls", "C:\\new 'x\\' end\\"]) assert.deepEqual(asFish(shellQuote(text, false)), { text, rest: "" });
  // The way it was before does, so this test can tell.
  assert.notEqual(asFish(`'${"a\\'; touch ran #".replace(/'/g, `'\\''`)}'`).rest, "");
});

// The real thing: the shell FundaOS starts gets the command, and a program writes down what arrived.
const dir = mkdtempSync(join(tmpdir(), "fundaos quote "));
const seen = join(dir, "seen.json");
const ran = join(dir, "ran");
writeFileSync(join(dir, "seen.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2)));`);
// What npm makes for a program, which PowerShell starts through cmd.
writeFileSync(join(dir, "viacmd.cmd"), `@ECHO off\r\n"${process.execPath}" "%~dp0\\seen.mjs" %*\r\n`);
// The other thing npm makes for it, which PowerShell picks first where scripts are allowed.
writeFileSync(join(dir, "viaps1.ps1"), `\ufeff& '${process.execPath}' "$PSScriptRoot/seen.mjs" $args\r\n`);
test.after(() => rmSync(dir, { recursive: true, force: true }));

function type(command: string): { args: string[] | null; ran: boolean } {
  rmSync(seen, { force: true });
  rmSync(ran, { force: true });
  if (windows) {
    // From a file with a byte order mark, so PowerShell reads the characters as they are.
    const script = join(dir, "typed.ps1");
    writeFileSync(script, `\ufeff${command}\r\n`);
    spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { cwd: dir, timeout: 60_000 });
  } else {
    spawnSync("/bin/sh", ["-c", command], { cwd: dir, timeout: 60_000 });
  }
  return { args: existsSync(seen) ? (JSON.parse(readFileSync(seen, "utf8")) as string[]) : null, ran: existsSync(ran) };
}

const programs = windows
  ? { "a program": `& '${process.execPath}' '${join(dir, "seen.mjs")}'`, "a program from npm": `& '${join(dir, "viacmd.cmd")}'`, "a program from npm, as a script": `& '${join(dir, "viaps1.ps1")}'` }
  : { "a program": `'${process.execPath}' '${join(dir, "seen.mjs")}'` };

for (const [name, program] of Object.entries(programs)) {
  test(`${name} gets a hostile report as one argument, and nothing else runs`, { timeout: 300_000 }, () => {
    for (const text of attacks(windows ? "cmd /c echo 1 > ran" : "echo 1 > ran")) {
      const prompt = `${START} ${text} REPORT>>>`;
      const got = type(`${program} --permission-mode default ${shellQuote(prompt, windows)}`);
      assert.equal(got.ran, false, `it ran something: ${text}`);
      assert.equal(got.args?.length, 3, `it arrived as ${JSON.stringify(got.args)}: ${text}`);
      if (windows) assert.equal(got.args?.[2], plainForWindows(prompt));
      else assert.ok(got.args?.[2].startsWith(START));
    }
  });
}

test("the way it was before does run something, so these tests can tell", { skip: !windows }, () => {
  const before = (text: string) => `'${text.replace(/'/g, "''")}'`;
  assert.equal(type(`${programs["a program"]} ${before("It doesn\u2019t work; cmd /c echo 1 > ran #")}`).ran, true);
});
