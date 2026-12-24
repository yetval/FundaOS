import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { numbersMissing, numbersUsed, partsLeft, unfilled } from "../src/lib/updates.ts";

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

test("a whole number is found the way the server writes it", () => {
  assert.deepEqual(numbersUsed("- Runway: 5.0 months\nUp 3.0% this week", { runway_months: 5, mrr_change_pct: 3 }).map(([name]) => name), ["This week", "Runway"]);
  assert.deepEqual(numbersUsed("- Runway: 10+ years", { runway_months: 500 }), [["Runway", "10+ years"]]);
});

test("a draft says which numbers it couldn't get", () => {
  assert.deepEqual(numbersMissing({ error: null }), []);
  assert.match(numbersMissing({ error: "x", bank_error: "y" })[0], /^Stripe and Mercury didn't answer/);
  assert.deepEqual(numbersMissing({ error: null, mrr_notes: ["Usage-based prices aren't in MRR."] }), ["Usage-based prices aren't in MRR."]);
});
