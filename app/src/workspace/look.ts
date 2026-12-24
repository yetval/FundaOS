import type { WorkspacePanel } from "../lib/api";

/* How a card looks, chosen by the founder. Kept in the card's own config, next to what is in it. */

export const TINTS = ["none", "amber", "green", "blue", "violet", "rose"] as const;
export type Tint = (typeof TINTS)[number];

export const tintOf = (panel: Pick<WorkspacePanel, "config">): Tint => (TINTS.includes(panel.config.tint as Tint) ? (panel.config.tint as Tint) : "none");
export const titleHidden = (panel: Pick<WorkspacePanel, "config">) => panel.config.bare === true;

export const WIDTHS = [
  { w: 3, name: "Quarter", short: "¼" },
  { w: 4, name: "Third", short: "⅓" },
  { w: 6, name: "Half", short: "½" },
  { w: 8, name: "Two thirds", short: "⅔" },
  { w: 9, name: "Three quarters", short: "¾" },
  { w: 12, name: "Full", short: "Full" },
];
