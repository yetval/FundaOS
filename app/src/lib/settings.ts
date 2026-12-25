import { useEffect } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useKeptState } from "./kept.ts";

/** What Settings is made of, in the order of its list. */
export const SECTIONS = [
  { id: "apps", name: "Apps" },
  { id: "company", name: "Company" },
  { id: "look", name: "Look and keys" },
  { id: "data", name: "Your data" },
  { id: "server", name: "Server" },
] as const;
export type Section = (typeof SECTIONS)[number]["id"];

const isSection = (id: string | null): id is Section => SECTIONS.some((s) => s.id === id);
/** Where `?open=` leads: a section by its own name, or the apps, for one of them. */
export const sectionOf = (part: string | null): Section | null => (!part ? null : isSection(part) ? part : "apps");

/** The section on show. `?open=` and `?show=` pick it. Without them it is the one that was open last. */
export function useSection(): [Section, (id: Section) => void] {
  const [params, setParams] = useSearchParams();
  const [last, setLast] = useKeptState<Section>("settings:section", "apps");
  const show = params.get("show");
  const section = sectionOf(params.get("open")) ?? (isSection(show) ? show : last);
  useEffect(() => setLast(section), [section, setLast]);
  return [section, (id) => setParams({ show: id }, { replace: true })];
}

/** The parts of Settings another screen can open directly. "company" holds cash and monthly expenses. */
export type SettingsPart = "gmail" | "stripe" | "github" | "mercury" | "calendar" | "company" | "ai" | "apps" | "server";

export const settingsLink = (part: SettingsPart) => (part === "ai" ? "/models" : `/settings?open=${part}`);

// On the founder's own computer the key's field is the place to be. Elsewhere it's the account's row.
const KEY_FIELD: Partial<Record<SettingsPart, string>> = {
  gmail: "GMAIL_ADDRESS",
  calendar: "CALENDAR_ICS_URL",
  stripe: "STRIPE_API_KEY",
  mercury: "MERCURY_API_TOKEN",
  github: "GITHUB_TOKEN",
  company: "cash_on_hand",
  server: "server-address",
};

/** Scrolls to the part of a section that is named in the address, and puts the focus there. */
export function useOpenSettingsPart() {
  const [params] = useSearchParams();
  const { key } = useLocation(); // changes when the same part is asked for again
  const part = params.get("open") as SettingsPart | null;
  useEffect(() => {
    if (!part) return;
    // The accounts show up a moment after the page does.
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = document.getElementById(KEY_FIELD[part] ?? "") ?? document.getElementById(`settings-${part}`);
      if (el || ++tries > 50) window.clearInterval(timer);
      if (!el) return;
      if (!el.matches("[role=tabpanel]")) el.scrollIntoView({ block: "center" }); // a whole section starts at its top
      el.focus({ preventScroll: true });
    }, 100);
    return () => window.clearInterval(timer);
  }, [part, key]);
}
