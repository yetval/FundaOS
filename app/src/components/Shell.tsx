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

  useEffect(() => {
    api
      .inbox("urgent")
      .then((r) => setUrgent(r.emails.length))
      .catch(() => setUrgent(0));
  }, [location.pathname]);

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
  const initial = (me?.name || me?.email || "F")[0]?.toUpperCase();

  return (
    <div className="flex h-full flex-col overflow-hidden bg-base">
      <header className="relative z-20 shrink-0 bg-shell">
        <div className="flex h-12 items-center gap-6 px-5">
          <button onClick={() => navigate("/")} className="flex shrink-0 items-center gap-2.5" title={me?.company_name || "FundaOS"}>
            <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-accent text-[12px] font-bold text-on-accent">F</span>
            <span className="text-[14px] font-semibold tracking-[-0.01em] text-fg">FundaOS</span>
            {me?.company_name && <span className="hidden text-[13px] text-subtle lg:inline">{me.company_name}</span>}
          </button>

          <nav className="flex h-full items-stretch gap-1" aria-label="Main">
            {NAV.map(({ to, label }) => (
              <NavLink key={to} to={to} end={to === "/"} className="group relative flex items-center px-2.5">
                {({ isActive }) => (
                  <>
                    <span
                      className={cn(
                        "flex items-center gap-1.5 text-[13px] font-medium transition-colors duration-150",
                        isActive ? "text-fg" : "text-subtle group-hover:text-fg",
                      )}
                    >
                      {label}
                      {to === "/inbox" && urgent > 0 && (
                        <span className="tabular rounded-full bg-accent px-1.5 text-[10px] font-semibold leading-4 text-on-accent">
                          {Math.min(urgent, 99)}
                        </span>
                      )}
                    </span>
                    <span
                      className={cn(
                        "absolute inset-x-2.5 bottom-0 h-[2px] rounded-full transition-colors duration-150",
                        isActive ? "bg-accent" : "bg-transparent",
                      )}
                    />
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {outage ? (
              <button
                onClick={() => navigate("/systems")}
                className="flex items-center gap-2 rounded-full px-2.5 py-1 text-[12px] font-medium text-bad hover:bg-base-3"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-bad" />
                {down!.map((m) => m.name).join(", ")} down
              </button>
            ) : (
              down && (
                <button
                  onClick={() => navigate("/systems")}
                  className="flex items-center gap-2 rounded-full px-2.5 py-1 text-[12px] text-subtle hover:bg-base-3 hover:text-fg"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-good" />
                  All systems up
                </button>
              )
            )}
            {me?.server?.demo_mode && (
              <span className="rounded-full border border-base px-2 py-0.5 text-[11px] text-subtle" title="Showing a made-up startup">
                Demo data
              </span>
            )}
            <button
              onClick={() => setCommandOpen(true)}
              className="flex w-64 items-center gap-2 rounded-lg border border-base bg-base px-2.5 py-1.5 text-left text-[13px] text-subtle transition-colors duration-150 hover:text-fg"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="flex-1">Ask or jump to…</span>
              <kbd className="rounded border border-base px-1 text-[10px]">{modKey}K</kbd>
            </button>
            <NavLink
              to="/settings"
              title="Settings"
              className={({ isActive }) =>
                cn("rounded-lg p-1.5 transition-colors duration-150 hover:bg-base-3 hover:text-fg", isActive ? "text-fg" : "text-subtle")
              }
            >
              <Settings className="h-4 w-4" />
            </NavLink>
            <span
              title={me?.email || undefined}
              className="flex h-7 w-7 items-center justify-center rounded-full border border-base bg-base-3 text-[11px] font-semibold text-muted"
            >
              {initial}
            </span>
          </div>
        </div>
        <div className={cn("h-px w-full transition-colors duration-300", outage ? "h-[2px] bg-bad" : "bg-[rgb(var(--border))]")} />
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>

      <CommandBar />
      <AskOverlay />
    </div>
  );
}
