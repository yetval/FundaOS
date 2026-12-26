import type { Fact } from "./day";

/** What changes the decision first: a teammate already on it, then what they pay. The line can be cut, and its start never is. */
const FIRST: Fact["kind"][] = ["issue", "customer", "meeting", "revenue", "runway", "code"];

export const ranked = (facts: Fact[]): Fact[] => [...facts].sort((a, b) => FIRST.indexOf(a.kind) - FIRST.indexOf(b.kind));
