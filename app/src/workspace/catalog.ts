import {
  Activity,
  Bug,
  CalendarDays,
  ChartSpline,
  Gauge,
  GitPullRequest,
  Handshake,
  Inbox,
  Link2,
  ListTodo,
  type LucideIcon,
  MessageSquare,
  NotebookPen,
  Send,
  Sunrise,
  SquareTerminal,
  TrendingUp,
  UserPlus,
  Coins,
} from "lucide-react";
import type { BusinessType, Role, Workspace, WorkspaceLayoutItem, WorkspacePanel } from "../lib/api";
import type { OwnNumber } from "./numbers";
import { ARRANGED, SIZES } from "./sizes.ts";

export const GRID_COLS = 12;

export interface PanelDef {
  type: string;
  name: string;
  description: string;
  icon: LucideIcon;
  /** The size it is added in. */
  w: number;
  h: number;
  /** The narrowest it can be. */
  minW: number;
  /** More than one copy can live on the board. */
  multiple?: boolean;
}

const card = (type: string, name: string, description: string, icon: LucideIcon, multiple?: boolean): PanelDef => {
  const { size, needs } = SIZES[type];
  return { type, name, description, icon, w: size[0], h: size[1], minW: needs[0][0], multiple };
};

export const PANELS: PanelDef[] = [
  card("brief", "Morning brief", "What needs you today.", Sunrise),
  card("metrics", "Revenue", "MRR, new customers and churn.", TrendingUp),
  card("runway", "Runway", "Months of cash left.", Gauge),
  card("meetings", "Meetings", "Today's calendar, with prep.", CalendarDays),
  card("inbox", "Inbox", "Who needs a reply, urgent first.", Inbox),
  card("systems", "Systems", "Uptime and open incidents.", Activity),
  card("github", "Shipping", "Merged pull requests and commits.", GitPullRequest),
  card("investors", "Investor update", "This month's update.", Send),
  card("raise", "Investors", "Your round, and who is likely to invest.", Handshake),
  card("leads", "Leads", "People asking about price, a demo or a bigger plan.", UserPlus),
  card("issues", "Issues", "Sites down, customer bugs and GitHub issues.", Bug),
  card("ai_usage", "AI tokens", "Tokens used this month, by model.", Coins),
  card("terminal", "Terminal", "Claude Code, Codex or any command.", SquareTerminal, true),
  card("ask", "Ask", "Questions about the business.", MessageSquare),
  card("todo", "To-do", "A list to check off.", ListTodo, true),
  card("numbers", "Your numbers", "Numbers you type in, with the trend.", ChartSpline, true),
  card("notes", "Notes", "A scratchpad.", NotebookPen, true),
  card("links", "Quick links", "Shortcuts to your tools.", Link2, true),
];

export const PANEL_BY_TYPE: Record<string, PanelDef> = Object.fromEntries(PANELS.map((p) => [p.type, p]));

/** A card on a starting board, and its place: column, row, width and height. */
type Seed = { type: string; at: [x: number, y: number, w: number, h: number]; title?: string; config?: Record<string, unknown> };

export interface BusinessDef {
  id: BusinessType;
  name: string;
  blurb: string;
  panels: Seed[];
}

const LINKS = (links: [string, string][]) => ({ links: links.map(([label, url]) => ({ label, url })) });

const NUMBERS = (names: [name: string, unit?: OwnNumber["unit"]][]) => ({
  numbers: names.map(([name, unit = ""], i): OwnNumber => ({ id: `n${i + 1}`, name, unit, goal: null, points: [] })),
});

/*
 * A row is 36px and a gap 16, so a card is 52h - 16 high. Each card is as high as what it usually holds, and the first
 * five of a CEO's board fit in the window the app opens in. The brief is always first and two thirds wide, so its lines
 * are whole. The CEO has the runway beside it: demo/60-seconds.md needs that. Cards are listed in the order they are read.
 */
export const BUSINESS_TYPES: BusinessDef[] = [
  {
    id: "saas",
    name: "B2B SaaS",
    blurb: "Subscriptions, and an app that has to stay up.",
    panels: [
      { type: "brief", at: [0, 0, 8, 7] },
      { type: "runway", at: [8, 0, 4, 7] },
      { type: "inbox", at: [0, 7, 4, 4] },
      { type: "meetings", at: [4, 7, 4, 4] },
      { type: "metrics", at: [8, 7, 4, 4] },
      { type: "systems", at: [0, 11, 4, 3] },
      { type: "investors", at: [4, 11, 4, 3] },
      { type: "github", at: [8, 11, 4, 6] },
      { type: "todo", at: [0, 14, 8, 3] },
    ],
  },
  {
    id: "devtools",
    name: "Developer tools / API",
    blurb: "Your API is the product.",
    panels: [
      { type: "brief", at: [0, 0, 8, 7] },
      { type: "runway", at: [8, 0, 4, 7] },
      { type: "inbox", at: [0, 7, 4, 4] },
      { type: "meetings", at: [4, 7, 4, 4] },
      { type: "systems", at: [8, 7, 4, 3] },
      { type: "metrics", at: [8, 10, 4, 4] },
      { type: "terminal", at: [0, 11, 8, 9] },
      { type: "github", at: [8, 14, 4, 6] },
    ],
  },
  {
    id: "ai",
    name: "AI product",
    blurb: "What needs you, your cash and a terminal.",
    panels: [
      { type: "brief", at: [0, 0, 8, 7] },
      { type: "runway", at: [8, 0, 4, 7] },
      { type: "inbox", at: [0, 7, 4, 4] },
      { type: "meetings", at: [4, 7, 4, 4] },
      { type: "metrics", at: [8, 7, 4, 4] },
      { type: "terminal", at: [0, 11, 8, 9] },
      { type: "systems", at: [8, 11, 4, 3] },
      { type: "github", at: [8, 14, 4, 6] },
    ],
  },
  {
    id: "marketplace",
    name: "Marketplace",
    blurb: "Inbox and revenue first.",
    panels: [
      { type: "brief", at: [0, 0, 8, 7] },
      { type: "runway", at: [8, 0, 4, 7] },
      { type: "inbox", at: [0, 7, 4, 4] },
      { type: "metrics", at: [4, 7, 4, 4] },
      { type: "meetings", at: [8, 7, 4, 4] },
      { type: "numbers", at: [0, 11, 8, 3], config: NUMBERS([["New buyers"], ["New sellers"], ["Orders"]]) },
      { type: "investors", at: [8, 11, 4, 3] },
      { type: "notes", at: [0, 14, 8, 4], title: "Supply / demand notes" },
      { type: "links", at: [8, 14, 4, 4], config: LINKS([["Stripe", "https://dashboard.stripe.com"], ["Analytics", "https://analytics.google.com"]]) },
    ],
  },
  {
    id: "ecommerce",
    name: "E-commerce / DTC",
    blurb: "Orders, customers and cash.",
    panels: [
      { type: "brief", at: [0, 0, 8, 7] },
      { type: "runway", at: [8, 0, 4, 7] },
      { type: "numbers", at: [0, 7, 8, 3], config: NUMBERS([["Orders"], ["Sales", "$"], ["Returns"], ["Average order", "$"]]) },
      { type: "systems", at: [8, 7, 4, 3], title: "Storefront" },
      { type: "inbox", at: [0, 10, 4, 4] },
      { type: "meetings", at: [4, 10, 4, 4] },
      { type: "links", at: [8, 10, 4, 4], config: LINKS([["Shopify", "https://admin.shopify.com"], ["Stripe", "https://dashboard.stripe.com"]]) },
    ],
  },
  {
    id: "hardware",
    name: "Hardware / deep tech",
    blurb: "Runway, investors and notes first.",
    panels: [
      { type: "brief", at: [0, 0, 8, 7] },
      { type: "runway", at: [8, 0, 4, 7] },
      { type: "numbers", at: [0, 7, 8, 3], config: NUMBERS([["Units built"], ["Preorders"], ["Cost per unit", "$"]]) },
      { type: "investors", at: [8, 7, 4, 3] },
      { type: "inbox", at: [0, 10, 4, 4] },
      { type: "meetings", at: [4, 10, 4, 4] },
      { type: "notes", at: [8, 10, 4, 4], title: "Build log" },
    ],
  },
  {
    id: "services",
    name: "Agency / services",
    blurb: "Clients and cash flow.",
    panels: [
      { type: "brief", at: [0, 0, 8, 7] },
      { type: "runway", at: [8, 0, 4, 7] },
      { type: "numbers", at: [0, 7, 8, 3], config: NUMBERS([["Open quotes"], ["Unpaid invoices", "$"], ["Billable hours"]]) },
      { type: "todo", at: [8, 7, 4, 3] },
      { type: "inbox", at: [0, 10, 4, 4] },
      { type: "meetings", at: [4, 10, 4, 4] },
      { type: "notes", at: [8, 10, 4, 4], title: "Client notes" },
    ],
  },
  {
    id: "other",
    name: "Something else",
    blurb: "A simple start.",
    panels: [
      { type: "brief", at: [0, 0, 8, 7] },
      { type: "runway", at: [8, 0, 4, 7] },
      { type: "inbox", at: [0, 7, 4, 4] },
      { type: "meetings", at: [4, 7, 4, 4] },
      { type: "todo", at: [8, 7, 4, 4] },
    ],
  },
];

/** The first board of each role. The CEO's comes from the kind of business. */
export const ROLE_PANELS: Record<Exclude<Role, "ceo">, Seed[]> = {
  engineer: [
    { type: "brief", at: [0, 0, 8, 7] },
    { type: "issues", at: [8, 0, 4, 8] },
    { type: "terminal", at: [0, 7, 8, 8] },
    { type: "systems", at: [8, 8, 4, 3] },
    { type: "github", at: [8, 11, 4, 4] },
    { type: "inbox", at: [0, 15, 8, 4] },
    { type: "meetings", at: [8, 15, 4, 4] },
  ],
  gtm: [
    { type: "brief", at: [0, 0, 8, 7] },
    { type: "leads", at: [8, 0, 4, 3] },
    { type: "inbox", at: [8, 3, 4, 4] },
    { type: "metrics", at: [0, 7, 8, 3] },
    { type: "raise", at: [8, 7, 4, 5] },
    { type: "numbers", at: [0, 10, 8, 3], title: "Marketing", config: NUMBERS([["Site visitors"], ["Signups"], ["Demos booked"], ["Ad spend", "$"]]) },
    { type: "meetings", at: [8, 12, 4, 4] },
    { type: "todo", at: [0, 13, 4, 3], title: "Campaigns" },
    { type: "investors", at: [4, 13, 4, 3] },
  ],
};

/** Worth a place on the board for some, and on a page of its own already. */
const ALSO: Partial<Record<Role, string[]>> = { engineer: ["ai_usage"] };

function seedsFor(business: BusinessType | null | undefined, role: Role | null | undefined): Seed[] {
  if (role === "engineer" || role === "gtm") return ROLE_PANELS[role];
  const { panels } = BUSINESS_BY_ID[business ?? "other"] ?? BUSINESS_BY_ID.other;
  // What shipped is on the engineer's board. The CEO's has the raise in its place.
  return role === "ceo" ? panels.map((p) => (p.type === "github" ? { ...p, type: "raise" } : p)) : panels;
}

/** The panels worth suggesting to someone in this role. */
export const suggestedPanels = (business: BusinessType, role: Role): Set<string> => new Set([...[...seedsFor(business, role), ...(role === "ceo" ? BUSINESS_BY_ID[business].panels : [])].map((p) => p.type), ...(ALSO[role] ?? [])]);

export const BUSINESS_BY_ID = Object.fromEntries(BUSINESS_TYPES.map((b) => [b.id, b])) as Record<BusinessType, BusinessDef>;

export function newPanelId(type: string): string {
  return `${type}-${Math.random().toString(36).slice(2, 8)}`;
}

export function buildWorkspace(business: BusinessType | null | undefined, role?: Role | null): Workspace {
  const panels: WorkspacePanel[] = [];
  const layout: WorkspaceLayoutItem[] = [];
  for (const { type, at, title, config } of seedsFor(business, role)) {
    const id = newPanelId(type);
    const [x, y, w, h] = at;
    panels.push({ id, type, title: title ?? null, config: structuredClone(config ?? {}) });
    layout.push({ i: id, x, y, w, h });
  }
  return { version: ARRANGED, panels, layout };
}

export const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
