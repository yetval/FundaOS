import { AnimatePresence, motion } from "framer-motion";
import { Activity, Blocks, Cpu, Gauge, Handshake, Inbox, Keyboard, LayoutDashboard, ListRestart, type LucideIcon, Mail, Megaphone, MessageSquare, Moon, PanelsTopLeft, PenLine, Plus, Search, Send, Settings, Store, Sun, UserRound } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Role } from "../lib/api";
import { useApp } from "../lib/app";
import { matches, order, start } from "../lib/commands";
import { useDialogFocus } from "../lib/dialog";
import { comingTo } from "../lib/focus";
import { useInbox } from "../lib/inbox";
import { canLookUp } from "../lib/lookup";
import { holds, navFor, type Page, PAGES } from "../lib/nav";
import { setDark, useDark } from "../lib/theme";
import { cn, modKey } from "../lib/utils";
import { toBoards } from "../workspace/boards";
import { ROLES, roleDef, roleOf } from "../workspace/roles";
import { saver } from "../workspace/saver";
import { Kbd } from "./ui";
import { composing } from "../lib/fields";
import { CLOSE, OPEN } from "../lib/motion";

const ICONS: Record<string, LucideIcon> = { "/": LayoutDashboard, "/inbox": Inbox, "/systems": Activity, "/updates": Send, "/runway": Gauge, "/raise": Handshake, "/models": Cpu, "/market": Store, "/media": Megaphone };

interface Command {
  label: string;
  icon: LucideIcon;
  /** What typing finds it by, when that is more than the label. */
  find?: string;
  to?: string;
  run?: () => void;
  keys?: string;
  /** Opens this role's view first. */
  role?: Role;
}

const ACTIONS: Command[] = [
  { label: "Add a card to Home", to: "/?add=1", icon: Plus },
  { label: "New board", to: "/?newboard=1", icon: PanelsTopLeft },
  { label: "Draft this month's investor update", to: "/updates?new=1", icon: PenLine },
  { label: "Link more apps", to: "/settings?open=apps", icon: Blocks },
];
const LAST_ACTIONS: Command[] = [
  // Shell shows the list of them.
  { label: "Keyboard shortcuts", run: () => window.dispatchEvent(new Event("fundaos:shortcuts")), icon: Keyboard },
  { label: "Go through setup", to: "/setup", icon: ListRestart },
];

/** Every screen, first the ones in this role's top bar, which have a shortcut. */
function pages(role: Role): Command[] {
  const nav = navFor(role);
  const placeOf = (p: Page) => nav.findIndex((n) => holds(n, p.to));
  // A group's screens are together, the one its shortcut opens first. "money" finds all of them.
  const rank = (p: Page) => (placeOf(p) < 0 ? 99 : placeOf(p)) * 2 + (nav[placeOf(p)]?.to === p.to ? 0 : 1);
  const all = [...PAGES].sort((a, b) => rank(a) - rank(b)).map((p) => {
    const at = nav.findIndex((n) => n.to === p.to);
    return { label: p.label, find: `Go to ${p.label} ${nav[placeOf(p)]?.label ?? ""} ${p.also ?? ""}`, to: p.to, icon: ICONS[p.to], keys: at < 0 ? undefined : String(at + 1) };
  });
  return [...all, { label: "Settings", find: "Go to open Settings", to: "/settings", icon: Settings, keys: "," }];
}

type Option = (Command & { kind: "page" | "action" }) | { kind: "mail"; label: string; to: string; icon: LucideIcon } | { kind: "ask"; label: string; icon: LucideIcon };

/**
 * Twelve lines of 36px, a heading counted as one, so none is cut in half. It keeps that height with one result too, and
 * nothing moves while someone types. A low window has room for nine.
 */
const LIST = "mx-2 mb-2 h-108 overflow-y-auto [@media(max-height:640px)]:h-81";

const HEADING = { page: "Go to", action: "Actions", mail: "Mail", ask: "Ask" };

export default function CommandBar() {
  const { me, switchRole, commandOpen, setCommandOpen, ask } = useApp();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const dark = useDark();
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
    const { boards, active } = saved ? toBoards(saved) : { boards: [], active: "" };
    const role = roleOf(me);
    const others = boards.length > 1 ? boards.filter((b) => pathname !== "/" || b.id !== active) : [];
    const switches: Command[] = others.map((b) => ({ label: `${b.name} board`, find: `Open board: ${b.name}`, to: `/?board=${encodeURIComponent(b.id)}`, icon: LayoutDashboard }));
    const views: Command[] = ROLES.filter((r) => r.id !== role).map((r) => ({ label: `Switch to the ${r.name} view`, to: "/", icon: UserRound, role: r.id }));
    const theme: Command = { label: dark ? "Use the light theme" : "Use the dark theme", find: `Use the ${dark ? "light" : "dark"} theme appearance mode`, run: () => setDark(!dark), icon: dark ? Sun : Moon };
    const places = [...pages(role), ...switches].map((c) => ({ kind: "page" as const, ...c }));
    const actions = [...ACTIONS, ...views, theme, ...LAST_ACTIONS].map((c) => ({ kind: "action" as const, ...c }));
    const asking = (label: string) => ({ kind: "ask" as const, label, icon: MessageSquare });
    if (!q) return start<Option, Command & { kind: "page" }, Option>(pathname, { ask: roleDef(role).questions.map(asking), pages: places, actions });
    const mail = (inbox ?? [])
      .filter((e) => matches(`${e.from_name ?? ""} ${e.from_email ?? ""} ${e.subject ?? ""}`, q))
      .slice(0, 5)
      .map((e) => ({ kind: "mail" as const, label: `${e.from_name || e.from_email}: ${e.subject || "(no subject)"}`, to: `/inbox?id=${encodeURIComponent(e.id)}`, icon: Mail }));
    return order<Option>(q, { commands: [...places, ...actions].filter((c) => matches(c.find ?? c.label, q)), mail, ask: [asking(query.trim())] });
  }, [query, commandOpen, me, inbox, pathname, dark]);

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
    if (opt.kind === "action" && opt.role) {
      setProblem("");
      void switchRole(opt.role).then(
        () => {
          setCommandOpen(false);
          comingTo("/", pathname);
          navigate("/");
        },
        (e: Error) => setProblem(e.message),
      );
      return;
    }
    setCommandOpen(false);
    if (opt.kind === "ask") void ask(opt.label);
    else if (opt.kind === "action" && opt.run) opt.run();
    else if (opt.to) {
      comingTo(opt.to, pathname);
      navigate(opt.to);
    }
  }

  function onKey(e: React.KeyboardEvent) {
    if (composing(e)) return;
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
            transition={CLOSE}
            className="fixed inset-0 z-50 bg-black/45"
            onClick={() => setCommandOpen(false)}
          />
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98, transition: CLOSE }}
            transition={OPEN}
            ref={boxRef}
            role="dialog"
            aria-modal="true"
            aria-label="Ask or jump"
            className="fixed left-1/2 top-24 z-50 w-[640px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-2xl bg-base-2 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]"
          >
            <div className="flex h-13 items-center gap-3 px-5">
              <Search className="h-4 w-4 shrink-0 text-subtle" />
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
                placeholder="Ask or jump"
                className="flex-1 bg-transparent text-fg text-base placeholder:text-subtle outline-none"
              />
              <Kbd>esc</Kbd>
            </div>
            {problem && (
              <p role="alert" className="px-5 pb-2 text-sm text-bad">
                {problem}
              </p>
            )}
            <div ref={listRef} id="command-options" role="listbox" aria-label="Commands" className={LIST}>
              {options.map((opt, i) => {
                const Icon = opt.icon;
                const keys = "keys" in opt ? opt.keys : undefined;
                const heading = i === 0 || options[i - 1].kind !== opt.kind;
                return (
                  <div key={`${opt.kind}-${i}`} role="presentation">
                  {heading && (
                    <div role="presentation" className="flex h-9 items-end px-3 pb-1.5 text-xs text-subtle">
                      {HEADING[opt.kind]}
                      {opt.kind === "ask" && query && aiOff && !canLookUp(opt.label) && ". Needs an AI model"}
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
                      "press-fill flex h-9 w-full items-center gap-3 rounded-md px-3 text-left text-sm",
                      i === index ? "bg-base-3 text-fg" : "text-muted",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-subtle" />
                    <span className="flex-1 truncate">{opt.kind === "ask" && query ? `Ask: ${opt.label}` : opt.label}</span>
                    {keys && <span className="text-2xs text-subtle">{modKey}{keys}</span>}
                    {i === index && !keys && <Kbd>↵</Kbd>}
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
