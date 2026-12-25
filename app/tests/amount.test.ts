import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { editable, editableMoney, LIMITS, parseAmount, readAmount, reading, tidied } from "../src/lib/amount.ts";

const read = (typed: string) => parseAmount(typed, "Cash");

test("amounts are read the way people type them, wherever they are from", () => {
  const typed: [string, number | null][] = [
    // Plain, and as in the US and the UK
    ["", null], ["  ", null], ["$", null], ["0", 0], [" 0 ", 0], ["85000", 85000], ["$85000", 85000], ["85,000", 85000], ["1,200,000", 1200000],
    ["$12,000.00", 12000], ["12,000.5", 12000.5], ["1,234.56", 1234.56], ["12.50", 12.5], [".5", 0.5], ["12.", 12], ["$1,000,000,000", 1e9],
    // As in most of Europe and South America
    ["1.200.000", 1200000], ["980.000", 980000], ["60.000", 60000], ["60.000 $", 60000], ["1.234,56", 1234.56], ["12.000,5", 12000.5], ["1.450.000,00", 1450000], ["12,50", 12.5],
    // One separator and three digits is thousands, whichever separator it is
    ["1.500", 1500], ["1,500", 1500], ["12.000", 12000],
    // One or two digits after it are decimals
    ["1.5", 1.5], ["1,5", 1.5], ["1,50", 1.5],
    // Spaces, also the ones Intl writes, and Switzerland and India
    ["1 200 000", 1200000], ["1\u00a0200\u00a0000", 1200000], ["1\u202f200\u202f000,50", 1200000.5], ["1'200'000", 1200000], ["1\u2019200\u2019000.50", 1200000.5], ["12,00,000", 1200000], ["1,00,00,000", 1e7],
    // Short
    ["85k", 85000], ["85K", 85000], ["$1.2M", 1200000], ["1.2 m", 1200000], ["1,5M", 1500000], ["1.25M", 1250000], ["2b", 2e9], ["1.2345M", 1234500], ["2 million", 2000000], ["1,5 Mio.", 1500000], ["$3 bn", 3e9], ["85 thousand", 85000],
    // Money words, and digits as a Japanese keyboard types them
    ["USD 12,000", 12000], ["12.000 USD", 12000], ["１２０，０００", 120000],
    // A zero in front is never thousands
    ["0.125", 0.13], ["0,5", 0.5],
  ];
  assert.ok(typed.length >= 40);
  for (const [text, value] of typed) assert.equal(read(text), value, JSON.stringify(text));
});

test("what can be read in two ways is refused, with both", () => {
  assert.throws(() => read("1.250M"), /Cash could be 1,250,000 or 1,250,000,000\. Write it in full\./);
  assert.throws(() => read("1,200k"), /Cash could be 1,200 or 1,200,000\. Write it in full\./);
});

test("a slip is refused, and never turned into another amount", () => {
  // The first is what typing into the middle of "$50,000" left behind. It was saved as six billion.
  for (const text of ["$6000050,000", "560.0000.000 $", "1.2.3", "1,2,3", "1,2345", "1.2345", "1.200,000", "1,200.000", "1.200.00", "1,200,00", "12 34", "1 2", "1 200 00", "1'2", "lots", "abc", "2 millennia", "12x", "12 months", "€500", "50%", "1.5MB", "1e6", ",", ".", "1..5", "0.000.000", "12,00,00", "$$5", "5 5 5"])
    assert.throws(() => read(text), /^Error: Cash should be a number, like 1,200,000 or 1\.2M\.$/, text);
});

test("more than the field can hold is refused", () => {
  assert.equal(readAmount("", "The cost", 1e9), 0);
  assert.equal(readAmount("1.000.000.000", "The cost", 1e9), 1e9);
  assert.throws(() => readAmount("1.1b", "The cost", 1e9), /^Error: The cost can be 1,000,000,000 at most\.$/);
  assert.throws(() => parseAmount("200b", "The target", LIMITS.raise), /^Error: The target can be 100,000,000,000 at most\.$/);
  for (const text of ["-1", "-$5,000", "−5"]) assert.throws(() => read(text), /^Error: Cash can't be less than zero\.$/);
});

test("the app's limits are the server's", () => {
  const route = (file: string, field: string) => Number(new RegExp(`${field}: (?:float|int) \\| None = Field\\(None, .*?le=([\\d_e]+)\\)`).exec(readFileSync(new URL(`../../api/app/routes/${file}.py`, import.meta.url), "utf8"))![1].replaceAll("_", ""));
  assert.deepEqual(LIMITS, { cash: route("core", "cash_on_hand"), expenses: route("core", "monthly_expenses"), raise: route("raising", "target"), tokens: route("ai", "monthly_budget") });
  assert.equal(route("raising", "amount"), LIMITS.raise);
});

test("a field shows an amount in one way, which reads back as the same amount", () => {
  assert.deepEqual([0, null, 1450000, 12.5, 1234.56, 999].map((n) => editable(n)), ["", "", "1,450,000", "12.50", "1,234.56", "999"]);
  assert.equal(editableMoney(60000), "$60,000");
  assert.deepEqual(["1,5M", "980.000", "0", "", "abc", "1.250M"].map(tidied), ["1,500,000", "980,000", "0", "", "abc", "1.250M"]);
  for (const n of [1, 12, 999, 1000, 1500, 980000, 1450000, 0.5, 12.5, 1234.56, 1e9, 6000050000]) assert.equal(read(editable(n)), n);
});

test("what an amount was read as is said when that isn't plain to see", () => {
  for (const [text, says] of [["1.500", "$1,500"], ["980.000", "$980,000"], ["1,5", "$1.50"], ["1.2M", "$1,200,000"], ["85k", "$85,000"], ["12,00,000", "$1,200,000"], ["0.0", "$0"]] as const) assert.equal(reading(text), says);
  for (const text of ["", "85000", "1,450,000", "$1,450,000", "12.50", "lots", "1.250M"]) assert.equal(reading(text), null, text);
});
