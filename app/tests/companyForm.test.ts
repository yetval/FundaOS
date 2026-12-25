import assert from "node:assert/strict";
import { test } from "node:test";
import type { Me } from "../src/lib/api.ts";
import { formOf, onlyTyped, typedIn } from "../src/lib/companyForm.ts";

const me = { name: "Alex", company_name: "Lumen Labs", cash_on_hand: 1_450_000, monthly_expenses: 0, voice_notes: null, investor_emails: ["a@b.co", "c@d.co"], github_repos: [] } as unknown as Me;

test("only the fields that were typed in are saved, so another tab's stay", () => {
  const start = formOf(me);
  assert.deepEqual([start.cash_on_hand, start.monthly_expenses, start.investor_emails, start.voice_notes], ["1,450,000", "0", "a@b.co, c@d.co", ""]);
  const form = { ...start, voice_notes: "Short." };
  assert.deepEqual(typedIn(form, start), ["voice_notes"]);
  const all = { name: form.name, company_name: form.company_name, cash_on_hand: 1_450_000, voice_notes: form.voice_notes };
  assert.deepEqual(onlyTyped(all, form, start), { voice_notes: "Short." });
  assert.deepEqual(onlyTyped(all, start, start), {});
  // Emptied on purpose is typed in too.
  assert.deepEqual(onlyTyped({ ...all, company_name: "" }, { ...start, company_name: "" }, start), { company_name: "" });
});
