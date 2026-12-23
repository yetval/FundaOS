import { AnimatePresence, motion } from "framer-motion";
import { Activity, Gauge, Inbox, LayoutDashboard, PanelsTopLeft, PenLine, Plus, Search, Send, Settings, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../lib/app";
import { cn, modKey } from "../lib/utils";
import { toBoards } from "../workspace/boards";
import { saver } from "../workspace/saver";
import { Kbd } from "./ui";

const COMMANDS: { label: string; to: string; icon: typeof Plus; keys?: string }[] = [
  { label: "Go to Home", to: "/", icon: LayoutDashboard, keys: "1" },
  { label: "Go to Inbox", to: "/inbox", icon: Inbox, keys: "2" },
  { label: "Go to Systems", to: "/systems", icon: Activity, keys: "3" },
  { label: "Go to Investor update", to: "/updates", icon: Send, keys: "4" },
  { label: "Plan runway", to: "/runway", icon: Gauge },
  { label: "Draft this month's investor update", to: "/updates?new=1", icon: PenLine },
  { label: "Add a panel to Home", to: "/?add=1", icon: Plus },
  { label: "New board", to: "/?newboard=1", icon: PanelsTopLeft },
  { label: "Open Settings", to: "/settings", icon: Settings, keys: "," },
];

const SUGGESTIONS = [
  "Why did signups drop on Tuesday?",
  "How much runway do we have?",
  "Who are our biggest customers emailing us this week?",
  "What did we ship in the last 7 days?",
];

export default function CommandBar() {
  const { me, commandOpen, setCommandOpen, ask } = useApp();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Read when the bar opens, so a board made a moment ago is there before it is saved.
    const saved = commandOpen && me ? saver.current(me) : null;
    const boards = saved ? toBoards(saved).boards : [];
    const switches =
      boards.length > 1 ? boards.map((b) => ({ label: `Open board: ${b.name}`, to: `/?board=${encodeURIComponent(b.id)}`, icon: LayoutDashboard, keys: undefined })) : [];
    const commands = [...COMMANDS.slice(0, 4), ...switches, ...COMMANDS.slice(4)].filter((c) => !q || c.label.toLowerCase().includes(q)).map((c) => ({ kind: "nav" as const, ...c }));
    const asks = q
      ? [{ kind: "ask" as const, label: query.trim(), icon: Sparkles }]
      : SUGGESTIONS.map((s) => ({ kind: "ask" as const, label: s, icon: Sparkles }));
    return q ? [...asks, ...commands] : [...commands, ...asks];
  }, [query, commandOpen, me]);

  useEffect(() => {
    if (commandOpen) {
      setQuery("");
      setIndex(0);
      inputRef.current?.focus();
      const onKey = (e: KeyboardEvent) => e.key === "Escape" && setCommandOpen(false);
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }
  }, [commandOpen, setCommandOpen]);

  useEffect(() => setIndex(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  function run(i: number) {
    const opt = options[i];
    if (!opt) return;
    setCommandOpen(false);
    if (opt.kind === "nav") navigate(opt.to);
    else void ask(opt.label);
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => (i + 1) % options.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => (i - 1 + options.length) % options.length);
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
            transition={{ duration: 0.12 }}
            className="fixed inset-0 z-50 bg-black/45"
            onClick={() => setCommandOpen(false)}
          />
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.08 } }}
            transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
            role="dialog"
            aria-label="Ask or jump"
            className="fixed left-1/2 top-[10vh] z-50 w-[640px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-xl border border-base bg-base-2 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]"
          >
            <div className="flex items-center gap-3 border-b border-base px-4 py-3.5">
              <Search className="h-5 w-5 text-subtle" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKey}
                role="combobox"
                aria-expanded
                aria-controls="command-options"
                aria-activedescendant={`command-${index}`}
                placeholder="Ask about your business, or jump somewhere…"
                className="flex-1 bg-transparent text-fg text-[15px] placeholder:text-subtle focus:outline-none"
              />
              <Kbd>esc</Kbd>
            </div>
            <div ref={listRef} id="command-options" role="listbox" aria-label="Commands" className="max-h-[56vh] overflow-y-auto p-2">
              {options.map((opt, i) => {
                const Icon = opt.icon;
                const heading = i === 0 || options[i - 1].kind !== opt.kind;
                return (
                  <div key={opt.kind === "nav" ? opt.to : opt.label} role="presentation">
                  {heading && (
                    <div role="presentation" className={cn("px-3 pb-1 text-[11px] text-subtle", i === 0 ? "pt-1" : "pt-3")}>
                      {opt.kind === "nav" ? "Actions" : "Ask"}
                    </div>
                  )}
                  <button
                    id={`command-${i}`}
                    role="option"
                    aria-selected={i === index}
                    tabIndex={-1}
                    onMouseMove={() => i !== index && setIndex(i)}
                    onClick={() => run(i)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-[13px]",
                      i === index ? "bg-base-3 text-fg" : "text-muted",
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", "text-subtle")} />
                    <span className="flex-1 truncate">{opt.kind === "ask" && query ? `Ask: ${opt.label}` : opt.label}</span>
                    {opt.kind === "nav" && opt.keys && <span className="text-[11px] text-subtle">{modKey}{opt.keys}</span>}
                    {i === index && !(opt.kind === "nav" && opt.keys) && <Kbd>↵</Kbd>}
                  </button>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
