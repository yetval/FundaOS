import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { clock, compact, count, latency, longDay, longMonth, money, months, shortDay, shortMoney, when } from "../src/lib/format.ts";

const now = new Date(2026, 11, 25, 11, 45);

test("a number, an amount and a length of time are each written in one way", () => {
  assert.deepEqual([count(128450), compact(7_700_000), money(1284650123), money(18420, "eur"), money(null), shortMoney(1.5e6)], ["128,450", "7.7M", "$1,284,650,123", "€18,420", "—", "$1.5M"]);
  assert.deepEqual([latency(182), latency(1204.6), latency(12045)], ["182 ms", "1,205 ms", "12 s"]);
  assert.deepEqual([months(15.5), months(1), months(0), months(3)], ["15.5 months", "1 month", "0 months", "3 months"]);
});

test("a time near today says so, and another year is named", () => {
  assert.match(when(new Date(2026, 11, 25, 15, 0), now), /^today /);
  assert.match(when(new Date(2026, 11, 26, 0, 5), now), /^tomorrow /);
  assert.match(when(new Date(2026, 11, 24, 22, 2), now), /^yesterday /);
  assert.match(when(new Date(2026, 11, 21, 8, 0), now), /^Mon, Dec 21, /);
  assert.match(when(new Date(2027, 0, 4, 8, 0), now), /^Mon, Jan 4, 2027, /);
  assert.deepEqual([shortDay(new Date(2026, 11, 1), now), shortDay(new Date(2025, 11, 1), now), longDay(now), longMonth(now), clock(null)], ["Dec 1", "Dec 1, 2025", "Friday, December 25", "December 2026", ""]);
});

test("the language of the computer changes only the clock", () => {
  // Windows doesn't read LC_ALL, so the clock's language is set in the code too.
  const language = `const Real = Intl.DateTimeFormat; Intl.DateTimeFormat = function (l, o) { return new Real(l ?? process.env.LC_ALL.slice(0, 5).replace("_", "-"), o); };`;
  const code = `${language} import("${new URL("../src/lib/format.ts", import.meta.url)}").then((f) => console.log([f.money(50000), f.shortMoney(1.5e6), f.count(12045), f.longDay(new Date(2026, 11, 25)), f.clock(new Date(2026, 11, 25, 22, 2)), f.clock(new Date(2026, 11, 25, 0, 5))].join("|")))`;
  const run = (LC_ALL: string) => execFileSync(process.execPath, ["-e", code], { env: { ...process.env, LC_ALL } }).toString().trim().replace(/\u202f/g, " ");
  assert.equal(run("de_DE.UTF-8"), "$50,000|$1.5M|12,045|Friday, December 25|22:02|00:05");
  assert.equal(run("en_US.UTF-8"), "$50,000|$1.5M|12,045|Friday, December 25|10:02 PM|12:05 AM");
});
