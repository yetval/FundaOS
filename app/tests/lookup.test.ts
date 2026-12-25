import assert from "node:assert/strict";
import { test } from "node:test";
import { canLookUp, isWhatIf, lookUp, LOOKUPS } from "../src/lib/lookup.ts";
import { ROLES } from "../src/workspace/roles.ts";

const now = new Date("2026-12-24T12:00:00Z");
const known = { now, investors: [], sample: false };
const metrics = { connected: true, error: null, mrr: 18420, cash_on_hand: 1_450_000, monthly_expenses: 112_000, net_burn: 93_580, runway_months: 15.5, cash_source: "mercury", new_customers_30d: 17, churned_30d: 2 };
const runwayPlan = { plan: null };
/** Only what a test gives can be read. Anything else fails, so an answer can't come from the wrong place. */
const reads = (over: Record<string, unknown>) => new Proxy({}, { get: (_, name: string) => async () => (name in over ? over[name] : assert.fail(`read ${name}`)) }) as Parameters<typeof lookUp>[1];

test("every looked-up question is one that is offered, and the ones that take judgment wait for AI", () => {
  const offered = ROLES.flatMap((r) => r.questions);
  assert.ok(Object.keys(LOOKUPS).every((q) => offered.includes(q)));
  assert.deepEqual(offered.filter((q) => !canLookUp(q)), ["Any customers unhappy right now?", "Who are our biggest customers?"]);
  assert.ok(canLookUp("how much runway do we have") && !canLookUp("Who should we hire first?") && !canLookUp(""));
});

test("the runway answer has the number on screen, where it is from and the page about it", async () => {
  const a = await lookUp("How much runway do we have?", reads({ metrics, runwayPlan }), known);
  assert.match(a.content, /^15\.5 months\. Cash lasts until \w+ 2028, from \$1,450,000 in cash and \$93,580 net burn a month\.$/);
  assert.match(a.sources![0], /Mercury/);
  assert.equal(a.lookedUp!.to, "/runway");
  const none = await lookUp("How much runway do we have?", reads({ runwayPlan, metrics: { ...metrics, cash_on_hand: null } }), known);
  assert.match(none.content, /aren't filled in yet/);
  assert.equal(none.lookedUp!.to, "/settings?open=company");
});

test("what-ifs get the page's number without AI, and one that can't be read says so", async () => {
  const ask = (q: string, over = {}) => (assert.ok(canLookUp(q), q), lookUp(q, reads({ metrics, runwayPlan, ...over }), known));
  const two = await ask("how long does our cash last if we hire two people");
  assert.match(two.content, /^12\.3 months\. Cash lasts until January 2028/);
  assert.equal(two.lookedUp!.to, "/runway");
  assert.match((await ask("what if we hire two people every quarter")).content, /no number/);
  assert.match((await ask("what if we hire two people", { metrics: { ...metrics, cash_on_hand: null } })).content, /aren't filled in yet/);
  assert.ok(isWhatIf("what if we hire two people") && !isWhatIf("what if we hire a few people") && !isWhatIf("How much runway do we have?"));
});

test("the runway answer says what the plan makes of it, and when the plan didn't load", async () => {
  const hires = [{ id: "a", name: "", start: "2026-12", monthly: 12_000 }];
  const ask = (over: object) => lookUp("How much runway do we have?", reads({ metrics, ...over }), known).then((a) => a.content);
  assert.match(await ask({ runwayPlan: { plan: { hires, growth_pct: null, one_off: null, raise: null } } }), /^15\.5 months\..* With your plan: 13\.7 months\.$/);
  assert.match(await ask({}), /Your saved plan didn't load, so it isn't counted\.$/);
});

test("what isn't linked is said, not answered with a zero", async () => {
  const off = { connected: false, error: null, issues: [] };
  for (const [q, read] of [
    ["What are the most recent issues?", { issues: { down: [], reports: [], github: off } }],
    ["How many customers did we add this month?", { metrics: { ...metrics, connected: false } }],
    ["Which leads are waiting on us?", { leads: { mail: false, leads: [] } }],
    ["Which bugs are customers waiting on?", { issues: { down: [], reports: [], github: off }, leads: { mail: false, leads: [] } }],
  ] as const) {
    const a = await lookUp(q, reads(read), known);
    assert.match(a.content, /isn't linked/, q);
    assert.match(a.lookedUp!.to, /^\/settings\?open=/);
  }
  assert.match((await lookUp("Did anything go down in the last 7 days?", reads({ systems: { monitors: [], incidents: [] } }), known)).content, /No site is being watched/);
  await assert.rejects(lookUp("What are the most recent issues?", reads({ issues: { github: { connected: true, error: "GitHub isn't answering", issues: [] } } }), known), /isn't answering/);
});

test("an outage that goes on is told apart from one that ended", async () => {
  const incidents = [
    { monitor: "API", started_at: "2026-12-24T11:30:00Z", resolved_at: null },
    { monitor: "Website", started_at: "2026-12-23T11:00:00Z", resolved_at: "2026-12-23T11:07:00Z" },
  ];
  const a = await lookUp("Did anything go down in the last 7 days?", reads({ systems: { monitors: [{ name: "API" }], incidents } }), known);
  assert.match(a.content, /^Yes\. API is down now, for 30 minutes so far and Website was down for 7 minutes /);
});

test("an outage FundaOS slept through is only as long as it was seen, and a clean week is what was seen", async () => {
  const ask = (systems: object) => lookUp("Did anything go down in the last 7 days?", reads({ systems }), known).then((a) => a.content);
  const slept = { monitor: "API", started_at: "2026-12-23T20:00:00Z", resolved_at: "2026-12-24T08:00:00Z", minutes_down: 4, watched: false };
  assert.match(await ask({ monitors: [{ name: "API" }], incidents: [slept] }), /down for at least 4 minutes/);
  assert.equal(await ask({ monitors: [{ name: "API", last_checked_at: "2026-12-24T11:59:00Z" }], incidents: [] }), "None was seen on API. FundaOS only checks while it's open.");
  assert.match(await ask({ monitors: [{ name: "API", last_checked_at: null }], incidents: [] }), /isn't known/);
});

test("a list the server cut off is not a total", async () => {
  const issues = Array.from({ length: 100 }, (_, i) => ({ number: i, title: "t" }));
  const github = { connected: true, error: null, issues };
  assert.match((await lookUp("What are the most recent issues?", reads({ issues: { github } }), known)).content, /^At least 100 open issues/);
  assert.match((await lookUp("What are the most recent issues?", reads({ issues: { github: { ...github, issues: issues.slice(1) } } }), known)).content, /^99 open issues/);
});

test("mail marked done isn't waiting, and customers Stripe couldn't count aren't zero", async () => {
  const lead = { name: "Jo", wants: ["Demo"], email_id: "1", answered: false };
  assert.match((await lookUp("Which leads are waiting on us?", reads({ leads: { mail: true, leads: [{ ...lead, waiting: false }] } }), known)).content, /^None\./);
  await assert.rejects(lookUp("How many customers did we add this month?", reads({ runwayPlan, metrics: { ...metrics, new_customers_30d: null } }), known));
});

test("runway past ten years isn't a number, and a yes without an amount is told apart", async () => {
  const far = { ...metrics, cash_on_hand: 1e8, net_burn: 1000, runway_months: 100_000 };
  assert.match((await lookUp("How much runway do we have?", reads({ metrics: far }), known)).content, /^Cash lasts more than 10 years\. You have \$100,000,000 in cash/);
  assert.match((await lookUp("How much runway do we have?", reads({ runwayPlan, metrics: { ...metrics, runway_months: 1 } }), known)).content, /^1 month\./);
  const raise = { round: { value: "Seed" }, target: { value: 4e6 }, committed: 50_000, investors: [{ stage: "committed", amount: 50_000 }, { stage: "committed", amount: null }] };
  assert.equal((await lookUp("Where does the raise stand?", reads({ raise }), known)).content, "Seed: $50,000 of $4,000,000 is committed, and 1 investor said yes without an amount. 2 investors haven't passed.");
});
