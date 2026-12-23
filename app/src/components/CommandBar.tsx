import { AnimatePresence, motion } from "framer-motion";
import { Activity, Blocks, Bot, Gauge, Handshake, Inbox, LayoutDashboard, ListRestart, type LucideIcon, Mail, Megaphone, PanelsTopLeft, PenLine, Plus, Search, Send, Settings, Sparkles, Store, UserRound } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Role } from "../lib/api";
import { useApp } from "../lib/app";
import { matches, order } from "../lib/commands";
import { useDialogFocus } from "../lib/dialog";
import { useInbox } from "../lib/inbox";
import { navFor, PAGES } from "../lib/nav";
import { cn, modKey } from "../lib/utils";
import { toBoards } from "../workspace/boards";
import { ROLES, roleDef, roleOf } from "../workspace/roles";
import { saver } from "../workspace/saver";
import { Kbd } from "./ui";

const ICONS: Record<string, LucideIcon> = { "/": LayoutDashboard, "/inbox": Inbox, "/systems": Activity, "/updates": Send, "/runway": Gauge, "/raise": Handshake, "/models": Bot, "/market": Store, "/media": Megaphone };

interface Command {
  label: string;
  to: string;
  icon: LucideIcon;
  keys?: string;
  /** Opens this role's view first. */
  role?: Role;
}

const COMMANDS: Command[] = [
  { label: "Draft this month's investor update", to: "/updates?new=1", icon: PenLine },
  { label: "Add a card to Home", to: "/?add=1", icon: Plus },
  { label: "New board", to: "/?newboard=1", icon: PanelsTopLeft },
  { label: "Link more apps", to: "/settings?open=apps", icon: Blocks },
  { label: "Go through setup again", to: "/setup", icon: ListRestart },
  { label: "Open Settings", to: "/settings", icon: Settings, keys: "," },
];

/** Every screen, first the ones in this role's top bar, which have a shortcut. */
function pages(role: Role): Command[] {
  const nav = navFor(role);
  return [...nav, ...PAGES.filter((p) => !nav.includes(p))].map((p) => {
    const at = nav.indexOf(p);
    return { label: `Go to ${p.label}`, to: p.to, icon: ICONS[p.to], keys: at < 0 ? undefined : String(at + 1) };
  });
}

type Option = (Command & { kind: "nav" }) | { kind: "mail"; label: string; to: string; icon: LucideIcon } | { kind: "ask"; label: string; icon: LucideIcon };

const HEADING = { nav: "Go to", mail: "Mail", ask: "Ask" };

export default function CommandBar() {
  const { me, switchRole, commandOpen, setCommandOpen, ask } = useApp();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [problem, setProblem] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inbox = useInbox();
  const aiOff = me?.server?.ai_enabled === false;
  useDialogFocus(boxRef, commandOpen);

  const options = useMemo<Option[]>(() => {
    const q = query.trim().toLowerCase();
    // Read when the bar opens, so a board made a moment ago is there before it is saved.
    const saved = commandOpen && me ? saver.current(me) : null;
    const boards = saved ? toBoards(saved).boards : [];
    const role = roleOf(me);
    const switches: Command[] = boards.length > 1 ? boards.map((b) => ({ label: `Open board: ${b.name}`, to: `/?board=${encodeURIComponent(b.id)}`, icon: LayoutDashboard })) : [];
    const views: Command[] = ROLES.filter((r) => r.id !== role).map((r) => ({ label: `Switch to the ${r.name} view`, to: "/", icon: UserRound, role: r.id }));
    const commands = [...pages(role), ...switches, ...COMMANDS, ...views].filter((c) => !q || matches(c.label, q)).map((c) => ({ kind: "nav" as const, ...c }));
    const mail = (q ? inbox ?? [] : [])
      .filter((e) => matches(`${e.from_name ?? ""} ${e.from_email ?? ""} ${e.subject ?? ""}`, q))
      .slice(0, 5)
      .map((e) => ({ kind: "mail" as const, label: `${e.from_name || e.from_email}: ${e.subject || "(no subject)"}`, to: `/inbox?id=${encodeURIComponent(e.id)}`, icon: Mail }));
    const asks = q
      ? [{ kind: "ask" as const, label: query.trim(), icon: Sparkles }]
      : roleDef(role).questions.map((s) => ({ kind: "ask" as const, label: s, icon: Sparkles }));
    return q ? order<Option>(q, { commands, mail, ask: asks }) : [...commands, ...asks];
  }, [query, commandOpen, me, inbox]);

  useEffect(() => {
    if (commandOpen) {
      setQuery("");
      setIndex(0);
      setProblem("");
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
    if (opt.kind === "nav" && opt.role) {
      setProblem("");
      void switchRole(opt.role).then(
        () => {
          setCommandOpen(false);
          navigate(opt.to);
        },
        (e: Error) => setProblem(e.message),
      );
      return;
    }
    setCommandOpen(false);
    if (opt.kind === "ask") void ask(opt.label);
    else navigate(opt.to);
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
            ref={boxRef}
            role="dialog"
            aria-modal="true"
            aria-label="Ask or jump"
            className="fixed left-1/2 top-[10vh] z-50 w-[640px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-2xl bg-base-2 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]"
          >
            <div className="flex items-center gap-3 px-5 pb-2 pt-4">
              <Search className="h-5 w-5 text-subtle" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKey}
                role="combobox"
                aria-expanded
                aria-label="Ask or jump"
                aria-controls="command-options"
                aria-activedescendant={`command-${index}`}
                placeholder="Ask about your business, or jump somewhere…"
                className="flex-1 bg-transparent text-fg text-base placeholder:text-subtle outline-none"
              />
              <Kbd>esc</Kbd>
            </div>
            {problem && (
              <p role="alert" className="px-5 pb-2 text-sm text-bad">
                {problem}
              </p>
            )}
            <div ref={listRef} id="command-options" role="listbox" aria-label="Commands" className="max-h-[56vh] overflow-y-auto p-2">
              {options.map((opt, i) => {
                const Icon = opt.icon;
                const heading = i === 0 || options[i - 1].kind !== opt.kind;
                return (
                  <div key={`${opt.kind}-${i}`} role="presentation">
                  {heading && (
                    <div role="presentation" className={cn("px-3 pb-1 text-xs text-subtle", i === 0 ? "pt-1" : "pt-3")}>
                      {HEADING[opt.kind]}
                      {opt.kind === "ask" && aiOff && ". Answers need an AI model, which you set up under AI models"}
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
                      "flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm",
                      i === index ? "bg-base-3 text-fg" : "text-muted",
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", "text-subtle")} />
                    <span className="flex-1 truncate">{opt.kind === "ask" && query ? `Ask: ${opt.label}` : opt.label}</span>
                    {opt.kind === "nav" && opt.keys && <span className="text-2xs text-subtle">{modKey}{opt.keys}</span>}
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
