import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// text-2xs is a size of ours. Without this it would be taken for a color and dropped.
const twMerge = extendTailwindMerge({ extend: { classGroups: { "font-size": ["text-2xs"] } } });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function money(value: number | null | undefined, currency = "usd"): string {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currency.toUpperCase(),
    maximumFractionDigits: 0,
  }).format(value);
}

/**
 * Reads an amount the way people type it: "1,200,000", "$1.2M", "85k". Empty is null.
 * Throws on anything else, so a typo never turns into a different number.
 */
export function parseAmount(text: string, label: string): number | null {
  const clean = text.replace(/[$,\s]/g, "");
  if (!clean) return null;
  const match = /^(\d+\.?\d*|\.\d+)([kmb]?)$/i.exec(clean);
  if (!match) throw new Error(`${label} should be a number, like 1,200,000 or 1.2M.`);
  const scale = { "": 1, k: 1e3, m: 1e6, b: 1e9 }[match[2].toLowerCase()]!;
  return Math.round(Number(match[1]) * scale * 100) / 100;
}

/** The amount in a money field. Empty is 0. Throws, in words for the founder, when it isn't one or is more than `max`. */
export function readAmount(text: string, label: string, max: number): number {
  // "1,5M" means one and a half to most of the world, and would be read as fifteen.
  if (/,\d{0,2}\s*[kmb]$/i.test(text.trim())) throw new Error(`${label} should be a number, like 12,000 or 1.5M.`);
  const n = parseAmount(text, label) ?? 0;
  if (n > max) throw new Error(`${label} can be ${money(max)} at most.`);
  return n;
}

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

export function clock(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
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
