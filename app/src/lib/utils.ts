import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// text-2xs is a size of ours. Without this it would be taken for a color and dropped.
const twMerge = extendTailwindMerge({ extend: { classGroups: { "font-size": ["text-2xs"] } } });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export { money, clock } from "./format.ts";
export { parseAmount, readAmount } from "./amount.ts";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Splits a typed list of addresses into the ones that can be mailed and the ones that can't. */
export function parseEmails(text: string): { valid: string[]; invalid: string[] } {
  // "Dana Reyes <dana@fund.vc>" is how mail programs copy an address.
  const all = text.replace(/(?:"[^"]*"\s*|[^,;<>@\n]*)<\s*([^<>\s]+@[^<>\s]+)\s*>/g, " $1 ").split(/[,;\s]+/).filter(Boolean);
  return { valid: all.filter((a) => EMAIL.test(a)), invalid: all.filter((a) => !EMAIL.test(a)) };
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "";
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? "⌘" : "Ctrl";

export async function openExternal(url: string) {
  if ("__TAURI_INTERNALS__" in window) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener");
  }
}
