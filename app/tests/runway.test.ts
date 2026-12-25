import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Metrics } from "../src/lib/api.ts";
import { dateAfter, effectText, EMPTY_PLAN, forecast, forecastText, hiresToAdd, MAX_HIRES, MAX_MONTHLY, MAX_ONCE, monthKey, monthsAhead, monthsInWords, planLabel, planText, round1, roundTarget, startingPoint, underway, untilText, type Now, type Plan } from "../src/lib/runway.ts";

const today = new Date(2026, 11, 22);
const demo: Now = { cash: 1_450_000, burn: 93_580, mrr: 18_420 };
const plan = (p: Partial<Plan>): Plan => ({ ...EMPTY_PLAN, ...p });
const hire = (start: string, monthly = 12_000, id = "a") => ({ id, name: "", start, monthly });
const months = (now: Now, p: Plan = EMPTY_PLAN) => round1(forecast(now, p, today).months!);

test("the sample company matches Home: 15.5 months, 13.7 with one hire", () => {
  assert.equal(months(demo), 15.5);
  assert.equal(untilText(forecast(demo, EMPTY_PLAN, today), today), "Cash lasts until April 2028");
  assert.equal(months(demo, plan({ hires: [hire("2026-12")] })), 13.7);
});

test("a hire tried on Home is added once, however often it is carried over", () => {
  const one = plan({ hires: [hire("2026-12")] });
  assert.equal(hiresToAdd(EMPTY_PLAN, { hires: 1, cost: 12_000 }, today), 1);
  assert.equal(hiresToAdd(one, { hires: 1, cost: 12_000 }, today), 0);
  assert.equal(hiresToAdd(one, { hires: 3, cost: 12_000 }, today), 2);
  assert.equal(hiresToAdd(one, { hires: 1, cost: 9_000 }, today), 1);
  assert.equal(hiresToAdd(one, { hires: 60, cost: 9_000 }, today), 49);
  assert.equal(hiresToAdd(one, {}, today), 0);
});

test("the app and the server allow the same plan", () => {
  const server = readFileSync(new URL("../../api/app/routes/runway.py", import.meta.url), "utf8");
  assert.equal(Number(server.match(/monthly: .*le=([\de]+)/)![1]), MAX_MONTHLY);
  assert.equal(Number(server.match(/amount: .*le=([\de]+)/)![1]), MAX_ONCE);
  assert.equal(Number(server.match(/hires: .*max_length=(\d+)/)![1]), MAX_HIRES);
});

test("steady burn is cash divided by burn, whatever day it is", () => {
  for (const day of [1, 15, 28, 31]) {
    for (const [cash, burn] of [[100, 40], [1000, 10], [5, 30], [120, 10]]) {
      const f = forecast({ cash, burn, mrr: 0 }, EMPTY_PLAN, new Date(2027, 0, day));
      assert.ok(Math.abs(f.months! - cash / burn) < 1e-6, `${cash}/${burn} on day ${day}`);
    }
  }
});

test("a hire costs nothing before the 1st of the start month", () => {
  // 10 of 31 days left in December, then January at 100 and 200 a month from February.
  const f = forecast({ cash: 1000, burn: 100, mrr: null }, plan({ hires: [hire("2027-02", 100)] }), today);
  assert.ok(Math.abs(f.months! - (10 / 31 + 1 + (1000 - (10 / 31 + 1) * 100) / 200)) < 1e-9);
});

test("growth compounds on today's revenue, and can make the company profitable", () => {
  const f = forecast({ cash: 1000, burn: 100, mrr: 100 }, plan({ growth_pct: 10 }), today);
  assert.equal(f.months, null);
  assert.equal(forecastText(f), "Doesn't run out");
  assert.equal(untilText(f, today), "Money in covers costs from August 2027"); // 1.1 ** 8 is the first above 2
  assert.ok(Math.abs(f.starts[2].cash - (1000 - (10 / 31) * 100 - 90)) < 1e-9);
  assert.ok(months({ cash: 1000, burn: 100, mrr: 100 }, plan({ growth_pct: -10 })) < 10);
});

test("a raise counts only when it arrives before the cash is gone", () => {
  const now = { cash: 300, burn: 100, mrr: null };
  assert.equal(months(now, plan({ raise: { amount: 200, month: "2027-02" } })), 5);
  const late = plan({ raise: { amount: 200, month: "2027-09" } });
  assert.equal(months(now, late), 3);
  assert.equal(effectText(now, late, "raise", today), "Cash runs out before it arrives.");
});

test("a one-off cost that is more than the cash ends the runway that month", () => {
  const f = forecast({ cash: 1000, burn: -10, mrr: 100 }, plan({ one_off: { amount: 5000, month: "2027-01" } }), today);
  assert.equal(untilText(f, today), "Cash lasts until January 2027");
  assert.equal(f.line.at(-1)!.cash, 0);
});

test("no cash, profitable and very long runway each say so", () => {
  const text = (now: Now) => [forecastText(forecast(now, EMPTY_PLAN, today)), untilText(forecast(now, EMPTY_PLAN, today), today)];
  assert.deepEqual(text({ cash: 0, burn: 100, mrr: null }), ["0.0 mo", "No cash left"]);
  assert.deepEqual(text({ cash: -50, burn: 100, mrr: null }), ["0.0 mo", "No cash left"]);
  assert.deepEqual(text({ cash: 0, burn: -5, mrr: null }), ["Profitable", "Cash isn't running out"]);
  assert.deepEqual(text({ cash: 1e6, burn: 100, mrr: null }), ["10+ years", "Cash lasts more than 10 years"]);
  assert.equal(months({ cash: 0, burn: 100, mrr: null }, plan({ raise: { amount: 500, month: "2026-12" } })), 5);
});

test("each item is measured against the same plan without it", () => {
  const p = plan({ hires: [hire("2026-12"), hire("2020-01", 9999, "old"), hire("2027-03", 0, "blank")] });
  assert.equal(effectText(demo, p, { hire: "a" }, today), "Takes 1.8 months off.");
  assert.equal(effectText(demo, p, { hire: "old" }, today), "In the past, so it's already in today's numbers.");
  assert.equal(effectText(demo, p, { hire: "blank" }, today), null);
  assert.equal(months(demo, p), 13.7);
  assert.equal(effectText(demo, plan({ growth_pct: 20 }), "growth_pct", today), "With it, cash doesn't run out.");
});

test("bank numbers win over typed-in ones, and missing ones are not guessed", () => {
  const m = { connected: true, error: null, mrr: 20, runway_months: null, cash_on_hand: 100, monthly_expenses: 50 } as Metrics;
  assert.deepEqual(startingPoint(m), { cash: 100, burn: 30, mrr: 20 });
  assert.equal(startingPoint({ ...m, net_burn: 45 })!.burn, 45);
  assert.equal(startingPoint({ ...m, cash_on_hand: null }), null);
  assert.equal(startingPoint({ ...m, cash_on_hand: 0 })!.cash, 0);
});

test("a hire that makes the raise come too late says why", () => {
  const p = plan({ hires: [hire("2026-12")], raise: { amount: 500_000, month: "2027-06" } });
  assert.equal(effectText({ cash: 300_000, burn: 45_000, mrr: null }, p, { hire: "a" }, today), "Takes 12.5 months off, because cash runs out before the raise.");
});

test("months count across years", () => {
  assert.equal(monthKey(today, 1), "2027-01");
  assert.equal(monthsAhead("2027-01", today), 1);
  assert.equal(monthsAhead("2026-11", today), -1);
  assert.equal(dateAfter(0, today).getMonth(), 11);
  assert.equal(monthKey(dateAfter(10 / 31, today)), "2027-01");
  assert.equal(monthKey(new Date(2027, 0, 31), 1), "2027-02");
});

test("spending that rises month by month shortens runway, and steady spending changes nothing", () => {
  const steady = { cash: 2000, burn: 100, mrr: null };
  const rising = { ...steady, extra: [6, 12, 18, 24, 30, 36] };
  assert.equal(months({ ...steady, extra: [] }), 20);
  assert.ok(months(rising) < 17 && months(rising) > 15);
  // The same months the server gets: see test_views.py.
  const day = new Date(2026, 11, 22);
  assert.ok(Math.abs(forecast(rising, EMPTY_PLAN, day).months! - 15.45303605313093) < 1e-9);
  // Not burning today, but spending is on its way up.
  assert.notEqual(forecast({ cash: 1000, burn: 0, mrr: null, extra: [50] }, EMPTY_PLAN, day).months, null);
});

test("the projection only counts when there is a trend", () => {
  const m = { mrr: 0, cash_on_hand: 100, monthly_expenses: 50, net_burn: 50 } as Metrics;
  const spending = (trend_pct: number) => ({ history: [], window_days: 90, projection: { trend_pct, months: [{ month: "2027-01", out: 55 }] } });
  assert.equal(startingPoint({ ...m, spending: spending(0) })!.extra, undefined);
  assert.deepEqual(startingPoint({ ...m, spending: spending(10) })!.extra, [5]);
});

test("the same edges as the server: overdrawn, empty and rising, very long", () => {
  // See test_money.py.
  const day = new Date(2026, 11, 24);
  assert.equal(forecast({ cash: -5, burn: -100, mrr: null }, EMPTY_PLAN, day).months, 0);
  assert.ok(Math.abs(forecast({ cash: 0, burn: 0, mrr: null, extra: [50] }, EMPTY_PLAN, day).months! - 8 / 31) < 1e-9);
  assert.deepEqual([monthsInWords(1), monthsInWords(15.5), monthsInWords(10_000)], ["1 month", "15.5 months", "10+ years"]);
});

test("revenue in another currency isn't set against dollars", () => {
  const m = { mrr: 900, currency: "eur", cash_on_hand: 100, monthly_expenses: 50, net_burn: 50 } as Metrics;
  assert.equal(startingPoint({ ...m, cash_source: "mercury" })!.mrr, null);
  const typed = startingPoint({ ...m, cash_source: "manual", net_burn: null, mrr: 1_500_000, currency: "jpy" } as unknown as Metrics)!;
  assert.deepEqual([typed.mrr, typed.burn], [null, 50]);
});

test("a plan says what of it counts, and a raise in it isn't in the bank", () => {
  const p = plan({ hires: [hire("2026-12"), hire("2027-03", 9000, "b"), hire("2020-01", 9000, "old"), hire("2027-01", 0, "blank")], raise: { amount: 4e6, month: "2027-06" } });
  assert.equal(planText(p, demo, today), "2 hires and a $4,000,000 raise");
  assert.equal(planLabel(p, today), "With your plan, once $4,000,000 arrives");
  assert.equal(planLabel({ ...p, raise: { amount: 4e6, month: "2026-11" } }, today), "With your plan");
  assert.equal(planText(plan({ growth_pct: 3 }), { ...demo, mrr: null }, today), "");
  assert.equal(planText(EMPTY_PLAN, demo, today), "");
});

test("a round is under way when the mail or the founder says so, and the founder has the last word", () => {
  const raise = (value: string | null, by: string | null, stages: string[] = [], committed = 0) => ({ round: { value, by, from: null }, target: { value: 4e6, by: "email", from: null }, committed, investors: stages.map((stage) => ({ stage })) }) as unknown as Parameters<typeof underway>[0] & Parameters<typeof roundTarget>[0];
  assert.ok(underway(raise("Seed", "email")) && underway(raise(null, null, ["diligence"])) && underway(raise(null, null, [], 50_000)));
  assert.ok(!underway(raise(null, null, ["contacted", "meeting", "passed"])) && !underway(raise(null, "you", ["committed"], 50_000)));
  assert.deepEqual([roundTarget(raise("Seed", "email")), roundTarget(raise(null, "you"))], [4e6, null]);
});
