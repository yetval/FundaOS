import assert from "node:assert/strict";
import { test } from "node:test";
import type { Metrics, Raise } from "../src/lib/api.ts";
import { canLookUp, isWhatIf } from "../src/lib/lookup.ts";
import { EMPTY_PLAN } from "../src/lib/runway.ts";
import { answerWhatIf, readWhatIf } from "../src/lib/whatIf.ts";

/*
 * A hundred ways people ask what happens to their cash. Each is a number that counts the right thing, a sentence that
 * says why there is no number, or left to AI. A confident answer to another question is the one thing it may never be.
 */

const today = new Date(2026, 11, 25);
const m = { connected: true, error: null, mrr: 18_420, currency: "usd", cash_on_hand: 1_450_000, monthly_expenses: 112_000, net_burn: 93_580, runway_months: 15.5, cash_source: "mercury" } as Metrics;
const round = { round: { value: "Seed", from: null, by: "email" }, target: { value: 4e6, from: null, by: "email" } } as Pick<Raise, "round" | "target">;
const says = (q: string) => {
  const read = readWhatIf(q, today);
  if (!read) return null;
  return "problem" in read ? { problem: read.problem } : { answer: read.changes.length ? answerWhatIf(read.changes, m, EMPTY_PLAN, round, today) : "today" };
};

/** What it starts with, and what it says it counted. */
const NUMBERS: [string, RegExp][] = [
  ["How long does our cash last if we hire 2 people?", /^12\.3 months\. .*Counts 2 people\./],
  ["what if we hire a designer at 9k a month in march", /^14\.3 months\. .*1 designer at \$9,000 a month from March 2027\./],
  ["what if we hire 3 engineers at $15k a month each and cut costs by 10% and raise $2m in june", /^27\.1 months\. .*3 engineers at \$15,000 a month each, costs down 10%.* and a \$2,000,000 raise arriving in June 2027\./],
  ["what if we raise 2m in June", /^36\.9 months\. .*raise arriving in June 2027\./],
  ["raise 2m in June", /^36\.9 months\. .*raise arriving in June 2027\./],
  ["hire 2 people in March", /Counts 2 people from March 2027\./],
  ["what about if we hire 3 people", /Counts 3 people\./],
  ["what if revenue grows 5% a month", /^17\.6 months\./],
  ["what if mrr drops 100% a month", /^13 months\./],
  ["what if we spend $20k more on ads every month", /^12\.8 months\. .*costs up \$20,000 a month/],
  ["what if costs go up 1000%", /^1\.2 months\./],
  ["what if we cut costs by 120%", /^That's more than the \$112,000 a month you spend\.$/],
  ["what if burn drops 50%", /^31 months\./],
  ["what if we hire someone", /^13\.7 months\. .*1 hire/],
  ["what if we hire 2 people in 0 months", /^12\.3 months\./],
  ["what if we hire 2 people in 200 months", /^15\.5 months\. .*from August 2043/],
  ["how long does our cash last if we raise our round", /^58\.2 months\. .*your \$4,000,000 target/],
  ["what if we raise our series a", /^The round on the Investors page is Seed\./],
  ["How long does our cash last if we hire 2 people at $10k a month in march and spend $50k once in april?", /^12\.7 months\./],
  ["if we hire 2 people how long does our cash last", /^12\.3 months\./],
  ["runway if we raise $2m in december", /^36\.9 months\. .*arriving now/],
  ["what if we raise $500", /^15\.5 months\. .*a \$500 raise/],
  ["what if we hire a cleaner at $500 a month", /^15\.4 months\./],
  ["what if we hire 2 people by june and raise $1m by may", /^21\.9 months\./],
  ["what if we hire 2 people in a year", /^14\.6 months\. .*from December 2027/],
  ["what if we hire 50 people", /^2\.1 months\./],
  ["what if burn goes up by 20k a month in march 2030", /^15\.5 months\. .*from March 2030/],
  ["what if we hire 2 people at 1.5k/mo", /^15 months\./],
  ["what if we hire 2 people at 10,000/month in Feb 2027", /^13 months\./],
  ["what if we hire 2 people for $240k a year in total", /^12\.8 months\. .*\$10,000 a month each/],
  ["what if we close our round in march", /^58\.2 months\. .*in March 2027/],
  ["WHAT IF WE HIRE 2 PEOPLE!!!", /^12\.3 months\./],
  ["what if we hire 2 people?? and raise 1m...", /^20\.8 months\./],
  ["how much runway do we have left if we hire 2", /^12\.3 months\. .*2 hires/],
  // People leave, and what they cost is said.
  ["what if we fire 2 people at $9k a month", /Counts costs down \$18,000 a month\. Assumes it starts now and \$9,000 a month is for each of them\.$/],
  ["what if we lay off 3 engineers at $12k a month each in march", /Counts costs down \$36,000 a month from March 2027\.$/],
  ["what if we let two people go at 10k a month in total", /Counts costs down \$10,000 a month\./],
  ["what if we fire a designer who costs $120k a year", /Counts costs down \$10,000 a month\./],
  ["what if we cut marketing by $20k a month", /Counts costs down \$20,000 a month\./],
  ["what if we buy a $50k server", /Counts \$50,000 spent once\./],
  ["what if we buy a new printer for $2k", /Counts \$2,000 spent once\./],
  ["can we afford 2 more engineers?", /^12\.3 months\. .*2 engineers/],
  ["can we afford to hire 2 people?", /^12\.3 months\./],
  // People who do work here, without the word "hire".
  ["how long does our cash last if we add 2 engineers", /^12\.3 months\. .*2 engineers/],
  ["how long does our cash last with another account executive", /^13\.7 months\./],
  ["runway if we bring on a head of sales", /^13\.7 months\./],
  ["how long does our cash last if we take on 2 customer success managers", /^12\.3 months\./],
  ["how long does our cash last if we add 3 sales reps", /3 sales reps/],
  ["when do we run out of cash", /^today$/],
  ["how much runway do we have", /^today$/],
];

const NO_NUMBER = [
  // Not salaries, however much they sound like jobs.
  "How long does our cash last if we add 10 customers?", "how long does our cash last with 5 more customers", "How long does our cash last if we add 2 servers?", "how long does our cash last if we take on 2 investors",
  "how long does our cash last if we make an error", "runway if we bring on another competitor", "how long does our cash last if we add another partner", "How long does our cash last if we add 100 users?",
  "how long does our cash last if we add a printer for $2k a month", "how long does our cash last if we add 10 leads", "how long does our cash last if we add 3 subscribers", "runway if we add two members", "how long does our cash last if we take on 4 tenants",
  // Typos, other days, other sums.
  "how long does our cash last if we hire two poeple", "what if we hire -3 people", "what if we hire 1000 people", "what if we hire 51 people", "what if we hire 0 people", "what if we hire zero people", "what if we hire 1.5 people",
  "what if we raise $2M in june 2025", "what if we raise $999999999999999", "what if we raise $1 trillion", "what if mrr grows 150% a month", "what if revenue grows 5%", "what if revenue doubles", "what if we spend 20k on ads",
  "what if we cut burn to $50k a month", "what if we hire 2 people and don't raise", "what if we don't hire anyone", "what if we hire 2 people instead of 3", "what if we hire 2 people or raise $1m", "what if we raise $1.5M and raise $2M",
  "what if hire 2 people next year", "what if we hire 2 people on january 15", "what if we raise 2 million euros", "what if we get a €500k grant", "what if we hire 2 engineers at £5k a month", "what if we hire 2 engineers at $120k",
  "what if we hire 2 people for 3 months", "what if we hire 2 people every month", "what if we hire 2 people at 5000", "what if we raise $2M at a $10M valuation", "what if we raise prices 10%", "what if mrr grows 10k a month",
  "in march we hire 2 people, how long does our cash last", "what if we hire a team of 5", "what if we hire a dozen engineers", "what if we spend $5k more a month from january to march", "what if costs go up 5% every year",
  "what if we hire 2 people at 10.000 a month", "what if we get a one-time cost of $1m", "what if we don't close our round", "how long does our cash last if stripe goes down", "how much runway do we have if nothing changes",
  "how long will our cash last if we lose our biggest customer", "what if we cut 20k", "what if we invest $100k in crypto",
  // The missing piece is asked for.
  "what if we fire 2 people", "what if we fire two people in march", "what if we let two people go", "what if we lay off 3 engineers",
];

const FOR_AI = [
  "What if our biggest customer leaves?", "should we hire 2 people?", "what if we stop paying ourselves", "¿cuánto dura nuestra caja si contratamos a 2 personas?", "combien de temps dure notre trésorerie si on embauche 2 personnes ?",
  "wie lange reicht unser geld wenn wir 2 leute einstellen", "כמה זמן יחזיק הכסף אם נגייס שני אנשים", "Hire someone great", "raise prices", "cut the crap", "can we afford a party", "buy milk", "runway",
];

test("what is counted is what was asked", () => {
  for (const [q, expected] of NUMBERS) assert.match(says(q)?.answer ?? `no answer: ${says(q)?.problem}`, expected, q);
});

test("a question that isn't clear gets a sentence and never a number", () => {
  for (const q of NO_NUMBER) {
    const s = says(q);
    assert.ok(s && "problem" in s && s.problem, `${q}: ${JSON.stringify(s)}`);
    assert.doesNotMatch(s.problem, /^[\d.]+ months|against/, q);
  }
  assert.match(says("what if we fire 2 people")!.problem!, /What does each of them cost a month\?/);
  assert.match(says("what if we raise 2 million euros")!.problem!, /in dollars/);
  assert.ok(NUMBERS.length + NO_NUMBER.length + FOR_AI.length >= 100);
});

test("other questions are no what-ifs", () => {
  for (const q of FOR_AI) assert.equal(says(q), null, `${q}: ${JSON.stringify(says(q))}`);
});

test("with AI on, only a clear what-if stays with the forecast. The others go to the model", () => {
  for (const [q, expected] of NUMBERS) if (!expected.source.includes("today")) assert.ok(isWhatIf(q), q);
  for (const q of [...NO_NUMBER, ...FOR_AI]) assert.ok(!isWhatIf(q), q);
  // Without AI, the same sentence says why there is no number.
  assert.ok(NO_NUMBER.every(canLookUp) && !FOR_AI.some(canLookUp));
});

test("a raise that comes after the cash is gone isn't told as if it arrives", () => {
  const poor = { ...m, cash_on_hand: 200_000, net_burn: 50_000 } as Metrics;
  const read = readWhatIf("what if we raise $2M in May", today)!;
  assert.ok("changes" in read);
  assert.match(answerWhatIf(read.changes, poor, EMPTY_PLAN, round, today), /^4 months\. .* Cash runs out before the raise arrives\./);
  assert.doesNotMatch(says("what if we raise 2m in June")!.answer!, /before the raise/);
});
