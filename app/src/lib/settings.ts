import { useEffect } from "react";
import { useLocation, useSearchParams } from "react-router-dom";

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
};

/** Scrolls Settings to the part named in the address, and puts the focus there. */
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
      el.scrollIntoView({ block: "center" });
      el.focus({ preventScroll: true });
    }, 100);
    return () => window.clearInterval(timer);
  }, [part, key]);
}
