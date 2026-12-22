import { Search, Settings } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { api, type Monitor } from "../lib/api";
import { useApp } from "../lib/app";
import { cn, modKey } from "../lib/utils";
import AskOverlay from "./AskOverlay";
import CommandBar from "./CommandBar";

const NAV = [
  { to: "/", label: "Home" },
  { to: "/inbox", label: "Inbox" },
  { to: "/systems", label: "Systems" },
  { to: "/updates", label: "Investor update" },
];

/**
 * The top bar's bottom edge is the business's horizon line: a hairline while
 * everything is up, a red line with the name of what broke when something is down.
 */
function useHealth(pathname: string) {
  const [down, setDown] = useState<Monitor[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .systems()
        .then((r) => alive && setDown(r.monitors.filter((m) => m.status === "down")))
        .catch(() => alive && setDown(null));
    void load();
    const t = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [pathname]);
  return down;
}

export default function Shell({ children }: { children: ReactNode }) {
  const { me, setCommandOpen } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [urgent, setUrgent] = useState(0);
  const down = useHealth(location.pathname);

  // The open email is in the query string, so sending or archiving one refreshes the count too.
  useEffect(() => {
    let alive = true;
    api
      .inbox("urgent")
      .then((r) => alive && setUrgent(r.emails.length))
      .catch(() => alive && setUrgent(0));
    return () => {
      alive = false;
    };
  }, [location.pathname, location.search]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setCommandOpen]);

  const outage = down && down.length > 0;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-base">
      <header className="relative z-20 shrink-0 bg-base">
        <div className="flex h-14 items-center gap-8 px-8">
          <button onClick={() => navigate("/")} title={me?.company_name || "FundaOS"} className="shrink-0">
            <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-fg text-[12px] font-bold text-bg">F</span>
          </button>

          <nav className="flex h-full items-stretch gap-5" aria-label="Main">
            {NAV.map(({ to, label }) => (
              <NavLink key={to} to={to} end={to === "/"} className="group relative flex items-center">
                {({ isActive }) => (
                  <span
                    className={cn(
                      "flex items-center gap-1.5 text-[13px] transition-colors duration-150",
                      isActive ? "text-fg" : "text-subtle group-hover:text-fg",
                    )}
                  >
                    {label}
                    {to === "/inbox" && urgent > 0 && <span className="h-1.5 w-1.5 rounded-full bg-accent" title={`${urgent} urgent`} />}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1">
            {outage && (
              <button
                onClick={() => navigate("/systems")}
                className="mr-2 flex items-center gap-2 text-[12px] text-bad"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-bad" />
                {down!.map((m) => m.name).join(", ")} down
              </button>
            )}
            {me?.server?.demo_mode && <span className="mr-2 text-[12px] text-subtle">Demo</span>}
            <button
              onClick={() => setCommandOpen(true)}
              title={`Ask or jump (${modKey}K)`}
              className="rounded-lg p-2 text-subtle transition-colors duration-150 hover:bg-base-3 hover:text-fg"
            >
              <Search className="h-4 w-4" />
            </button>
            <NavLink
              to="/settings"
              title="Settings"
              className={({ isActive }) =>
                cn("rounded-lg p-2 transition-colors duration-150 hover:bg-base-3 hover:text-fg", isActive ? "text-fg" : "text-subtle")
              }
            >
              <Settings className="h-4 w-4" />
            </NavLink>
          </div>
        </div>
        <div className={cn("h-px w-full transition-colors duration-300", outage ? "h-[2px] bg-bad" : "bg-transparent")} />
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>

      <CommandBar />
      <AskOverlay />
    </div>
  );
}
