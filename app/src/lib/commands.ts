/*
 * What ⌘K offers. Before anything is typed: a few questions, then places, then things to do.
 * For what was typed, places and actions that match come first, then mail, and asking last,
 * so "inbox" and Enter opens the inbox. A question is the exception: then asking leads.
 */

const QUESTION = /\?\s*$|^(who|what|why|when|where|which|how|is|are|do|does|did|can|could|should|show me|tell me|list|summari[sz]e|compare|explain|if)\b.*\s\S/i;

export const isQuestion = (q: string) => QUESTION.test(q.trim());

/** Every typed word has to start a word of the label. "inv up" finds "Go to Investor update". */
export function matches(label: string, q: string): boolean {
  const split = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}#@.]+/u).filter(Boolean);
  const words = split(label);
  return split(q).every((part) => words.some((w) => w.startsWith(part)));
}

export function order<T>(q: string, { commands, mail, ask }: { commands: T[]; mail: T[]; ask: T[] }): T[] {
  return isQuestion(q) ? [...ask, ...commands, ...mail] : [...commands, ...mail, ...ask];
}

export const FIRST_QUESTIONS = 3;

/** The list before anything is typed. The page that is open already isn't a place to go. */
export function start<A, P extends { to?: string }, C>(here: string, { ask, pages, actions }: { ask: A[]; pages: P[]; actions: C[] }): (A | P | C)[] {
  return [...ask.slice(0, FIRST_QUESTIONS), ...pages.filter((p) => p.to !== here), ...actions];
}
