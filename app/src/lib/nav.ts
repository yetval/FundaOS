import type { Role } from "./api";

export interface Page {
  to: string;
  label: string;
  /** Opened from this other screen, so it has a way back there and no tab of its own. */
  within?: string;
  /** Other words ⌘K finds it by. */
  also?: string;
}
/** Several screens in one place. */
export interface Group {
  label: string;
  pages: Page[];
}
/** One place in the top bar. With `pages` it holds several screens, shown as tabs at the top of each. */
export interface Place extends Page {
  pages?: Page[];
}

const HOME = { to: "/", label: "Home" };
const INBOX = { to: "/inbox", label: "Inbox" };
const SYSTEMS = { to: "/systems", label: "Systems" };
const RUNWAY = { to: "/runway", label: "Runway" };
const INVESTORS = { to: "/raise", label: "Investors", also: "raise round" };
const UPDATE = { to: "/updates", label: "Investor update", within: INVESTORS.to };
const MARKET = { to: "/market", label: "Marketplace" };
const MEDIA = { to: "/media", label: "Media" };
const MODELS = { to: "/models", label: "AI models" };

/** Every screen. ⌘K reaches all of them. */
export const PAGES: Page[] = [HOME, INBOX, SYSTEMS, RUNWAY, INVESTORS, UPDATE, MEDIA, MARKET, MODELS];

export const MONEY: Group = { label: "Money", pages: [RUNWAY, INVESTORS, UPDATE] };
export const AI: Group = { label: "AI", pages: [MARKET, MODELS] };
/** A group opens on the screen its role uses most. */
const at = (group: Group, first: Page): Place => ({ ...group, to: first.to });

/** The top bar for each role, in the order of the shortcuts: ⌘1, ⌘2 and so on. Five at most, so it reads at a glance. */
const NAV: Record<Role, Place[]> = {
  ceo: [HOME, INBOX, at(MONEY, RUNWAY), MEDIA, at(AI, MARKET)],
  engineer: [HOME, INBOX, SYSTEMS, at(AI, MODELS)],
  gtm: [HOME, INBOX, MEDIA, at(MONEY, INVESTORS), at(AI, MARKET)],
};

export const navFor = (role: Role): Place[] => NAV[role];

/** Whether a place in the bar holds this screen. */
export const holds = (place: Place, path: string) => (place.pages ?? [place]).some((p) => p.to === path);

/** Where a shortcut leads, or null when the key isn't one. */
export function shortcutTarget(key: string, role: Role = "ceo"): string | null {
  if (key === ",") return "/settings";
  return /^[1-9]$/.test(key) ? NAV[role][Number(key) - 1]?.to ?? null : null;
}
