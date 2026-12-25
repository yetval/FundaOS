import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, readAnswer, unsure } from "../src/lib/answers.ts";
import { sendProblem } from "../src/lib/drafts.ts";
import { doubtOf, stateOf, whatWent, type Doubt } from "../src/lib/whatWent.ts";

const UNKNOWN = "The connection dropped while sending, so this email may or may not have gone out. Look in Sent in Gmail before you send it again.";
const answered = (status: number, body: object) => {
  try {
    return readAnswer(status, JSON.stringify(body), { reading: false });
  } catch (e) {
    return e as ApiError;
  }
};
const mark = (state: "sending" | "unknown" | "went_out") => ({ state, at: null, body: "On it" });

test("only an answer that says no is a no", () => {
  const cases: [Doubt, unknown][] = [
    ["none", answered(400, { detail: "Not sent. It says the same as the reply you already sent." })],
    ["none", answered(409, { detail: "gmail is not connected", code: "not_connected", provider: "gmail" })],
    ["none", answered(502, { detail: "Not sent. Gmail turned the email down (550).", code: "provider_error" })],
    ["unknown", answered(502, { detail: UNKNOWN, code: "provider_error" })],
    ["not_saved", answered(500, { detail: "It went out, but FundaOS couldn't write that down.", code: "sent_not_saved" })],
    ["refused", answered(409, { detail: "This reply is already being sent" })],
    ["lost", answered(500, { detail: "FundaOS had a problem. Try again in a moment.", code: "trouble" })],
    ["lost", answered(502, {})],
    ["lost", unsure("The server took too long to answer.")],
    ["lost", new ApiError(0, "Can't reach the FundaOS server", "offline")],
  ];
  for (const [doubt, error] of cases) {
    assert.equal(doubtOf(error as ApiError), doubt, String((error as Error).message));
    assert.equal(/wasn't sent/.test(sendProblem(error as ApiError, "Dana")), doubt === "none" || doubt === "refused", String((error as Error).message));
  }
});

test("without a mark it wasn't sent, unless the server is one that keeps none", () => {
  assert.deepEqual([stateOf(null), stateOf(undefined), stateOf(undefined, true)], ["no", "unknown", "going"]);
  assert.deepEqual([stateOf(mark("sending")), stateOf(mark("unknown")), stateOf(mark("went_out"))], ["going", "unknown", "not_saved"]);
});

test("a first reply is judged by its email", () => {
  const o = { promiseId: null, text: "On it" };
  const email = { status: "new" as const, draft: "On it", send: null };
  assert.equal(whatWent(email, null, o), "no");
  assert.equal(whatWent({ ...email, send: mark("unknown") }, null, o), "unknown");
  assert.equal(whatWent({ ...email, send: mark("sending") }, null, o), "going");
  assert.equal(whatWent({ ...email, status: "sent" }, null, o), "sent");
  assert.equal(whatWent({ ...email, status: "sent", draft: "Else" }, null, o), "other");
  assert.equal(whatWent({ status: "new", draft: "On it", sending: false }, null, o), "unknown"); // an older server
});

test("a follow-up is judged by its promise, not by what else is in the email", () => {
  const o = { promiseId: 7, text: "It's live" };
  const email = { status: "sent" as const, draft: "It's live", send: null, follow_ups: [] };
  const p = { id: 7, told_at: null, send: null };
  assert.equal(whatWent(email, [p], o), "no"); // the first reply says the same
  assert.equal(whatWent(email, [{ ...p, send: mark("went_out") }], o), "not_saved");
  const told = { ...email, draft: "On it", follow_ups: [{ body: "It's live", sent_at: "" }] };
  assert.equal(whatWent(told, [{ ...p, told_at: "2026-12-25" }], o), "sent");
  assert.equal(whatWent(told, [{ ...p, told_at: "2026-12-25" }], { ...o, text: "Mine" }), "other");
  // Told and seen, dropped, or a list that didn't load.
  assert.equal(whatWent(told, [], o), "sent");
  assert.equal(whatWent(told, null, { ...o, text: "Mine" }), "unknown");
});
