import { AnimatePresence, motion } from "framer-motion";
import { Activity, ArrowRight, Inbox, LayoutDashboard, Plus, Search, Send, Settings, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../lib/app";
import { cn } from "../lib/utils";

const COMMANDS = [
  { label: "Go to Home", to: "/", icon: LayoutDashboard },
  { label: "Add a panel to Home", to: "/?add=1", icon: Plus },
  { label: "Go to Inbox", to: "/inbox", icon: Inbox },
  { label: "Go to Systems", to: "/systems", icon: Activity },
  { label: "Draft this month's investor update", to: "/updates?new=1", icon: Send },
  { label: "Open Settings", to: "/settings", icon: Settings },
];

const SUGGESTIONS = [
  "Why did signups drop on Tuesday?",
  "How much runway do we have?",
  "Who are our biggest customers emailing us this week?",
  "What did we ship in the last 7 days?",
];

export default function CommandBar() {
  const { commandOpen, setCommandOpen, ask } = useApp();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    const commands = COMMANDS.filter((c) => !q || c.label.toLowerCase().includes(q)).map((c) => ({ kind: "nav" as const, ...c }));
    const asks = q
      ? [{ kind: "ask" as const, label: query.trim(), icon: Sparkles }]
      : SUGGESTIONS.map((s) => ({ kind: "ask" as const, label: s, icon: Sparkles }));
    return q ? [...asks, ...commands] : [...commands, ...asks];
  }, [query]);

  useEffect(() => {
    if (commandOpen) {
      setQuery("");
      setIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [commandOpen]);

  useEffect(() => setIndex(0), [query]);

  function run(i: number) {
    const opt = options[i];
    if (!opt) return;
    setCommandOpen(false);
    if (opt.kind === "nav") navigate(opt.to);
    else void ask(opt.label);
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") setCommandOpen(false);
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => Math.min(i + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(index);
    }
  }

  return (
    <AnimatePresence>
      {commandOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/45"
            onClick={() => setCommandOpen(false)}
          />
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="fixed left-1/2 top-[10vh] z-50 w-[640px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-xl border border-base bg-base-2 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]"
          >
            <div className="flex items-center gap-3 border-b border-base px-4 py-3.5">
              <Search className="h-5 w-5 text-subtle" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKey}
                placeholder="Ask about your business, or jump somewhere…"
                className="flex-1 bg-transparent text-fg text-[15px] placeholder:text-subtle focus:outline-none"
              />
              <kbd className="rounded border border-base px-1.5 text-[10px] text-subtle">esc</kbd>
            </div>
            <div className="max-h-[50vh] overflow-y-auto p-2">
              {options.map((opt, i) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={`${opt.kind}-${opt.label}`}
                    onMouseEnter={() => setIndex(i)}
                    onClick={() => run(i)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-[13px]",
                      i === index ? "bg-base-3 text-fg" : "text-muted",
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", opt.kind === "ask" ? "text-accent" : "text-subtle")} />
                    <span className="flex-1 truncate">{opt.kind === "ask" && query ? `Ask: ${opt.label}` : opt.label}</span>
                    {i === index && <ArrowRight className="h-3.5 w-3.5 text-subtle" />}
                  </button>
                );
              })}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
