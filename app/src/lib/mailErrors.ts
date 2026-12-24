import type { SettingsPart } from "./settings";

const NAMED: [RegExp, SettingsPart, string][] = [
  [/^Gmail\b|\bapp password\b/i, "gmail", "Gmail"],
  [/^Stripe\b/i, "stripe", "Stripe"],
  [/^GitHub\b/i, "github", "GitHub"],
  [/^Mercury\b/i, "mercury", "Mercury"],
  [/^Google Calendar\b|^Calendar\b/i, "calendar", "Calendar"],
];

/** The error in words for the founder. The server names an account that isn't linked by its id. */
export function problemText(error: Error & { code?: string; provider?: string }): string {
  const about = error.code === "not_connected" && NAMED.find(([name]) => name.test(error.provider ?? ""));
  return about ? `${about[2]} isn't linked.` : error.message;
}

/** The part of Settings that fixes a problem, when the error says which one. Null when trying again is all there is. */
export function settingsFor(error: (Error & { code?: string; provider?: string }) | null): { part: SettingsPart; label: string } | null {
  if (!error) return null;
  const { code, provider, message } = error;
  if (code === "ai_unavailable") return { part: "ai", label: "Set up AI" };
  // The AI can also be busy or slow, which no setting fixes.
  if (code === "ai_error") return /\bkey\b|sign[- ]in|AI models|pick another/i.test(message) ? { part: "ai", label: "Open AI models" } : null;
  const about = NAMED.find(([name]) => name.test(provider || message));
  if (!about) return null;
  if (code === "not_connected") return { part: about[1], label: `Link ${about[2]}` };
  return code === "provider_error" && /\bsettings\b|sign in again|\bapp password\b/i.test(message) ? { part: about[1], label: "Open Settings" } : null;
}
