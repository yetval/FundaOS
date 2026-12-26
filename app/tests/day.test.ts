import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Brief, EmailSummary, MeetingPrep, Metrics } from "../src/lib/api.ts";
import { FIRST_QUESTIONS, isQuestion, matches, order, start } from "../src/lib/commands.ts";
import { factsFor, headline, issueLike, looksLikeBug, planDay } from "../src/lib/day.ts";

const now = new Date("2026-12-22T12:00:00Z");
const mail = (id: string, from_email: string, subject = "Hi") => ({ id, from_email, from_name: from_email.split("@")[0], subject, lane: "urgent", status: "new" }) as EmailSummary;
const priya = mail("1", "priya@brightpath.io", "CSV export still timing out?");
const dana = mail("2", "Dana@northside.vc", "Quick metrics check");
const meeting = (over: Partial<MeetingPrep>): MeetingPrep => ({
  id: "m", title: "Check-in", start: "2026-12-22T16:00:00Z", end: "2026-12-22T16:30:00Z", location: null, link: null, attendees: [], kind: "customer", points: [],
  context: { emails: [], customers: [], pull_requests: [] }, ...over,
});
const withPriya = meeting({
  attendees: [{ email: "priya@brightpath.io", name: "Priya" }],
  context: {
    emails: [],
    customers: [{ name: "Brightpath", email: "priya@brightpath.io", plans: ["Growth"], mrr: 799 }],
    pull_requests: [{ number: 142, title: "Raise the timeout", url: "", merged: true }],
  },
});
const metrics = { mrr: 18420, mrr_change_pct: 4.1, currency: "usd", runway_months: 15.5 } as Metrics;
const known = { meetings: [withPriya], metrics, investors: ["dana@northside.vc"], now };

test("a customer's email carries their plan, the pull request and the next meeting", () => {
  const facts = factsFor(priya, known);
  assert.deepEqual(facts.map((f) => f.kind), ["customer", "code", "meeting"]);
  assert.deepEqual([facts[0].value, facts[0].note, facts[1].value], ["$799 a month", "Brightpath, Growth", "PR #142 merged"]);
});

test("a customer who pays in another currency isn't shown in the company's", () => {
  const paid = meeting({ attendees: withPriya.attendees, context: { ...withPriya.context, customers: [{ email: "priya@brightpath.io", mrr: 799, currency: "eur" }] } });
  assert.equal(factsFor(priya, { ...known, meetings: [paid] })[0].value, "€799 a month");
});

test("what a customer pays shows without a meeting, and once with one", () => {
  const customers = [{ name: "Brightpath", email: "PRIYA@brightpath.io", plans: ["Growth"], mrr: 799, currency: "usd" }];
  assert.deepEqual(factsFor(priya, { ...known, meetings: [], customers }).map((f) => f.value), ["$799 a month"]);
  assert.equal(factsFor(priya, { ...known, customers }).filter((f) => f.kind === "customer").length, 1);
  assert.deepEqual(factsFor(mail("9", "someone@else.io"), { ...known, meetings: [], customers }), []);
});

test("an investor's email carries the two numbers, whatever the case of the address", () => {
  assert.deepEqual(factsFor(dana, known).map((f) => f.value), ["$18,420 MRR", "15.5 months"]);
  assert.equal(factsFor(dana, { ...known, metrics: { ...metrics, mrr_change_pct: -2 } })[0].note, "Down 2% this week");
});

test("nothing is joined that no tool connected", () => {
  assert.deepEqual(factsFor(mail("3", "stranger@example.com"), known), []);
  // Someone else's plan in the same meeting isn't the sender's.
  const other = meeting({ attendees: [{ email: "x@y.co", name: null }], context: { emails: [], customers: [{ email: "boss@y.co", mrr: 50 }], pull_requests: [] } });
  assert.deepEqual(factsFor(mail("4", "x@y.co"), { ...known, meetings: [other] }).map((f) => f.kind), ["meeting"]);
  assert.deepEqual(factsFor(dana, { ...known, metrics: null }), []);
});

const sams = { repo: "lumenlabs/app", number: 151, title: "CSV export times out for workspaces over 50k rows", labels: [], assignee: "sam", comments: 4, created_at: "2026-12-21T12:00:00Z", url: "https://github.com/lumenlabs/app/issues/151" };

test("an email says who is on the same problem already", () => {
  const facts = factsFor(priya, { ...known, issues: [{ ...sams, number: 160, assignee: null }, sams] });
  assert.deepEqual(facts.map((f) => f.kind), ["customer", "code", "issue", "meeting"]);
  assert.deepEqual([facts[2].value, facts[2].note, facts[2].url], ["Issue #151, sam is assigned", `Similar: ${sams.title}`, sams.url]);
  assert.equal(factsFor(priya, { ...known, meetings: [], issues: [{ ...sams, assignee: null }] })[0].value, "Issue #151, no one is assigned");
  assert.equal(planDay(brief, { ...known, emails: [priya], issues: [sams] }).decisions[0].facts[2].kind, "issue");
  assert.deepEqual(factsFor(dana, { ...known, metrics: null, issues: [sams] }), []);
});

test("an issue is only matched to an email about the same problem, as on the server", () => {
  const cases = JSON.parse(readFileSync(new URL("../../api/tests/issue_matches.json", import.meta.url), "utf8")) as Record<"same" | "different", [string | null, string][]>;
  for (const [subject, title] of cases.same) assert.ok(issueLike(subject, [{ title, assignee: null }]), `${subject} / ${title}`);
  // When the subject says nothing, the email does.
  assert.ok(issueLike("Quick question", [{ title: "Crash on settings page when changing plan", assignee: null }], "Hi. The settings page crashes when I change my plan."));
  assert.equal(issueLike("Contract", [sams], "There's a small error in clause 4, can you resend the PDF?"), null);
  for (const [subject, title] of cases.different) assert.equal(issueLike(subject, [{ title, assignee: null }]), null, `${subject} / ${title}`);
});

test("a meeting that is over says so, and the next one wins", () => {
  const early = meeting({ id: "e", title: "Early", start: "2026-12-22T09:00:00Z", end: "2026-12-22T09:30:00Z", attendees: withPriya.attendees });
  assert.match(factsFor(priya, { ...known, meetings: [early] })[0].note, /Early, over/);
  assert.equal(factsFor(priya, { ...known, meetings: [early, withPriya] }).at(-1)!.note, "Check-in");
});

const brief: Brief = {
  id: 7, created_at: now.toISOString(), headline: "2 things need you today.", written_by: "rules",
  items: [
    { title: "Reply to Priya", detail: "CSV", kind: "email", priority: "high", ref_id: "1" },
    { title: "Reply to Dana", detail: "Metrics", kind: "email", priority: "high", ref_id: "2" },
    { title: "API was down", detail: "7 min", kind: "system", priority: "medium", ref_id: "1" },
    { title: "2 people are waiting", detail: "M and J", kind: "email", priority: "medium", ref_id: "3" },
    { title: "Since yesterday", detail: "MRR up $142.", kind: "metric", priority: "low", ref_id: null },
    { title: "3 pull requests merged", detail: "", kind: "code", priority: "low", ref_id: null },
  ],
};

test("the day leads with what is open", () => {
  const day = planDay(brief, { ...known, emails: [priya, dana] });
  assert.deepEqual(day.decisions.map((d) => d.title), ["CSV export still timing out?", "Quick metrics check"]);
  assert.deepEqual(day.rest.map((r) => r.title), ["API was down", "2 people are waiting", "3 pull requests merged"]);
  assert.equal(day.since?.detail, "MRR up $142.");
});

test("answered mail leaves the day, and the headline counts down", () => {
  const day = planDay(brief, { ...known, emails: [dana] });
  assert.deepEqual(day.decisions.map((d) => d.item.ref_id), ["2"]);
  const all = { headline: "", checked: ["email", "revenue"], missing: [], failed: [] };
  assert.deepEqual([headline(2, 2, all), headline(1, 2, all), headline(0, 2, all), headline(0, 0, all)], ["2 things need you today", "1 thing needs you today", "That's everything for today", "Nothing needs you right now"]);
  assert.equal(headline(0, 2, all, 2), "Nothing urgent. 2 people are waiting on a reply");
});

test("urgent mail that came after the brief still counts, and the waiting line follows the inbox", () => {
  const omar = mail("9", "omar@acme.co", "Production login is broken");
  const waiting = (id: string) => ({ ...mail(id, `p${id}@x.co`), lane: "reply" }) as EmailSummary;
  const real = { ...brief, items: brief.items.map((i) => (i.ref_id === "3" ? { ...i, title: "2 people are waiting on a reply" } : i)) };
  const day = planDay(real, { ...known, emails: [omar, waiting("3"), waiting("4"), waiting("5")] });
  assert.deepEqual(day.decisions.map((d) => d.item.ref_id), ["9"]);
  assert.equal(day.rest.find((r) => r.kind === "email")?.title, "3 people are waiting on a reply");
  // Behind the brief's "2 more urgent emails": each gets a row, so the first line can't leave one out.
  const grouped = { ...brief, items: [{ title: "2 more urgent emails", detail: "", kind: "email" as const, priority: "medium" as const, ref_id: "9", refs: ["9", "10"] }] };
  const all = planDay(grouped, { ...known, emails: [omar] });
  assert.deepEqual([all.decisions.map((d) => d.item.ref_id), all.rest], [["9"], []]);
  assert.equal(planDay(real, { ...known, emails: [] }).rest.some((r) => r.kind === "email"), false);
});

test("the headline never calls a day quiet that wasn't checked", () => {
  const known = { headline: "Written by the server.", checked: [] as string[], missing: ["gmail", "stripe"], failed: [] as string[] };
  assert.equal(headline(0, 0, known), "Nothing is linked yet");
  assert.equal(headline(0, 0, { ...known, checked: ["revenue", "cash"], missing: ["gmail"] }), "Nothing urgent in your revenue. Email isn't linked yet");
  assert.equal(headline(0, 0, { ...known, checked: ["cash"], missing: ["gmail"] }), "Email isn't linked yet");
  assert.equal(headline(0, 1, { ...known, checked: ["revenue"], missing: [], failed: ["Gmail", "Mercury"] }), "Gmail and Mercury didn't answer, so this may be incomplete");
  assert.equal(headline(1, 1, { ...known, failed: ["Gmail"] }), "1 thing needs you today");
  // A server from before this was kept: its own words, not a guess.
  assert.equal(headline(0, 0, { headline: "Connect an account and your brief starts here." }), "Connect an account and your brief starts here");
});

test("the fix button leads on bug reports, not on an investor's question", () => {
  assert.ok(looksLikeBug(priya));
  assert.ok(looksLikeBug({ subject: "Help", body: "I can't log in since this morning" }));
  assert.ok(!looksLikeBug({ subject: "Quick metrics check before Thursday partner meeting", body: "Could you send current MRR, recent growth and runway?" }));
  for (const subject of ["Quote for 500 seats", "$500 credit on our plan", "Can we sit down on Thursday?", "Nail down pricing for next year", "Trial and error", "I'm down for lunch", "Down to two vendors"]) assert.ok(!looksLikeBug({ subject }), subject);
  for (const subject of ["Your API returns 502", "The site is down", "Import is stuck at 90%", "Getting a 500 on upload", "HTTP 503 since noon"]) assert.ok(looksLikeBug({ subject }), subject);
  assert.ok(!looksLikeBug({ subject: "Enterprise plan + SSO pricing?", body: "Before we roll out to 120 seats, do you support SAML SSO?" }));
});

test("⌘K goes places first, and asks when it reads like a question", () => {
  const groups = { commands: ["go"], mail: ["mail"], ask: ["ask"] };
  assert.deepEqual(order("inbox", groups), ["go", "mail", "ask"]);
  assert.equal(order("how much runway do we have", groups)[0], "ask");
  assert.ok(isQuestion("runway?") && !isQuestion("runway") && !isQuestion("who") && !isQuestion("show"));
  assert.ok(!isQuestion("will smith") && isQuestion("will we run out of money?"));
  assert.ok(matches("Dana: Follow-up on terms", "follow-up") && matches("Sean O'Brien: Hi", "o'brien") && matches("PR #142", "#142"));
  assert.ok(matches("Go to Investor update", "inv up") && matches("Go to Inbox", "inbox") && !matches("Go to Inbox", "box"));
});

test("⌘K opens on a few questions, then where to go, then what to do", () => {
  const pages = [{ to: "/", label: "Home" }, { to: "/inbox", label: "Inbox" }];
  const list = start("/inbox", { ask: ["q1", "q2", "q3", "q4"], pages, actions: ["add"] });
  assert.equal(FIRST_QUESTIONS, 3);
  assert.deepEqual(list, ["q1", "q2", "q3", pages[0], "add"]);
  assert.equal(start("/settings", { ask: [], pages, actions: [] }).length, 2);
});

test("the people waiting are counted, not their emails", () => {
  const thread = ["1", "2", "3"].map((id) => ({ ...mail(id, id === "2" ? "PRIYA@x.co" : "priya@x.co"), lane: "reply" }) as EmailSummary);
  const waiting: Brief = { ...brief, items: [{ title: "3 people are waiting on a reply", detail: "", kind: "email", priority: "medium", ref_id: "1", refs: ["1", "2", "3"] }] };
  const [line] = planDay(waiting, { ...known, metrics: null, emails: [...thread, { ...mail("4", "omar@y.co"), lane: "reply" } as EmailSummary] }).rest;
  assert.equal(line.title, "2 people are waiting on a reply");
  assert.deepEqual(line.refs, ["1", "2", "3", "4"]);
});

test("runway and outages in the brief are the ones of now", () => {
  const low = { title: "2.9 months of runway left", detail: "", kind: "metric" as const, priority: "high" as const, ref_id: "runway" };
  const down = { title: "Website is down", detail: "", kind: "system" as const, priority: "high" as const, ref_id: "7" };
  const incident = { id: 7, monitor_id: 1, monitor: "Website", started_at: "2026-12-22T09:00:00Z", resolved_at: null, cause: "HTTP 503", summary: null, minutes_down: 12, watched: true };
  const at = (m: Partial<Metrics>, incidents: (typeof incident & { resolved_at: string | null })[], items: Brief["items"] = [low, down]) => {
    const day = planDay({ ...brief, items }, { ...known, emails: [], metrics: { cash_on_hand: 100_000, net_burn: 40_000, ...m } as Metrics, incidents });
    return [day.decisions.map((d) => d.title), day.rest.map((r) => r.title)];
  };
  assert.deepEqual(at({ runway_months: 15.4 }, []), [[], []]); // more cash, and the site was removed
  assert.deepEqual(at({ runway_months: 2.9 }, [incident]), [["2.9 months of runway left", "Website is down"], []]);
  assert.deepEqual(at({ runway_months: 7 }, [{ ...incident, resolved_at: "2026-12-22T09:12:00Z" }] as never), [[], ["7 months of runway left", "Website was down for 12 minutes"]]);
  assert.deepEqual(at({ runway_months: 2.9 }, [incident], []), [["Website is down", "2.9 months of runway left"], []]); // both since the brief was written
  const unknown = planDay({ ...brief, items: [low, down] }, { ...known, metrics: null, emails: [] });
  assert.equal(unknown.decisions.length, 2); // with nothing newer to go by, the brief stands
});
