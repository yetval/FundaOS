import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAmount, parseEmails, readAmount } from "../src/lib/utils.ts";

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

test("money fields read what was meant, and refuse what isn't an amount or is too much", () => {
  const read = (typed: string) => readAmount(typed, "The cost", 1e9);
  for (const [typed, value] of [["$12,000.00", 12000], ["1.5M", 1500000], ["$1,000,000,000", 1e9], ["", 0]] as const) assert.equal(read(typed), value);
  for (const typed of ["-5000", "1,5M", "12x"]) assert.throws(() => read(typed), /The cost should be a number/);
  assert.throws(() => read("1.1b"), /The cost can be \$1,000,000,000 at most/);
});

test("addresses that can't be mailed are kept apart", () => {
  assert.deepEqual(parseEmails("dana@fund.vc; alex@angel.com, nope"), { valid: ["dana@fund.vc", "alex@angel.com"], invalid: ["nope"] });
  assert.deepEqual(parseEmails('Dana Reyes <dana@fund.vc>, "Lin, Grace" <grace@angel.com>; omar@x.co'), { valid: ["dana@fund.vc", "grace@angel.com", "omar@x.co"], invalid: [] });
  assert.deepEqual(parseEmails("a@b.co Dana <d@x.co>").invalid.length, 1); // refused, and not dropped
});
