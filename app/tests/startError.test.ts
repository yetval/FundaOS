import assert from "node:assert/strict";
import { test } from "node:test";
import { clock } from "../src/lib/format.ts";
import { serverHelp, StartError, startError, startHelp } from "../src/lib/startError.ts";

const now = new Date(2026, 11, 25, 9, 0);

test("a reason from the desktop part is read however it comes", () => {
  const e = startError({ kind: "damaged", message: "The file is damaged.", copy: now.getTime() });
  assert.deepEqual([e.message, e.kind, e.copy], ["The file is damaged.", "damaged", now]);
  assert.equal(startError("Can't write the log").message, "Can't write the log");
  assert.equal(startError(new Error("x")).kind, "");
  assert.equal(startError({ message: "x", kind: "new kind" }).kind, "");
  assert.equal(startError(e), e);
});

test("a damaged file offers the copy by its day, and only when there is one", () => {
  const help = (copy: Date | null) => startHelp(new StartError("x", "damaged", copy && copy.getTime()), now);
  assert.equal(help(new Date(2026, 11, 24, 23, 50)).openCopy, "Open yesterday's copy");
  assert.equal(help(new Date(2026, 11, 25, 0, 10)).openCopy, "Open today's copy");
  assert.match(help(new Date(2026, 11, 20, 8, 0)).openCopy!, /^Open the copy from Dec 20$/);
  assert.ok(help(new Date(2026, 11, 24, 23, 50)).description.includes(`${clock(new Date(2026, 11, 24, 23, 50))} yesterday`));
  assert.equal(help(null).openCopy, null);
  assert.equal(startHelp(new StartError("x", "crashing"), now).title, "FundaOS keeps stopping");
  assert.equal(startHelp(new StartError("x"), now).openCopy, null);
});

test("a server that refuses or doesn't answer comes with what to do about it", () => {
  const help = (status: number, message: string, { code, accounts = false, here = false }: { code?: string; accounts?: boolean; here?: boolean } = {}) => serverHelp({ status, message, code }, "http://acme.test", { accounts, here });
  const wrong = help(401, "Invalid token");
  assert.equal(wrong.needs, "token");
  assert.match(wrong.description, /DEV_TOKEN/);
  assert.ok(!JSON.stringify(wrong).includes("Invalid token"));
  assert.equal(help(401, "DEV_TOKEN on the server is still the example.").description, "DEV_TOKEN on the server is still the example.");
  assert.equal(help(401, "Invalid token", { accounts: true }).needs, "sign-in");
  assert.match(help(0, "x", { code: "offline" }).description, /acme\.test/);
  assert.match(help(502, "x", { code: "unreadable" }).title, /No FundaOS server/);
  assert.equal(help(500, "The disk is full.").detail, "The disk is full.");
  assert.equal(help(401, "Invalid token", { here: true }).needs, null); // nobody can type the token of the server on this computer
});
