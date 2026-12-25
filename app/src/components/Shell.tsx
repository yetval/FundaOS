import { Search, Settings } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type UIEvent } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { api, type Monitor, type Role } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { loadInbox, retryDrafts, useInbox } from "../lib/inbox";
import { arrived, comingTo } from "../lib/focus";
import { keep, returnTo, startAt } from "../lib/kept";
import { useAsync } from "../lib/useAsync";
import { holds, navFor, PAGES, shortcutTarget } from "../lib/nav";
import { useReachable, useReconnect } from "../lib/online";
import { savePlan } from "../lib/runwayPlan";
import { cn, isMac, modKey } from "../lib/utils";
import { ROLES, roleOf } from "../workspace/roles";
import AskOverlay from "./AskOverlay";
import CommandBar from "./CommandBar";
import DemoMenu from "./DemoMenu";
import Notices from "./Notices";
import Shortcuts from "./Shortcuts";
import { Brand, IconButton } from "./ui";

const URGENT = "fundaos.urgent";

/** What is down right now. The top bar names it and turns its bottom edge red. */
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
  const { me, switchRole, chatOpen, commandOpen, setCommandOpen, setChatOpen } = useApp();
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
  const mail = useInbox();
  const urgent = mail?.filter((e) => e.lane === "urgent").length ?? 0;
  // Until the mail is here the count of last time keeps its place, unseen, so the names after it don't move.
  const [before] = useState(() => localStorage.getItem(URGENT) ?? "");
  useEffect(() => {
    if (mail) localStorage.setItem(URGENT, urgent ? String(urgent) : "");
  }, [mail, urgent]);

  useEffect(() => {
    void loadInbox().catch(() => undefined);
  }, [location.pathname]);
  useEffect(() => {
    // Snoozed mail comes back by itself, even when the app stays open on one screen.
    const t = window.setInterval(() => void loadInbox().catch(() => undefined), 60_000);
    return () => window.clearInterval(t);
  }, []);
  useReconnect(() => {
    retryDrafts();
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
      comingTo(to, location.pathname);
      navigate(to);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commandOpen, setCommandOpen, setChatOpen, navigate, role, location.pathname]);

  const outage = down.length > 0;

  // One scroller holds every screen. Each one opens where it was left, and at its top the first time.
  const main = useRef<HTMLElement>(null);
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (!main.current) return;
    returning.current = true;
    return returnTo(main.current, startAt(location.pathname, location.search), () => (returning.current = false));
  }, [location.pathname, role]); // eslint-disable-line react-hooks/exhaustive-deps
  const noteScroll = (e: UIEvent<HTMLElement>) => e.target === e.currentTarget && !returning.current && keep(`scroll:${location.pathname}`, e.currentTarget.scrollTop);
  useEffect(() => {
    const page = PAGES.find((p) => p.to === location.pathname)?.label ?? (location.pathname === "/settings" ? "Settings" : "");
    document.title = page ? `${page} · FundaOS` : "FundaOS";
    arrived();
  }, [location.pathname, role]);

  // On Windows and Linux the arrow keys change a closed list at once. The view follows on Enter or on leaving it.
  const [choosing, setChoosing] = useState<Role | null>(null);
  const byKey = useRef(false);
  const choose = () => {
    if (choosing && choosing !== role) void openView(choosing);
    setChoosing(null);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-base">
      {/* As wide as the screens below, which leave 8px for the scrollbar. */}
      <header className="relative z-20 shrink-0 bg-base pr-2">
        <div className="mx-auto flex h-12 max-w-[1824px] items-center gap-5 px-8 xl:gap-7">
          <button
            onClick={() => navigate("/")}
            aria-label="FundaOS home"
            title={me?.company_name || "FundaOS"}
            className="press flex h-8 shrink-0 items-center rounded-md transition-[opacity,scale] hover:opacity-80"
          >
            <Brand className="h-5" />
          </button>

          <nav className="flex h-full items-stretch gap-6 whitespace-nowrap xl:gap-7" aria-label="Main">
            {navFor(role).map((place, i) => {
              const on = holds(place, location.pathname);
              return (
                <Link
                  key={place.label}
                  to={place.to}
                  // The place the founder is already in goes back to its top.
                  onClick={() => place.to === location.pathname && main.current?.scrollTo(0, 0)}
                  aria-current={on ? (place.to === location.pathname ? "page" : "true") : undefined}
                  title={`${place.label} (${modKey}${i + 1})`}
                  className={cn("flex items-center gap-1.5 text-sm transition-[color,opacity] -outline-offset-4 active:opacity-60", on ? "text-fg" : "text-subtle hover:text-fg")}
                >
                  {place.label}
                  {place.to === "/inbox" && !mail && before && (
                    <span aria-hidden className="tabular invisible text-xs font-medium">
                      {before}
                    </span>
                  )}
                  {place.to === "/inbox" && urgent > 0 && (
                    <span className="tabular text-xs font-medium text-accent">
                      {urgent}
                      <span className="sr-only"> urgent</span>
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-1">
            {outage && (
              <button
                onClick={() => navigate("/systems")}
                title={`${down.map((m) => m.name).join(", ")} down`}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium text-bad xl:mr-2"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-bad" />
                <span className="hidden truncate xl:inline xl:max-w-56">{down.map((m) => m.name).join(", ")}</span>
                <span className="xl:hidden">{down.length}</span> down
              </button>
            )}
            {!reachable && (
              <span role="status" className="appear mr-2 text-xs text-muted" title="Can't reach your server. This is the last saved data.">
                Reconnecting…
              </span>
            )}
            {problem && (
              <span role="alert" className="mr-2 max-w-72 truncate text-xs text-bad" title={problem}>
                {problem}
              </span>
            )}
            <select
              value={choosing ?? role}
              disabled={switching}
              onPointerDown={() => (byKey.current = false)}
              onKeyDown={(e) => {
                byKey.current = !isMac;
                if (e.key === "Enter" && choosing) {
                  e.preventDefault();
                  choose();
                }
                if (e.key === "Escape") setChoosing(null);
              }}
              onBlur={choose}
              onChange={(e) => (byKey.current ? setChoosing(e.target.value as Role) : void openView(e.target.value as Role))}
              aria-label="View"
              className="press-fill h-8 text-right [field-sizing:content] rounded-lg bg-transparent px-2 text-sm text-muted outline-none transition-colors hover:bg-base-3 hover:text-fg focus-visible:ring-1 focus-visible:ring-[rgb(var(--ring))]"
            >
              {ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            {me?.server?.demo_mode && <DemoMenu />}
            <IconButton label="Ask or jump" title={`Ask or jump (${modKey}K)`} onClick={() => setCommandOpen(true)} className="h-8 w-8">
              <Search className="h-4 w-4" />
            </IconButton>
            <NavLink
              to="/settings"
              title={`Settings (${modKey},)`}
              aria-label="Settings"
              className={({ isActive }) =>
                cn("press-icon -mr-2 flex h-8 w-8 items-center justify-center rounded-lg transition-[color,background-color,scale] hover:bg-base-3 hover:text-fg", isActive ? "text-fg" : "text-subtle")
              }
            >
              <Settings className="h-4 w-4" />
            </NavLink>
          </div>
        </div>
        {outage && <div className="absolute inset-x-0 -bottom-px h-0.5 bg-bad" />}
      </header>

      {/* Always with room for its scrollbar, or a long screen would be 8px narrower than a short one. */}
      <main ref={main} onScroll={noteScroll} className="min-h-0 flex-1 overflow-y-scroll">
        <div className="mx-auto h-full max-w-[1824px]">{children}</div>
      </main>

      <Notices />
      <CommandBar />
      <AskOverlay />
      <Shortcuts role={role} off={chatOpen || commandOpen} />
    </div>
  );
}
