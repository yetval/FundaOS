import assert from "node:assert/strict";
import { test } from "node:test";
import type { Metrics, Raise } from "../src/lib/api.ts";
import { EMPTY_PLAN, forecast, monthKey, monthsText, round1, startingPoint, type Plan } from "../src/lib/runway.ts";
import { answered, answerWhatIf, EXAMPLE, readWhatIf, type Change } from "../src/lib/whatIf.ts";

const today = new Date(2026, 11, 24);
const m = { connected: true, error: null, mrr: 18_420, currency: "usd", cash_on_hand: 1_450_000, monthly_expenses: 112_000, net_burn: 93_580, runway_months: 15.5, cash_source: "mercury" } as Metrics;
const round = { round: { value: "Seed", from: null, by: "email" }, target: { value: 4e6, from: null, by: "email" } } as Pick<Raise, "round" | "target">;
const hire = (id: string, start = "2026-12") => ({ id, name: "", start, monthly: 12_000 });
const plan = (p: Partial<Plan>): Plan => ({ ...EMPTY_PLAN, ...p });

const changes = (q: string): Change[] => {
  const read = readWhatIf(q, today);
  assert.ok(read && "changes" in read, `${q}: ${JSON.stringify(read)}`);
  return read.changes;
};
const problem = (q: string): string => {
  const read = readWhatIf(q, today);
  assert.ok(read && "problem" in read, `${q}: ${JSON.stringify(read)}`);
  return read.problem;
};
const answer = (q: string, saved: Plan | null = EMPTY_PLAN, metrics = m) => answerWhatIf(changes(q), metrics, saved, round, today);
const months = (p: Partial<Plan>) => monthsText(round1(forecast(startingPoint(m)!, plan(p), today).months!));

test("two hires: the same number as the Runway page, and what was assumed", () => {
  const two = months({ hires: [hire("a"), hire("b")] });
  assert.equal(two, "12.3 months");
  const a = answer("how long does our cash last if we hire two people");
  assert.equal(a, "12.3 months. Cash lasts until January 2028, against 15.5 months on today's path. Counts 2 people. Assumes a hire costs $12,000 a month and it starts now.");
  for (const q of ["What if we hire 2 people?", "If we hire two people, how long does our cash last?", "How much runway would we have with two hires?", "when do we run out of money if we hire 2 more engineers", EXAMPLE]) assert.ok(answer(q).startsWith("12.3 months."), q);
});

test("each kind of change is the plan the page would make of it", () => {
  const same = (q: string, p: Partial<Plan>) => assert.ok(answer(q).startsWith(`${months(p)}. `), `${q}: ${answer(q)} is not ${months(p)}`);
  const at = (monthly: number, start: string, id = "a") => ({ id, name: "", start, monthly });
  same("what if we hire 2 engineers in March at $15k a month", { hires: [at(15_000, "2027-03"), at(15_000, "2027-03", "b")] });
  same("what if we hire a CFO at $240k a year", { hires: [at(20_000, "2026-12")] });
  same("what if we hire 2 people for $24k a month in total", { hires: [hire("a"), hire("b")] });
  same("what if we hire two engineers and a designer", { hires: [hire("a"), hire("b"), hire("c")] });
  same("what if costs go up 10%", { hires: [at(11_200, "2026-12")] });
  same("what if we cut burn by 10%", { hires: [at(-9_358, "2026-12")] });
  same("what if we cut costs by $20k a month in 2 months", { hires: [at(-20_000, "2027-02")] });
  same("what if we spend $50k once in March", { one_off: { amount: 50_000, month: "2027-03" } });
  same("what if we grow 5% a month", { growth_pct: 5 });
  same("what if revenue drops by 5% a month", { growth_pct: -5 });
  same("how much runway do we have if we raise $2.5M in June and hire 2 people", { raise: { amount: 2.5e6, month: "2027-06" }, hires: [hire("a"), hire("b")] });
});

test("what can't be read gets no number, and says which part", () => {
  for (const q of ["what if we hire two or three people", "what if we hire a few people", "what if we hire a team", "what if we don't hire two people", "what if we may hire two people", "what if we hire two people later", "what if we hire two people every quarter", "what if we hire two people for 3 months", "what if we hire 1 salesperson at 12 a month", "what if we hire two people, one in March", "what if we raise 1,5M", "what if we raise prices by 10%", "what if costs go up 10% a month", "what if we add $50k in revenue"])
    assert.match(problem(q), /^I can't read “.+”, so there's no number\./, q);
  assert.match(problem("what if we hire two people and buy a boat"), /“buy a boat”/);
  // One missing word is asked for.
  assert.match(problem("what if we hire two people at $150k"), /for a month or for a year/);
  assert.match(problem("what if we cut costs by $20k"), /for a month or for a year/);
  assert.match(problem("what if we spend $50k on a conference"), /once, or every month/);
  assert.match(problem("what if we spend $10k a month on ads"), /on top of today's spending/);
  assert.match(problem("what if revenue grows 10%"), /by the month/);
  assert.match(problem("what if we hire engineers"), /How many people/);
  assert.match(problem("what if we hire a contractor"), /cost a month/);
  assert.match(problem("what if we raise a seed round"), /How much/);
  assert.match(problem("what if we hire two people in January 2025"), /in the past/);
  assert.match(problem("what if we raise €4M"), /in dollars/);
  assert.match(problem("what if we raise $1M and raise $2M"), /one at a time/);
});

test("other questions are left to AI", () => {
  for (const q of ["Which investors should I raise from?", "Any customers unhappy right now?", "How much runway do investors expect?", "What if our biggest customer leaves?", "how long will our cash last compared to other startups", "should we hire two people?", ""]) assert.equal(readWhatIf(q, today), null, q);
  assert.deepEqual(changes("How long does our cash last?"), []);
});

test("the saved plan is never mixed in without saying so", () => {
  const q = "how long does our cash last if we hire two people";
  assert.match(answer(q, plan({ hires: [hire("a"), hire("b")] })), /^12\.3 months\. .* Your saved plan comes to the same\.$/);
  const other = plan({ hires: [hire("a", "2027-02")] });
  assert.ok(answer(q, other).endsWith(`It leaves out your saved plan (1 hire). With both: ${months({ hires: [hire("a"), hire("b"), hire("c", "2027-02")] })}.`));
  assert.match(answer(q, null), /Your saved plan didn't load, so it isn't counted\.$/);
  assert.match(answer("how long does our cash last with our plan", other), /Counts your saved plan \(1 hire\)\.$/);
  assert.match(answer("how long does our cash last with our plan"), /nothing in your plan yet/);
});

test("our round is the one in the plan, or the target on the Raise tab, and never made up", () => {
  assert.match(answer("what if we close our round"), /Counts your \$4,000,000 target\. Assumes the money is there now\.$/);
  assert.match(answer("what if we close our round", plan({ raise: { amount: 3e6, month: "2027-06" } })), /Counts your \$3,000,000 raise arriving in June 2027\./);
  assert.match(answer("what if we close our series a"), /The round on the Raise tab is Seed/);
  const none = { round: { value: null }, target: { value: null } } as typeof round;
  assert.match(answerWhatIf(changes("what if we close our round"), m, EMPTY_PLAN, none, today), /no target yet/);
});

test("unknown revenue isn't grown from zero, and costs can't be cut below nothing", () => {
  assert.match(answer("what if we grow 5% a month", EMPTY_PLAN, { ...m, mrr: null }), /isn't known/);
  assert.match(answer("what if we cut costs by $200k a month"), /more than the \$112,000/);
});

test("a long line of nonsense is read at once", () => {
  const began = process.cpuUsage();
  readWhatIf(`what if we hire ${"a ".repeat(1900)}people?`, today);
  assert.ok(process.cpuUsage(began).user < 2_000_000);
  assert.equal(monthKey(today), "2026-12");
});

test("what was asked back can be answered in two words", () => {
  const q = "what if we hire 3 engineers at 15k";
  const asked = readWhatIf(q, today) as { problem: string };
  assert.match(asked.problem, /for a month or for a year/);
  assert.equal(answered(q, asked.problem, "a month"), "what if we hire 3 engineers at 15k a month");
  assert.equal(answered(q, asked.problem, "Yearly"), "what if we hire 3 engineers at 15k a year");
  assert.equal(answered(q, asked.problem, "what is our MRR?"), null);
  assert.equal(answered(q, "12.3 months.", "a month"), null);
  assert.equal(answered("what if we spend $20,000 more on ads", "Is $20,000 once, or every month?", "once"), "what if we spend $20000 once on ads");
  assert.match(answer(answered(q, asked.problem, "a month")!), /Counts 3 engineers\. Assumes \$15,000 a month is for each/);
});

test("the period can come after what the money is for", () => {
  assert.equal(answer("what if we spend 20k more on ads every month from february"), answer("what if we spend 20k more every month on ads from february"));
  assert.match(answer("what if we spend 20k more on ads every month from february"), /costs up \$20,000 a month from February 2027/);
});

test("amounts follow the same rule as in every field", () => {
  assert.equal(answer("what if we raise 1,5M"), answer("what if we raise $1.5M"));
  assert.equal(answer("what if we raise 2 million"), answer("what if we raise $2,000,000"));
  for (const q of ["what if we raise $1,250M", "what if we raise $1.250M"]) assert.match(problem(q), /could be 1,250,000 or 1,250,000,000/, q);
});
