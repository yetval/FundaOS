import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { numbersUsed, partsLeft, unfilled } from "../src/lib/updates.ts";

test("an outline counts the parts only the founder can write, by the server's own words", () => {
  const server = readFileSync(new URL("../../api/app/services/updates.py", import.meta.url), "utf8");
  const prompts = [...server.match(/^PROMPTS = .*$/m)![0].matchAll(/\[[^\]]+\]/g)].map((m) => m[0]);
  assert.equal(prompts.length, 4);
  assert.deepEqual(unfilled(prompts.join("\n")), prompts);
  assert.deepEqual(unfilled("We won [Acme] this month."), []);
  assert.deepEqual([partsLeft(1), partsLeft(3)], ["1 part to fill in", "3 parts to fill in"]);
});

test("only the numbers that are in the text are listed", () => {
  const m = { mrr: 18420, currency: "usd", mrr_change_pct: 4.1, new_customers_30d: 17, runway_months: 15.5 };
  const names = (body: string) => numbersUsed(body, m).map(([name]) => name);
  assert.deepEqual(names("Metrics\n- MRR: $18,420\n- New customers (30d): 17\n- Runway: 15.5 months"), ["MRR", "New customers, 30 days", "Runway"]);
  assert.deepEqual(names("We're at $18.4k MRR, up 4.1% this week. 17 new customers joined."), ["MRR", "This week", "New customers, 30 days"]);
  assert.deepEqual(names("It went well."), []);
  // The same digits in another number, or about something else.
  assert.deepEqual(names("Revenue is $118,420 and 17 pull requests shipped. 117 customers. Growth was 14.1%. Runway is 15.55 months."), []);
});
