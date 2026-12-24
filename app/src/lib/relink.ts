import type { SettingsPart } from "./settings";

/* Errors from an account the founder linked: which one it is, and how to say it. */

const ACCOUNTS: [SettingsPart, RegExp][] = [
  ["ai", /\bAI (key|models)\b/i],
  ["calendar", /calendar/i],
  ["gmail", /gmail|app password|google account|sign in to gmail/i],
  ["stripe", /stripe/i],
  ["mercury", /mercury/i],
  ["github", /github/i],
];
const NEEDS_FOUNDER = /in settings|sign-in has ended|ended your sign-in|sign in again|(didn't|doesn't|not) accept|app password|not connected|secret address/i;

/** The part of Settings that fixes this error, or null when trying again is all there is to do. */
export function relinkPart(message: string | null | undefined): SettingsPart | null {
  if (!message || !NEEDS_FOUNDER.test(message)) return null;
  return ACCOUNTS.find(([, name]) => name.test(message))?.[0] ?? null;
}

const NAMES: Record<string, string> = { gmail: "Gmail", stripe: "Stripe", github: "GitHub", mercury: "Mercury", calendar: "Google Calendar" };

/** The error in words. An account's raw answer, "github GET /user failed (500): …", means nothing to a founder. */
export function plainError(message: string): string {
  const raw = /^(gmail|stripe|github|mercury|calendar) [A-Z]+ \S+ failed \((\d+)\)/.exec(message);
  if (!raw) return message;
  const name = NAMES[raw[1]];
  if (raw[2] === "403" || raw[2] === "401") return `${name} doesn't accept what FundaOS signs in with. Link it again in Settings.`;
  return raw[2] === "429" ? `${name} is asked too often right now. Try again in a few minutes.` : `${name} had a problem and didn't answer. Try again in a moment.`;
}
