import { Search, Settings } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { api, type Monitor, type Role } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { loadInbox, useInbox } from "../lib/inbox";
import { useAsync } from "../lib/useAsync";
import { navFor, shortcutTarget } from "../lib/nav";
import { useReachable, useReconnect } from "../lib/online";
import { savePlan } from "../lib/runwayPlan";
import { cn, isMac, modKey } from "../lib/utils";
import { ROLES, roleOf } from "../workspace/roles";
import AskOverlay from "./AskOverlay";
import CommandBar from "./CommandBar";
import { Brand } from "./ui";

/**
 * The top bar's bottom edge is the business's horizon line: a hairline while
 * everything is up, a red line with the name of what broke when something is down.
 */
function useHealth(pathname: string): Monitor[] {
  const { data } = useAsync("systems", () => api.systems());
  useEffect(() => {
    const load = () => void cache.load("systems", () => api.systems()).catch(() => undefined);
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, [pathname]);
  return data?.monitors.filter((m) => m.status === "down") ?? [];
}

export default function Shell({ children }: { children: ReactNode }) {
  const { me, switchRole, commandOpen, setCommandOpen, setChatOpen } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const role = roleOf(me);
  const [switching, setSwitching] = useState(false);
  const [problem, setProblem] = useState("");

  async function openView(next: Role) {
    setSwitching(true);
    setProblem("");
    try {
      await switchRole(next);
      navigate("/");
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setSwitching(false);
    }
  }
  const down = useHealth(location.pathname);
  const urgent = useInbox()?.filter((e) => e.lane === "urgent").length ?? 0;

  useEffect(() => {
    void loadInbox().catch(() => undefined);
  }, [location.pathname]);
  useEffect(() => {
    // Snoozed mail comes back by itself, even when the app stays open on one screen.
    const t = window.setInterval(() => void loadInbox().catch(() => undefined), 60_000);
    return () => window.clearInterval(t);
  }, []);
  useReconnect(() => {
    void loadInbox(true).catch(() => undefined);
    void savePlan().catch(() => undefined);
  });

  const reachable = useReachable();
  useEffect(() => {
    if (reachable) return;
    const t = window.setInterval(() => void api.me().catch(() => undefined), 3000);
    return () => window.clearInterval(t);
  }, [reachable]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen(!commandOpen);
        return;
      }
      // On Windows and Linux, Ctrl belongs to the program running in the terminal.
      if (!isMac && (e.target as HTMLElement).closest?.(".xterm")) return;
      const to = shortcutTarget(e.key, role);
      if (!to) return;
      e.preventDefault();
      setCommandOpen(false);
      setChatOpen(false);
      navigate(to);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commandOpen, setCommandOpen, setChatOpen, navigate, role]);

  const outage = down.length > 0;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-base">
      <header className="relative z-20 shrink-0 bg-base">
        <div className="flex h-14 items-center gap-5 px-6 xl:gap-7 xl:px-8">
          <button
            onClick={() => navigate("/")}
            aria-label="FundaOS home"
            title={me?.company_name || "FundaOS"}
            className="flex h-9 shrink-0 items-center rounded-md transition-opacity hover:opacity-80"
          >
            <Brand className="h-[22px]" />
          </button>

          <nav className="flex h-full items-stretch gap-4 whitespace-nowrap xl:gap-6" aria-label="Main">
            {navFor(role).map(({ to, label }, i) => (
              <NavLink key={to} to={to} end={to === "/"} title={`${label} (${modKey}${i + 1})`} className="group relative flex items-center -outline-offset-4">
                {({ isActive }) => (
                  <span
                    className={cn(
                      "flex items-center gap-1.5 text-sm transition-colors duration-150",
                      isActive ? "text-fg" : "text-subtle group-hover:text-fg",
                    )}
                  >
                    {label}
                    {to === "/inbox" && urgent > 0 && (
                      <span className="tabular text-xs font-medium text-accent">
                        {urgent}
                        <span className="sr-only"> urgent</span>
                      </span>
                    )}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1">
            {outage && (
              <button
                onClick={() => navigate("/systems")}
                className="mr-2 flex items-center gap-2 rounded-md text-sm font-medium text-bad"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-bad" />
                <span className="max-w-24 truncate xl:max-w-56">{down.map((m) => m.name).join(", ")}</span> down
              </button>
            )}
            {!reachable && (
              <span role="status" className="appear mr-2 text-xs text-muted" title="Your FundaOS server can't be reached. What you see is from the last time it could.">
                Reconnecting…
              </span>
            )}
            {problem && (
              <span role="alert" className="mr-2 max-w-72 truncate text-xs text-bad" title={problem}>
                {problem}
              </span>
            )}
            <select
              value={role}
              disabled={switching}
              onChange={(e) => void openView(e.target.value as Role)}
              aria-label="View"
              title="Whose view to show"
              className="mr-1 cursor-pointer text-right [field-sizing:content] rounded-lg bg-transparent px-2 py-1.5 text-sm text-muted outline-none transition-colors duration-150 hover:bg-base-3 hover:text-fg focus-visible:ring-1 focus-visible:ring-[rgb(var(--ring))]"
            >
              {ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            {me?.server?.demo_mode && <span className="mr-2 text-xs text-subtle">Demo</span>}
            <button
              onClick={() => setCommandOpen(true)}
              title={`Ask or jump (${modKey}K)`}
              aria-label="Ask or jump"
              className="rounded-lg p-2 text-subtle transition-colors duration-150 hover:bg-base-3 hover:text-fg"
            >
              <Search className="h-4 w-4" />
            </button>
            <NavLink
              to="/settings"
              title={`Settings (${modKey},)`}
              aria-label="Settings"
              className={({ isActive }) =>
                cn("rounded-lg p-2 transition-colors duration-150 hover:bg-base-3 hover:text-fg", isActive ? "text-fg" : "text-subtle")
              }
            >
              <Settings className="h-4 w-4" />
            </NavLink>
          </div>
        </div>
        {outage && <div className="absolute inset-x-0 -bottom-px h-0.5 bg-bad" />}
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>

      <CommandBar />
      <AskOverlay />
    </div>
  );
}
