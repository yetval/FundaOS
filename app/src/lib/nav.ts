import type { Role } from "./api";

interface Page {
  to: string;
  label: string;
}

const HOME = { to: "/", label: "Home" };
const INBOX = { to: "/inbox", label: "Inbox" };
const SYSTEMS = { to: "/systems", label: "Systems" };
const UPDATE = { to: "/updates", label: "Investor update" };
const RUNWAY = { to: "/runway", label: "Runway" };
const RAISE = { to: "/raise", label: "Raise" };
const MARKET = { to: "/market", label: "Marketplace" };
const MEDIA = { to: "/media", label: "Media" };
const MODELS = { to: "/models", label: "AI models" };

/** Every screen. The ones a role's top bar leaves out are still a ⌘K away. */
export const PAGES: Page[] = [HOME, INBOX, SYSTEMS, UPDATE, RUNWAY, RAISE, MEDIA, MARKET, MODELS];

/** The top bar for each role, in the order of the shortcuts: ⌘1, ⌘2 and so on. */
const NAV: Record<Role, Page[]> = {
  ceo: [HOME, INBOX, SYSTEMS, UPDATE, RUNWAY, RAISE, MEDIA, MARKET],
  engineer: [HOME, INBOX, SYSTEMS, MODELS, MARKET],
  gtm: [HOME, INBOX, MEDIA, RAISE, UPDATE, MARKET],
};

export const navFor = (role: Role): Page[] => NAV[role];

/** Where a shortcut leads, or null when the key isn't one. */
export function shortcutTarget(key: string, role: Role = "ceo"): string | null {
  if (key === ",") return "/settings";
  return /^[1-9]$/.test(key) ? NAV[role][Number(key) - 1]?.to ?? null : null;
}
