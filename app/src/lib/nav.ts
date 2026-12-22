/** The main screens, in the order of their shortcuts: ⌘1 to ⌘4. */
export const NAV = [
  { to: "/", label: "Home" },
  { to: "/inbox", label: "Inbox" },
  { to: "/systems", label: "Systems" },
  { to: "/updates", label: "Investor update" },
];

/** Where a shortcut leads, or null when the key isn't one. */
export function shortcutTarget(key: string): string | null {
  if (key === ",") return "/settings";
  return /^[1-9]$/.test(key) ? NAV[Number(key) - 1]?.to ?? null : null;
}
