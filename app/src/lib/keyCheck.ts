import type { KeyResult } from "./api";

/**
 * What to do with keys that were just tried. A wrong one is fixed first. One that can do more than read is only
 * saved once the founder has seen that and presses Save again.
 */
export function afterCheck(results: Partial<Record<string, KeyResult>>, seen: boolean): "fix" | "ask" | "save" {
  const all = Object.values(results);
  if (all.some((r) => r?.status === "rejected")) return "fix";
  return !seen && all.some((r) => r?.warning) ? "ask" : "save";
}
