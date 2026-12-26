import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, cutOff, readAnswer } from "../src/lib/answers.ts";

const read = (status: number, body: string, needs: string[] = []) => readAnswer(status, body, { reading: true, needs });
const send = (status: number, body: string) => readAnswer(status, body, { reading: false });
const problem = (fn: () => unknown): ApiError => {
  try {
    fn();
  } catch (e) {
    return e as ApiError;
  }
  return assert.fail("no error");
};

test("an answer that can't be read, or lacks what the screen needs, is an error and never data", () => {
  assert.deepEqual(read(200, '{"monitors":[],"incidents":[]}', ["monitors", "incidents"]), { monitors: [], incidents: [] });
  assert.deepEqual(read(200, '{"plan":null}', ["plan"]), { plan: null }); // nothing there yet is an answer
  for (const body of ["", "<html>", "null", "[]", "1", '{"monitors":[', "{}"]) {
    const e = problem(() => read(200, body, ["monitors"]));
    assert.equal(e.code, "unreadable", body);
    assert.ok(e.status >= 500, "so it's asked again by itself");
    assert.doesNotMatch(e.message, /JSON|undefined|token/i);
  }
});

test("a change whose answer got lost may have worked, and nothing says it didn't", () => {
  for (const e of [problem(() => readAnswer(200, "<html>", { reading: false })), cutOff(false)]) {
    assert.equal(e.code, "timeout");
    assert.match(e.message, /may still have worked/);
  }
  assert.equal(cutOff(true).status, 502);
});

test("an error keeps the server's words, its code and its account", () => {
  const e = problem(() => read(409, '{"detail":"gmail is not connected","code":"not_connected","provider":"gmail"}'));
  assert.deepEqual([e.status, e.message, e.code, e.provider], [409, "gmail is not connected", "not_connected", "gmail"]);
  assert.equal(problem(() => read(500, "Internal Server Error")).message, "FundaOS had a problem. Try again in a moment.");
  assert.equal(problem(() => read(404, "")).message, "Request failed (404)");
});

test("a field that is turned down is named in the founder's words", () => {
  const field = (e: object) => problem(() => send(422, JSON.stringify({ detail: [e] }))).message;
  assert.equal(field({ type: "string_pattern_mismatch", loc: ["body", "email"], msg: "String should match pattern '^[^@\\s]+@[^@\\s]+$'" }), "That isn't an email address.");
  assert.equal(field({ type: "string_too_long", loc: ["body", "name"], msg: "String should have at most 200 characters", ctx: { max_length: 200 } }), "The name can be 200 characters at most.");
  assert.equal(field({ type: "string_too_long", loc: ["body", "voice_notes"], ctx: { max_length: 2000 } }), "“How you write” can be 2,000 characters at most.");
  assert.equal(field({ type: "less_than_equal", loc: ["body", "target"], msg: "Input should be less than or equal to 100000000000" }), "The target is too high.");
  assert.equal(field({ type: "value_error", loc: ["body"], msg: "Value error, Say what to change" }), "Say what to change");
  assert.equal(field({ type: "int_parsing", loc: ["body", "hires", 0, "x"], msg: "Input should be a valid integer" }), "Something you typed isn't right. Check it and try again.");
  assert.equal(problem(() => send(422, '{"detail":[]}')).message, "Something you typed isn't right. Check it and try again.");
});
