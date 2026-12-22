import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAmount, parseEmails } from "../src/lib/utils.ts";

test("amounts are read the way people type them", () => {
  for (const [typed, value] of [["1,200,000", 1200000], ["$1.2M", 1200000], ["85k", 85000], [" 0 ", 0], ["", null]] as const) {
    assert.equal(parseAmount(typed, "Cash"), value);
  }
});

test("a typo in an amount is refused, not turned into another number", () => {
  for (const typed of ["1.2.3", "-5", "lots", "12 months", "$"]) {
    if (typed === "$") assert.equal(parseAmount(typed, "Cash"), null);
    else assert.throws(() => parseAmount(typed, "Cash"), /Cash should be a number/);
  }
});

test("addresses that can't be mailed are kept apart", () => {
  assert.deepEqual(parseEmails("dana@fund.vc; alex@angel.com, nope"), { valid: ["dana@fund.vc", "alex@angel.com"], invalid: ["nope"] });
});
