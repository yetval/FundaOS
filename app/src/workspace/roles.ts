import type { Role } from "../lib/api";

export interface RoleDef {
  id: Role;
  name: string;
  blurb: string;
  /** What the ask box offers. */
  questions: string[];
}

export const ROLES: RoleDef[] = [
  {
    id: "ceo",
    name: "CEO",
    blurb: "Runway, revenue, raising and what needs you today.",
    questions: ["How much runway do we have?", "What needs my attention today?", "Which investors should I follow up with?", "Any customers unhappy right now?"],
  },
  {
    id: "engineer",
    name: "Founding engineer",
    blurb: "Open issues, AI tokens left, what shipped and what is down.",
    questions: ["What are the most recent issues?", "What did we ship this week?", "Did anything go down in the last 7 days?", "Which bugs are customers waiting on?"],
  },
  {
    id: "gtm",
    name: "Go-to-market",
    blurb: "Leads, marketing numbers, revenue and raising.",
    questions: ["Which leads are waiting on us?", "How many customers did we add this month?", "Where does the raise stand?", "Who are our biggest customers?"],
  },
];

export const roleOf = (me: { role?: Role | null } | null): Role => me?.role ?? "ceo";
export const roleDef = (role: Role): RoleDef => ROLES.find((r) => r.id === role) ?? ROLES[0];
