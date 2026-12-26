import assert from "node:assert/strict";
import { test } from "node:test";
import type { Brief, EmailSummary, HomePromise } from "../src/lib/api.ts";
import { headline, planDay, reportsBug } from "../src/lib/day.ts";
import { assigned, changedSince, fingerprint, firstName, fixSeen, issueSays, partsOf, promisedRows, stageOf, waitingLine, type FixSeen } from "../src/lib/promises.ts";
import { agentPulse, type Pulse } from "../src/workspace/agentPulse.ts";

const at = "2026-12-22T12:00:00Z";
const mail = (over: Partial<EmailSummary> = {}) => ({ id: "1", from_name: "Priya Raman", from_email: "priya@brightpath.io", subject: "CSV export fails", lane: "urgent", status: "sent", snoozed: false, ...over }) as EmailSummary;
const promise = (over: Partial<HomePromise> = {}): HomePromise => ({
  id: 1, fix_email_id: null, fix_started_at: null, ready_at: null, commits: [], files: 0, shipped_at: null, pr: null, told_at: null, draft: null, draft_sources: [], email: mail(), email_ids: ["1"], ...over,
});
const none = new Map<string, FixSeen>();
const stage = (p: HomePromise, seen: FixSeen | null = null) => {
  const { words, step } = stageOf(p, p.email, seen);
  return [words, step];
};

test("each stage has its words and one next step", () => {
  const fixing = { fix_started_at: at, fix_email_id: "1" };
  const open = mail({ status: "new" });
  assert.deepEqual(stage(promise()), ["Replied, no fix yet", "fix"]);
  assert.deepEqual(stage(promise(fixing), "running"), ["Fix running", "open"]);
  assert.deepEqual(stage(promise({ ...fixing, email: open }), "running"), ["Fix running", "reply"]);
  // That files changed says nothing about whether it works, and less while the agent is at it.
  assert.deepEqual(stage(promise({ ...fixing, ready_at: at }), "running"), ["Fix running", "open"]);
  assert.deepEqual(stage(promise({ ...fixing, ready_at: at, email: open })), ["Files changed", "fixed"]);
  assert.deepEqual(stage(promise({ ...fixing, ready_at: at, fixed_at: at }), "running"), ["Fix ready", "shipped"]);
  assert.deepEqual(stage(promise({ ...fixing, ready_at: at, pr: { number: 151, title: "", url: "" } })), ["Merged in PR #151", "shipped"]);
  assert.deepEqual(stage(promise({ ...fixing, ready_at: at, shipped_at: at })), ["Shipped", "tell"]);
  assert.deepEqual(stage(promise({ shipped_at: at, pr: { number: 151, title: "", url: "" } })), ["Shipped in PR #151", "tell"]);
  assert.deepEqual(stage(promise({ shipped_at: at, told_at: at })), ["Priya has been told", null]);
});

test("what this computer can't tell is asked, and never called ready", () => {
  const fixing = promise({ fix_started_at: at, fix_email_id: "1" });
  assert.equal(fixSeen(fixing, none), "unknown");
  assert.deepEqual(stage(fixing, "unknown"), ["Fix started", "fixed"]);
  assert.deepEqual(stage(fixing, "same"), ["Nothing changed yet", "fix"]);
  assert.deepEqual(stage(fixing, "changed"), ["Files changed", "fixed"]);
  assert.equal(fixSeen(promise(), none), null);
});

test("done or snoozed mail keeps its promise, without asking for a reply", () => {
  for (const email of [mail({ status: "archived" }), mail({ status: "drafted", snoozed: true })]) {
    assert.deepEqual(stage(promise({ fix_started_at: at, email }), "running"), ["Fix running", "open"]);
  }
});

test("a fix started from an earlier email of the conversation still counts", () => {
  const p = promise({ email: mail({ id: "2" }), email_ids: ["2", "1"], fix_started_at: at, fix_email_id: "1" });
  assert.equal(fixSeen(p, new Map([["1", "running"]])), "running");
});

test("rows that need a click come first, and a reply still held has its row before the server knows", () => {
  const running = promise({ id: 1, fix_started_at: at });
  const shipped = promise({ id: 2, shipped_at: at, email: mail({ id: "9" }), email_ids: ["9"] });
  const held = { key: "5", email: mail({ id: "5" }), promiseId: null, bug: true };
  const rows = promisedRows([running, shipped], [held, { ...held, key: "6", email: mail({ id: "6" }), bug: false }], new Map([["1", "running"]]));
  assert.deepEqual(rows.map((r) => [r.key, r.stage.step]), [["p2", "tell"], ["p1", "open"], ["5", null]]);
  assert.equal(promisedRows([shipped], [{ key: "follow-up:2", email: mail({ id: "9" }), promiseId: 2, bug: false }], none)[0].stage.words, "Telling Priya");
  assert.equal(promisedRows([running], [{ ...held, email: mail() }], none).length, 1);
});

const quiet: Brief = { id: 1, created_at: at, headline: "Nothing urgent in your email today.", items: [], written_by: "rules", checked: ["email", "revenue"], missing: [], failed: [] };

test("the day is never called quiet while someone waits on a fix", () => {
  const line = waitingLine([promise()]);
  assert.equal(line, "Priya Raman is still waiting on a fix");
  for (const over of [{}, { missing: ["gmail"] }, { checked: undefined }, { checked: [] }, { failed: ["Stripe"] }]) {
    for (const written of [0, 2]) for (const replies of [0, 3]) assert.equal(headline(0, written, { ...quiet, ...over }, replies, line), line);
  }
  assert.equal(headline(1, 1, quiet, 0, line), "1 thing needs you today");
  assert.equal(waitingLine([promise(), promise()]), "Priya Raman is still waiting on 2 fixes");
  assert.equal(waitingLine([promise(), promise({ email: mail({ from_email: "sam@x.co" }) })]), "2 customers are still waiting on a fix");
  assert.equal(waitingLine([promise({ shipped_at: at })]), "Priya Raman hasn't heard that it's fixed");
});

test("a customer with a promise has one row, whatever else the brief holds about them", () => {
  const brief = { ...quiet, items: [
    { title: "Reply to Priya", detail: "", kind: "email", priority: "high", ref_id: "1" },
    { title: "2 people are waiting on a reply", detail: "", kind: "email", priority: "medium", ref_id: "2", refs: ["2", "3"] },
  ] } as Brief;
  const emails = [mail({ status: "new" }), mail({ id: "2", lane: "reply", status: "new" }), mail({ id: "3", lane: "reply", status: "new", from_name: "Marcus" }), mail({ id: "4", status: "new" })];
  const day = planDay(brief, { emails, meetings: [], metrics: null, investors: [], now: new Date(at), promises: [promise({ email_ids: ["1", "2", "4"] })] });
  assert.deepEqual([day.decisions, day.rest.map((r) => r.title)], [[], ["1 person is waiting on a reply"]]);
});

test("a thank-you under a bug's subject promises nothing", () => {
  assert.equal(reportsBug({ subject: "CSV export still timing out?", body: "Hi" }), true);
  assert.equal(reportsBug({ subject: "Re: CSV export still timing out?", body: "Perfect, thanks!\n\nOn Tue, Dec 22, 2026 at 9:00 AM Priya wrote:\n> it failed again" }), false);
  assert.equal(reportsBug({ subject: "Re: CSV export still timing out?", body: "It failed again just now" }), true);
  assert.equal(reportsBug({ subject: "Lunch?", body: "Thursday" }), false);
});

test("a first name, or none when it can't be told", () => {
  assert.deepEqual([firstName(mail()), firstName(mail({ from_name: "Okafor, Dana" })), firstName(mail({ from_name: null }))], ["Priya", "them", "them"]);
});

test("only a change since the fix began makes it ready, and not what lay in the repo before", () => {
  const nothing = { commits: [], files: [], diff: "" };
  const mess = { commits: [], files: ["notes.txt"], diff: "+todo" };
  const work = { commits: [], files: ["notes.txt", "src/export.js"], diff: "+todo +fix" };
  assert.equal(changedSince({ before: fingerprint(nothing) }, nothing), false);
  assert.equal(changedSince({ before: fingerprint(nothing) }, work), true);
  assert.equal(changedSince({ before: fingerprint(mess) }, mess), false);
  assert.equal(changedSince({ before: fingerprint(mess) }, work), true);
  assert.equal(changedSince({ before: fingerprint(mess) }, { ...nothing, commits: ["Fix the export"] }), true);
  assert.equal(changedSince({ before: fingerprint(mess) }, nothing), null); // cleaned up by someone
  assert.equal(changedSince({}, mess), null); // a fix from before the repo's state was kept
});

test("a fix on another computer says whose it is, until nothing was heard from there", () => {
  const claim = { id: "c", who: "Sam", mine: false, state: "fixing" as const, fixed: false, started_at: at, seen_at: at, lapsed: false, email_id: "1", name: "Priya", subject: null };
  const p = promise({ fix_started_at: at, claim });
  assert.deepEqual(stage(p, "unknown"), ["Sam is fixing this", "open"]);
  assert.deepEqual(stage(promise({ ...p, email: mail({ status: "new" }) }), "unknown"), ["Sam is fixing this", "reply"]);
  assert.deepEqual(stage(promise({ ...p, claim: { ...claim, mine: true } }), "running"), ["Fix running", "open"]);
  assert.deepEqual(stage(promise({ ...p, claim: { ...claim, lapsed: true } }), "unknown"), ["Fix started", "fixed"]);
  assert.deepEqual(stage(promise({ ...p, ready_at: at, claim: { ...claim, state: "changed" } }), "unknown"), ["Files changed", "fixed"]);
});

test("the founder is only asked which commits are the fix when more than one thing can be", () => {
  const commit = (id: string, mine = true) => ({ id, subject: id, mine });
  const alone = { theirs: new Set<string>(), openTheirs: false, clean: true };
  const ask = (work: Parameters<typeof partsOf>[0], more = {}) => {
    const { parts, clear } = partsOf(work, { ...alone, ...more });
    return [clear, parts.map((p) => `${p.likely ? "+" : "-"}${p.id ?? p.label}`).join(" ")];
  };
  assert.deepEqual(ask({ commits: [], open: ["a"] }), [true, "+1 file not committed yet"]);
  assert.deepEqual(ask({ commits: [commit("fix")], open: [] }), [true, "+fix"]);
  assert.deepEqual(ask({ commits: [commit("fix")], open: ["a", "b"] }), [false, "+fix +2 files not committed yet"]);
  assert.deepEqual(ask({ commits: [commit("fix"), commit("readme", false)], open: [] }), [false, "+fix -readme"]); // it came with a pull
  assert.deepEqual(ask({ commits: [commit("readme", false)], open: [] }), [false, "-readme"]);
  assert.deepEqual(ask({ commits: [commit("ana"), commit("tom")], open: [] }, { theirs: new Set(["ana"]) }), [false, "-ana +tom"]); // another fix since
  assert.deepEqual(ask({ commits: [], open: ["a"] }, { openTheirs: true }), [false, "-1 file not committed yet"]);
  assert.deepEqual(ask({ commits: [], open: ["a"] }, { clean: false }), [false, "+1 file not committed yet"]); // some of it lay there before
  assert.deepEqual(ask({ commits: [], open: [] }), [false, ""]);
});

test("who is on an issue is only what GitHub says", () => {
  const now = { state: "open", closed_at: null, assignees: [] as string[], you: "alex", pull_requests: [], branches: [] as string[] };
  const says = (more: object) => issueSays(151, { ...now, ...more }, () => "2h ago");
  const pr = (by: string | null) => ({ number: 160, title: "t", by, url: "u" });
  assert.deepEqual(says({}), { text: "No one is assigned, and there's no open pull request.", taken: false });
  assert.deepEqual(says({ assignees: ["alex"] }), { text: "You're assigned.", taken: false });
  assert.deepEqual(says({ assignees: ["alex", "sam"] }), { text: "Sam and you are assigned.", taken: true });
  assert.deepEqual(says({ pull_requests: [pr("sam")] }), { text: "No one is assigned. PR #160 is open for it, by sam.", taken: true });
  assert.deepEqual(says({ assignees: ["alex"], pull_requests: [pr("alex")] }), { text: "You're assigned. PR #160 is open for it, by you.", taken: false });
  assert.deepEqual(says({ branches: ["sam/151"] }), { text: "No one is assigned. Branch sam/151 exists.", taken: true });
  assert.deepEqual(says({ state: "closed", closed_at: at }), { text: "Issue #151 was closed 2h ago.", taken: true });
  assert.equal(assigned({ assignee: "sam" }), "sam is assigned"); // from an older server
});

test("an agent that ended, or was never there, isn't running", () => {
  const run = (...busy: boolean[]) => busy.reduce<[Pulse | undefined, number]>(([p, t], b) => [agentPulse(p, b, t), t + 2000], [undefined, 0])[0]!.ended;
  assert.equal(run(false, false), false); // the shell is still starting
  assert.equal(run(...Array<boolean>(10).fill(false)), false);
  assert.equal(run(...Array<boolean>(11).fill(false)), true); // not found
  assert.equal(run(false, true, true, false), false); // between two programs
  assert.equal(run(false, true, true, false, false), true);
  assert.equal(run(true, false, false, true), false); // started again by hand
});
