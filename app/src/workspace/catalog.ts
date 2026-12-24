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

export const GRID_COLS = 12;

export interface PanelDef {
  type: string;
  name: string;
  description: string;
  icon: LucideIcon;
  w: number;
  h: number;
  minW: number;
  minH: number;
  /** More than one copy can live on the board. */
  multiple?: boolean;
}

export const PANELS: PanelDef[] = [
  { type: "brief", name: "Morning brief", description: "What needs you today, from email, revenue, uptime and code.", icon: Sunrise, w: 7, h: 8, minW: 4, minH: 4 },
  { type: "metrics", name: "Revenue", description: "MRR, new customers, churn and runway from Stripe.", icon: TrendingUp, w: 12, h: 3, minW: 4, minH: 3 },
  { type: "runway", name: "Runway", description: "Months of cash left, from your bank balance and burn.", icon: Gauge, w: 4, h: 6, minW: 3, minH: 6 },
  { type: "meetings", name: "Meetings", description: "Today's calendar, with prep from email, Stripe and GitHub for each one.", icon: CalendarDays, w: 5, h: 8, minW: 3, minH: 4 },
  { type: "inbox", name: "Inbox", description: "Who needs a reply, urgent first. Bug reports can go straight to AI.", icon: Inbox, w: 5, h: 8, minW: 3, minH: 4 },
  { type: "systems", name: "Systems", description: "Uptime for your site and API, plus open incidents.", icon: Activity, w: 4, h: 5, minW: 3, minH: 3 },
  { type: "github", name: "Shipping", description: "Merged pull requests and commits from your repos.", icon: GitPullRequest, w: 5, h: 7, minW: 3, minH: 4 },
  { type: "investors", name: "Investor update", description: "This month's update, drafted from real numbers.", icon: Send, w: 4, h: 4, minW: 3, minH: 4 },
  { type: "raise", name: "Raising", description: "Your round, and who is likely to invest, read from your email.", icon: Handshake, w: 5, h: 8, minW: 3, minH: 5 },
  { type: "leads", name: "Leads", description: "People asking about price, a demo or a bigger plan, and who still needs an answer.", icon: UserPlus, w: 7, h: 8, minW: 3, minH: 4 },
  { type: "issues", name: "Issues", description: "Sites that are down, bugs customers reported, and open GitHub issues.", icon: Bug, w: 7, h: 9, minW: 3, minH: 4 },
  { type: "ai_usage", name: "AI tokens", description: "Tokens left this month, and which models used them.", icon: Coins, w: 5, h: 9, minW: 3, minH: 5 },
  { type: "terminal", name: "Terminal", description: "A real terminal. Launch Claude Code, Codex or any CLI in one click.", icon: SquareTerminal, w: 7, h: 10, minW: 4, minH: 5, multiple: true },
  { type: "ask", name: "Ask", description: "Ask anything about the business, answered with sources.", icon: MessageSquare, w: 5, h: 4, minW: 3, minH: 3 },
  { type: "todo", name: "To-do", description: "What you want done, in your order. Check it off as you go.", icon: ListTodo, w: 4, h: 6, minW: 3, minH: 4, multiple: true },
  { type: "numbers", name: "Your numbers", description: "Orders, signups, open quotes: type a value each week and see the trend.", icon: ChartSpline, w: 8, h: 5, minW: 3, minH: 4, multiple: true },
  { type: "notes", name: "Notes", description: "A scratchpad that saves as you type.", icon: NotebookPen, w: 4, h: 6, minW: 2, minH: 3, multiple: true },
  { type: "links", name: "Quick links", description: "One-click shortcuts to the tools you live in.", icon: Link2, w: 4, h: 5, minW: 2, minH: 3, multiple: true },
];

export const PANEL_BY_TYPE: Record<string, PanelDef> = Object.fromEntries(PANELS.map((p) => [p.type, p]));

type Seed = { type: string; w?: number; h?: number; title?: string; config?: Record<string, unknown> };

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
 * A row is 36px and a gap 16, so a card is 52h - 16 high. Each card is as high as what it usually holds: five rows for
 * three meetings, seven for four emails. Cards are listed in reading order and packed to the left and up, which makes
 * columns that can end at different heights. A full-width card goes where the ones above it end level.
 */
export const BUSINESS_TYPES: BusinessDef[] = [
  {
    id: "saas",
    name: "B2B SaaS",
    blurb: "Subscriptions, customers who email you, an app that has to stay up.",
    panels: [
      { type: "brief", w: 8, h: 8 },
      { type: "runway", w: 4, h: 8 },
      { type: "metrics", w: 12, h: 3 },
      { type: "inbox", w: 4, h: 7 },
      { type: "meetings", w: 4, h: 5 },
      { type: "systems", w: 4, h: 3 },
      { type: "github", w: 4, h: 7 },
      { type: "investors", w: 4, h: 4 },
      { type: "todo", w: 4, h: 4 },
    ],
  },
  {
    id: "devtools",
    name: "Developer tools / API",
    blurb: "Your API is the product. Uptime, shipping speed and developer emails.",
    panels: [
      { type: "brief", w: 8, h: 8 },
      { type: "systems", w: 4, h: 3 },
      { type: "github", w: 4, h: 7 },
      { type: "terminal", w: 8, h: 8 },
      { type: "inbox", w: 4, h: 7 },
      { type: "metrics", w: 8, h: 3 },
    ],
  },
  {
    id: "ai",
    name: "AI product",
    blurb: "You build with agents all day. Terminal front and center, then the numbers.",
    panels: [
      { type: "terminal", w: 7, h: 9 },
      { type: "brief", w: 5, h: 8 },
      { type: "systems", w: 5, h: 3 },
      { type: "metrics", w: 7, h: 3 },
      { type: "github", w: 5, h: 7 },
      { type: "inbox", w: 7, h: 7 },
    ],
  },
  {
    id: "marketplace",
    name: "Marketplace",
    blurb: "Two sides to keep happy. Inbox and revenue first.",
    panels: [
      { type: "metrics", w: 12, h: 3 },
      { type: "numbers", w: 12, h: 4, config: NUMBERS([["New buyers"], ["New sellers"], ["Orders"]]) },
      { type: "brief", w: 8, h: 8 },
      { type: "inbox", w: 4, h: 7 },
      { type: "meetings", w: 4, h: 5 },
      { type: "notes", w: 4, h: 5, title: "Supply / demand notes" },
      { type: "links", w: 4, h: 5, config: LINKS([["Stripe", "https://dashboard.stripe.com"], ["Analytics", "https://analytics.google.com"]]) },
      { type: "investors", w: 4, h: 4 },
    ],
  },
  {
    id: "ecommerce",
    name: "E-commerce / DTC",
    blurb: "Orders, customers and cash. Runway matters, so does the storefront.",
    panels: [
      { type: "numbers", w: 12, h: 4, config: NUMBERS([["Orders"], ["Sales", "$"], ["Returns"], ["Average order", "$"]]) },
      { type: "brief", w: 8, h: 8 },
      { type: "runway", w: 4, h: 8 },
      { type: "inbox", w: 8, h: 7 },
      { type: "systems", w: 4, h: 3, title: "Storefront" },
      { type: "links", w: 4, h: 4, config: LINKS([["Shopify", "https://admin.shopify.com"], ["Stripe", "https://dashboard.stripe.com"]]) },
    ],
  },
  {
    id: "hardware",
    name: "Hardware / deep tech",
    blurb: "Long build cycles. Runway, investors and notes matter most.",
    panels: [
      { type: "brief", w: 8, h: 8 },
      { type: "runway", w: 4, h: 8 },
      { type: "numbers", w: 8, h: 4, config: NUMBERS([["Units built"], ["Preorders"], ["Cost per unit", "$"]]) },
      { type: "investors", w: 4, h: 4 },
      { type: "inbox", w: 4, h: 7 },
      { type: "notes", w: 4, h: 6, title: "Build log" },
      { type: "meetings", w: 4, h: 5 },
      { type: "todo", w: 4, h: 4 },
      { type: "links", w: 4, h: 4 },
    ],
  },
  {
    id: "services",
    name: "Agency / services",
    blurb: "Clients live in your inbox. Cash flow over MRR.",
    panels: [
      { type: "numbers", w: 8, h: 4, config: NUMBERS([["Open quotes"], ["Unpaid invoices", "$"], ["Billable hours"]]) },
      { type: "todo", w: 4, h: 4 },
      { type: "brief", w: 8, h: 8 },
      { type: "runway", w: 4, h: 8 },
      { type: "inbox", w: 4, h: 7 },
      { type: "notes", w: 4, h: 6, title: "Client notes" },
      { type: "meetings", w: 4, h: 5 },
      { type: "links", w: 4, h: 4 },
    ],
  },
  {
    id: "other",
    name: "Something else",
    blurb: "A clean starting point. Add whatever you need.",
    panels: [
      { type: "brief", w: 8, h: 8 },
      { type: "inbox", w: 4, h: 7 },
      { type: "meetings", w: 4, h: 5 },
      { type: "numbers", w: 4, h: 5 },
      { type: "todo", w: 4, h: 4 },
    ],
  },
];

/** The first board of each role. The CEO's comes from the kind of business. */
const ROLE_PANELS: Record<Exclude<Role, "ceo">, Seed[]> = {
  engineer: [
    { type: "issues", w: 7, h: 9 },
    { type: "ai_usage", w: 5, h: 10 },
    { type: "terminal", w: 7, h: 8 },
    { type: "systems", w: 5, h: 3 },
    { type: "brief", w: 5, h: 8 },
    { type: "inbox", w: 7, h: 7 },
    { type: "github", w: 5, h: 6 },
  ],
  gtm: [
    { type: "leads", w: 7, h: 5 },
    { type: "raise", w: 5, h: 7 },
    { type: "numbers", w: 7, h: 4, title: "Marketing", config: NUMBERS([["Site visitors"], ["Signups"], ["Demos booked"], ["Ad spend", "$"]]) },
    { type: "brief", w: 5, h: 8 },
    { type: "metrics", w: 7, h: 3 },
    { type: "todo", w: 7, h: 4, title: "Campaigns" },
    { type: "investors", w: 5, h: 4 },
    { type: "inbox", w: 7, h: 7 },
  ],
};

function seedsFor(business: BusinessType | null | undefined, role: Role | null | undefined): Seed[] {
  if (role === "engineer" || role === "gtm") return ROLE_PANELS[role];
  const { panels } = BUSINESS_BY_ID[business ?? "other"] ?? BUSINESS_BY_ID.other;
  // What shipped is on the engineer's board. The CEO's has the raise in its place.
  return role === "ceo" ? panels.map((p) => (p.type === "github" ? { ...p, type: "raise" } : p)) : panels;
}

/** The panels worth suggesting to someone in this role. */
export const suggestedPanels = (business: BusinessType, role: Role): Set<string> => new Set([...seedsFor(business, role), ...(role === "ceo" ? BUSINESS_BY_ID[business].panels : [])].map((p) => p.type));

export const BUSINESS_BY_ID = Object.fromEntries(BUSINESS_TYPES.map((b) => [b.id, b])) as Record<BusinessType, BusinessDef>;

export function newPanelId(type: string): string {
  return `${type}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Packs items left to right, wrapping rows, the way a person would lay them out. */
function pack(sizes: { i: string; w: number; h: number }[]): WorkspaceLayoutItem[] {
  const heights = new Array(GRID_COLS).fill(0);
  return sizes.map(({ i, w, h }) => {
    const width = Math.min(w, GRID_COLS);
    let bestX = 0;
    let bestY = Infinity;
    for (let x = 0; x + width <= GRID_COLS; x++) {
      const y = Math.max(...heights.slice(x, x + width));
      if (y < bestY) {
        bestY = y;
        bestX = x;
      }
    }
    for (let x = bestX; x < bestX + width; x++) heights[x] = bestY + h;
    return { i, x: bestX, y: bestY, w: width, h };
  });
}

export function buildWorkspace(business: BusinessType | null | undefined, role?: Role | null): Workspace {
  const panels: WorkspacePanel[] = [];
  const sizes: { i: string; w: number; h: number }[] = [];
  for (const seed of seedsFor(business, role)) {
    const panelDef = PANEL_BY_TYPE[seed.type];
    if (!panelDef) continue;
    const id = newPanelId(seed.type);
    panels.push({ id, type: seed.type, title: seed.title ?? null, config: structuredClone(seed.config ?? {}) });
    sizes.push({ i: id, w: seed.w ?? panelDef.w, h: seed.h ?? panelDef.h });
  }
  return { version: 1, panels, layout: pack(sizes) };
}

export const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
