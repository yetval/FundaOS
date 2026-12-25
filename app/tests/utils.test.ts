import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEmails } from "../src/lib/utils.ts";

test("addresses that can't be mailed are kept apart", () => {
  assert.deepEqual(parseEmails("dana@fund.vc; alex@angel.com, nope"), { valid: ["dana@fund.vc", "alex@angel.com"], invalid: ["nope"] });
  assert.deepEqual(parseEmails('Dana Reyes <dana@fund.vc>, "Lin, Grace" <grace@angel.com>; omar@x.co'), { valid: ["dana@fund.vc", "grace@angel.com", "omar@x.co"], invalid: [] });
  assert.deepEqual(parseEmails("a@b.co Dana <d@x.co>").invalid.length, 1); // refused, and not dropped
});
