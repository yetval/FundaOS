import assert from "node:assert/strict";
import { test } from "node:test";
import { canLookUp, lookUp, LOOKUPS } from "../src/lib/lookup.ts";
import { ROLES } from "../src/workspace/roles.ts";

const now = new Date("2026-12-24T12:00:00Z");
const known = { now, investors: [], sample: false };
const metrics = { connected: true, error: null, mrr: 18420, cash_on_hand: 1_450_000, monthly_expenses: 112_000, net_burn: 93_580, runway_months: 15.5, cash_source: "mercury", new_customers_30d: 17, churned_30d: 2 };
/** Only what a test gives can be read. Anything else fails, so an answer can't come from the wrong place. */
const reads = (over: Record<string, unknown>) => new Proxy({}, { get: (_, name: string) => async () => (name in over ? over[name] : assert.fail(`read ${name}`)) }) as Parameters<typeof lookUp>[1];

test("every looked-up question is one that is offered, and the ones that take judgment wait for AI", () => {
  const offered = ROLES.flatMap((r) => r.questions);
  assert.ok(Object.keys(LOOKUPS).every((q) => offered.includes(q)));
  assert.deepEqual(offered.filter((q) => !canLookUp(q)), ["Any customers unhappy right now?", "Who are our biggest customers?"]);
  assert.ok(canLookUp("how much runway do we have") && !canLookUp("How much runway would we have with two hires?") && !canLookUp(""));
});

test("the runway answer has the number on screen, where it is from and the page about it", async () => {
  const a = await lookUp("How much runway do we have?", reads({ metrics }), known);
  assert.match(a.content, /^15\.5 months\. Cash lasts until \w+ 2028, from \$1,450,000 in cash and \$93,580 net burn a month\.$/);
  assert.match(a.sources![0], /Mercury/);
  assert.equal(a.lookedUp!.to, "/runway");
  const none = await lookUp("How much runway do we have?", reads({ metrics: { ...metrics, cash_on_hand: null } }), known);
  assert.match(none.content, /aren't filled in yet/);
  assert.equal(none.lookedUp!.to, "/settings?open=company");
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
