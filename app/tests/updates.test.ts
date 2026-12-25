import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { EMPTY_PLAN } from "../src/lib/runway.ts";
import { blank, cashLines, hasCash, nextPart, numbersMissing, numbersUsed, partsLeft, standing, suggested, undecided, unfilled, withCash, withoutCash } from "../src/lib/updates.ts";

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
  assert.deepEqual(names("Metrics\n- MRR: $18,420\n- New customers (30d): 17\n- Runway: 15.5 months"), ["MRR", "New customers, 30 days", "Runway, today's path"]);
  assert.deepEqual(names("We're at $18.4k MRR, up 4.1% this week. 17 new customers joined."), ["MRR", "This week", "New customers, 30 days"]);
  assert.deepEqual(names("It went well."), []);
  // The same digits in another number, or about something else.
  assert.deepEqual(names("Revenue is $118,420 and 17 pull requests shipped. 117 customers. Growth was 14.1%. Runway is 15.55 months."), []);
});

test("a whole number is found the way the server writes it", () => {
  assert.deepEqual(numbersUsed("- Runway: 5.0 months\nUp 3.0% this week", { runway_months: 5, mrr_change_pct: 3 }).map(([name]) => name), ["This week", "Runway, today's path"]);
  assert.deepEqual(numbersUsed("- Runway: 10+ years", { runway_months: 500 }), [["Runway, today's path", "10+ years"]]);
});

test("a draft says which numbers it couldn't get", () => {
  assert.deepEqual(numbersMissing({ error: null }), []);
  assert.match(numbersMissing({ error: "x", bank_error: "y" })[0], /^Stripe and Mercury didn't answer/);
  assert.deepEqual(numbersMissing({ error: null, mrr_notes: ["Usage-based prices aren't in MRR."] }), ["Usage-based prices aren't in MRR."]);
});

const body = "Hi all,\n\nMetrics\n- MRR: $18,420, up 6.5% since November 24\n- Churn: 2 customers in 30 days\n\nShipped\n[Reword these for investors]\n- Saved views\n\nWhat went well\n[Two or three wins]\n\nThanks,\nSam";

test("Tab finds the next part and the one before, and nothing past the ends so it can leave", () => {
  const text = (part: { start: number; end: number } | null) => part && body.slice(part.start, part.end);
  const first = nextPart(body, { start: 0, end: 0 })!;
  const second = nextPart(body, first)!;
  assert.deepEqual([text(first), text(second)], ["[Reword these for investors]", "[Two or three wins]"]);
  assert.equal(nextPart(body, second), null);
  assert.deepEqual(nextPart(body, second, true), first);
  assert.equal(nextPart(body, first, true), null);
  assert.deepEqual(nextPart(body, { start: first.start + 3, end: first.start + 3 }), first); // the cursor is in it
});

const facts = { mrr: 18_420, currency: "usd", cash_on_hand: 1_450_000, monthly_expenses: 112_000, net_burn: 93_580, runway_months: 15.5, cash_source: "mercury" as const, churned_30d: 2, mrr_before: { mrr: 17_300, on: "2026-11-24", change_pct: 6.5 } };
const written = new Date(2026, 11, 24);

test("cash and runway go in and out again without touching the rest, and a raise is never counted", () => {
  const lines = cashLines(facts, EMPTY_PLAN, written)!;
  assert.deepEqual(lines, ["- Cash: $1,450,000", "- Runway: 15.5 months at today's spending"]);
  const told = withCash(body, lines);
  assert.ok(told.includes("- Churn: 2 customers in 30 days\n- Cash: $1,450,000\n- Runway: 15.5 months at today's spending\n\nShipped"));
  assert.ok(hasCash(told) && !hasCash(body));
  assert.equal(withoutCash(told), body);
  assert.equal(withCash(told, lines), told);
  const bare = "Hi all,\n\nIt went well.\n\nThanks,\nSam";
  assert.equal(withoutCash(withCash(bare, lines)), bare);
  const hires = ["a", "b"].map((id) => ({ id, name: "", start: "2026-12", monthly: 12_000 }));
  const raise = { amount: 4e6, month: "2027-06" };
  assert.equal(cashLines(facts, { ...EMPTY_PLAN, hires, raise }, written)![1], "- Runway: 12.3 months with our plan, 15.5 months at today's spending");
  assert.equal(cashLines(facts, { ...EMPTY_PLAN, raise }, written)![1], lines[1]);
});

test("cash that isn't known for sure isn't offered", () => {
  assert.equal(cashLines({ ...facts, bank_error: "x" }, EMPTY_PLAN, written), null);
  assert.equal(cashLines({ ...facts, cash_source: "manual", error: "x" }, EMPTY_PLAN, written), null);
  assert.equal(cashLines({ ...facts, cash_on_hand: null }, EMPTY_PLAN, written), null);
  assert.equal(cashLines({}, EMPTY_PLAN, written), null);
});

test("the change since last month and churn are listed when the text has them", () => {
  const listed = Object.fromEntries(numbersUsed(body, facts));
  assert.equal(listed["Churn, 30 days"], "2");
  assert.equal(Object.values(listed)[1], "+6.5%");
  assert.ok(!("Cash" in listed));
});

test("the raise suggests who said yes first, with why, and names who is still deciding", () => {
  const person = (email: string, name: string, stage: string, amount?: number) => ({ email, name, stage, amount }) as Parameters<typeof suggested>[0][number];
  const investors = [person("dana@northside.vc", "Dana", "diligence"), person("grace@g.com", "Grace", "committed", 50_000), person("omar@f.capital", "Omar", "meeting"), person("ben@c.vc", "Ben", "passed")];
  assert.deepEqual(suggested(investors, []).map((s) => `${s.name}: ${s.why}`), ["Grace: committed $50,000", "Dana: in due diligence"]);
  assert.deepEqual(suggested(investors, ["GRACE@g.com", "dana@northside.vc"]), []);
  assert.deepEqual(undecided(investors, ["Dana@northside.vc", "ben@c.vc", "grace@g.com"]), ["Dana, in due diligence", "Ben, passed"]);
});

test("an update without a subject or without a word in it isn't ready", () => {
  assert.equal(blank("December", "Hi"), null);
  assert.equal(blank("  ", "Hi"), "Add a subject.");
  assert.equal(blank("December", " \n "), "There's nothing in it yet.");
});

test("a card shows the newest draft, or what went out this month, and otherwise when the last one went out", () => {
  const row = (id: number, status: "draft" | "sent", sent_at: string | null = null) => ({ id, status, sent_at, period: "", subject: "", body: "", metrics: {}, recipients: [], created_at: "" });
  const now = new Date(2026, 11, 25);
  const at = (month: number, day: number) => new Date(2026, month, day, 12).toISOString();
  const ids = (list: ReturnType<typeof row>[]) => Object.values(standing(list, now)).map((u) => u?.id ?? null);
  assert.deepEqual(ids([]), [null, null, null]);
  assert.deepEqual(ids([row(3, "draft"), row(2, "sent", at(11, 3))]), [3, null, 2]);
  assert.deepEqual(ids([row(2, "sent", at(11, 3)), row(1, "draft")]), [null, 2, 2]);
  assert.deepEqual(ids([row(2, "sent", at(10, 3)), row(1, "sent", at(9, 3))]), [null, null, 2]);
  assert.deepEqual(ids([row(2, "sent", new Date(2025, 11, 3).toISOString())]), [null, null, 2], "last December isn't this one");
});
