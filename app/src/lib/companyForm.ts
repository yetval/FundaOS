import type { Me } from "./api";
import { editable } from "./amount.ts";

/* The company's details as Settings shows them. Only what was typed in is saved, so another window's work on the rest stays. */

export type Company = Record<"name" | "company_name" | "cash_on_hand" | "monthly_expenses" | "voice_notes" | "investor_emails" | "github_repos", string>;

/** No cash is a 0 the founder typed, and not an empty field. */
const amount = (n: number | null | undefined) => (n === 0 ? "0" : editable(n));

export const formOf = (me: Me | null): Company => ({
  name: me?.name || "",
  company_name: me?.company_name || "",
  cash_on_hand: amount(me?.cash_on_hand),
  monthly_expenses: amount(me?.monthly_expenses),
  voice_notes: me?.voice_notes || "",
  investor_emails: (me?.investor_emails || []).join(", "),
  github_repos: (me?.github_repos || []).join(", "),
});

const FIELDS = Object.keys(formOf(null)) as (keyof Company)[];

/** The fields that were typed in since the form was filled. */
export const typedIn = (form: Company, start: Company) => FIELDS.filter((k) => form[k] !== start[k]);

export const onlyTyped = <T extends Partial<Me>>(all: T, form: Company, start: Company): Partial<T> =>
  Object.fromEntries(Object.entries(all).filter(([k]) => typedIn(form, start).includes(k as keyof Company))) as Partial<T>;
