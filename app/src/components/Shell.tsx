import { motion } from "framer-motion";
import { Inbox, LayoutDashboard, Activity, Send, Settings, Sparkles, Command } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { cn, modKey } from "../lib/utils";
import ChatDrawer from "./ChatDrawer";
import CommandBar from "./CommandBar";

const NAV = [
  { to: "/", icon: LayoutDashboard, label: "Today" },
  { to: "/inbox", icon: Inbox, label: "Inbox" },
  { to: "/systems", icon: Activity, label: "Systems" },
  { to: "/updates", icon: Send, label: "Investor update" },
  { to: "/settings", icon: Settings, label: "Settings" },
];

export default function Shell({ children }: { children: ReactNode }) {
  const { me, setChatOpen, setCommandOpen } = useApp();
  const location = useLocation();
  const [urgent, setUrgent] = useState(0);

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

  return (
    <div className="flex h-full overflow-hidden bg-base">
      <nav className="flex w-60 shrink-0 flex-col border-r border-base bg-base-2">
        <div className="border-b border-base px-5 py-5">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-accent text-[11px] font-black text-on-accent">F</div>
            <span className="text-sm font-bold text-base">FundaOS</span>
          </div>
          <div className="mt-1 truncate text-xs text-subtle">{me?.company_name || "Founder command center"}</div>
        </div>

        <div className="px-3 pt-3">
          <button
            onClick={() => setCommandOpen(true)}
            className="flex w-full items-center gap-2 rounded-lg border border-base bg-base px-3 py-2 text-left text-sm text-subtle hover:text-base"
          >
            <Command className="h-4 w-4" />
            <span className="flex-1">Ask anything</span>
            <kbd className="rounded border border-base px-1.5 text-[10px]">{modKey}K</kbd>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-3">
          {NAV.map(({ to, icon: Icon, label }) => (
            <NavLink key={to} to={to} end={to === "/"}>
              {({ isActive }) => (
                <div
                  className={cn(
                    "mx-2 flex items-center gap-3 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors",
                    isActive ? "bg-accent-soft text-accent" : "text-muted hover:bg-base-3 hover:text-base",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="flex-1">{label}</span>
                  {to === "/inbox" && urgent > 0 && (
                    <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] leading-none text-on-accent">
                      {Math.min(urgent, 99)}
                    </span>
                  )}
                </div>
              )}
            </NavLink>
          ))}
        </div>

        <div className="border-t border-base p-3">
          {me?.server?.demo_mode && (
            <div className="mb-2 rounded-lg bg-accent-soft px-3 py-1.5 text-[11px] font-medium text-accent">Demo data</div>
          )}
          <div className="flex items-center gap-3 px-2 py-1">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-base bg-base-3 text-xs font-bold text-muted">
              {(me?.name || me?.email || "F")[0]?.toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-base">{me?.name || "Founder"}</div>
              <div className="truncate text-xs text-subtle">{me?.email}</div>
            </div>
            <button
              onClick={() => setChatOpen(true)}
              title="Open chat"
              className="rounded-md p-1.5 text-subtle hover:bg-base-3 hover:text-accent"
            >
              <Sparkles className="h-4 w-4" />
            </button>
          </div>
        </div>
      </nav>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <motion.div
          key={location.pathname}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {children}
        </motion.div>
      </main>

      <CommandBar />
      <ChatDrawer />
    </div>
  );
}
