import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, ExternalLink, Puzzle, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router-dom";
import { AppMark } from "../components/AppPicker";
import SubTabs from "../components/SubTabs";
import { Bone, Button, Card, CardTitle, ErrorNote, fieldClass, PageHeader, pickClass } from "../components/ui";
import { api, isOffline, type Market as MarketData, type MarketItem } from "../lib/api";
import { useDialogFocus } from "../lib/dialog";
import { useKeptState } from "../lib/kept";
import { AI } from "../lib/nav";
import { useAsync } from "../lib/useAsync";
import { cn, openExternal } from "../lib/utils";
import {
  addSkillCommand, agentsFor, hasSkill, installCommand, installed, inTheWay, isInstalled, isSkill, onWindows, placeOf, readable, removeSkillCommand, search, WELL_KNOWN, worksWith,
  type Installed,
} from "../workspace/agents";
import { isDesktop } from "../workspace/catalog";
import * as terminals from "../workspace/terminals";

type Item = MarketItem & { topic?: string; can?: string };
const PAGE = 24;
const nameOf = (i: MarketItem) => (isSkill(i.id) ? readable(i.name) : i.name);
const windows = onWindows();
const RUNS_HERE = new Set(agentsFor(windows).map((a) => a.id));
const madeBy = (i: MarketItem) => `${isSkill(i.id) ? "Skill" : "Agent"} by ${i.maker}`;

/** The agents on this computer. When nobody can know, the ones in the stack and the best-known ones. */
function agentsHere(m: MarketData, here: Installed | null): MarketItem[] {
  return m.agents.filter((a) => (here ? isInstalled(a.id, here) : m.stack.includes(a.id) || WELL_KNOWN.includes(a.id)));
}

/** The maker's logo. Ours are drawn on white, a GitHub picture fills the whole square. */
function Mark({ item, className }: { item: MarketItem; className?: string }) {
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  if (item.logo.startsWith("data:")) return <AppMark app={item} className={cn("h-9 w-9", className)} />;
  return (
    <span aria-hidden className={cn("flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-base-3 text-subtle", className)}>
      {state === "failed" ? (
        <Puzzle className="h-4 w-4" />
      ) : (
        <img src={item.logo} alt="" loading="lazy" draggable={false} onLoad={() => setState("shown")} onError={() => setState("failed")} className={cn("h-full w-full object-cover", state === "shown" ? "bg-white" : "opacity-0")} />
      )}
    </span>
  );
}

/** What is on this computer. Asked again after something was installed. */
function useInstalled() {
  const here = useAsync<Installed | null>("installed", installed);
  return { here: here.data, check: here.reload };
}

export default function Market() {
  const market = useAsync("market", () => api.market());
  const { here, check } = useInstalled();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<string | null>(null);
  const [typed, setTyped] = useKeptState("market:typed", "");
  const [topic, setTopic] = useKeptState("market:topic", "");
  const [shown, setShown] = useKeptState("market:shown", PAGE);
  const [agent, setAgent] = useKeptState("market:agent", "");
  const asked = params.get("show");
  const [last, setLast] = useKeptState<"agents" | "skills">("market:kind", "agents");
  const kind = asked === "skills" || asked === "agents" ? asked : last;
  // An address that asks for one of the two shows all of it, whatever was searched before.
  useEffect(() => {
    if (asked !== "agents" && asked !== "skills") return;
    setLast(asked);
    setTyped("");
    setTopic("");
    setAgent("");
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = useMemo(() => market.data && { ...market.data, agents: market.data.agents.filter((a) => RUNS_HERE.has(a.id)) }, [market.data]);

  const everything = useMemo(() => new Map<string, Item>(m ? [...m.agents, ...m.skills].map((i) => [i.id, i]) : []), [m]);
  const topics = useMemo(() => [...new Set((m?.skills ?? []).map((s) => s.topic))].sort((a, b) => (a === "More" ? 1 : b === "More" ? -1 : a.localeCompare(b))), [m]);

  if (!m) {
    return (
      <div>
        <PageHeader title="AI" beside={<SubTabs of={AI} />} />
        <div className="mx-8">
          {market.error ? (
            <ErrorNote error={isOffline(market.error) ? "The marketplace shows up here when the server is back." : market.error} action={{ label: "Try again", run: () => void market.reload() }} className="max-w-xl" />
          ) : (
            <div className="appear-late grid grid-cols-3 gap-4" aria-busy="true" aria-label="Loading">
              {[0, 1, 2].map((i) => (
                <Bone key={i} className="h-32 rounded-2xl" />
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // The stack is what they picked, and what is on this computer anyway.
  const yours = [...everything.values()].filter((i) => m.stack.includes(i.id) || isInstalled(i.id, here));
  const suggested = m.for_you.filter((s) => everything.has(s.id) && !yours.some((y) => y.id === s.id));
  const usable = agent ? m.skills.filter((s) => worksWith(s.id, agent)) : m.skills;
  // What they have is at the top already.
  const agents = typed ? m.agents : m.agents.filter((a) => !yours.some((y) => y.id === a.id));
  const all: Item[] = kind === "agents" ? agents : usable.filter((s) => !topic || s.topic === topic);
  const found = search(all, typed);
  const current = open ? everything.get(open) : undefined;
  const mine = agentsHere(m, here);

  const changeStack = async (id: string, on: boolean) => {
    const { stack } = await api.changeStack(id, on);
    market.setData({ ...market.data!, stack });
  };
  const card = (i: Item, why?: string) => <ItemCard key={i.id} item={i} why={why} state={stateOf(i, m, here)} onOpen={() => setOpen(i.id)} />;

  return (
    <div className="pb-16">
      <PageHeader title="AI" beside={<SubTabs of={AI} />} />
      <div className="mx-8 grid gap-10">
        {yours.length > 0 && (
        <section aria-labelledby="stack-title">
          <div className="mb-3">
            <CardTitle id="stack-title">Your tech stack</CardTitle>
          </div>
          <Card className="p-6">
              <ul className="flex flex-wrap gap-x-7 gap-y-4">
                {yours.map((i) => (
                  <li key={i.id}>
                    <button onClick={() => setOpen(i.id)} className="flex items-center gap-2.5 rounded-lg text-left hover:opacity-80">
                      <Mark item={i} className="h-8 w-8" />
                      <span>
                        <span className="block text-sm font-medium text-fg">{nameOf(i)}</span>
                        <span className={cn("block text-xs", isInstalled(i.id, here) === false ? "text-accent" : "text-subtle")}>
                          {isInstalled(i.id, here) === false ? "Not installed yet" : isSkill(i.id) ? "Skill" : "Agent"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
          </Card>
        </section>
        )}

        {suggested.length > 0 && (
          <section aria-labelledby="for-you-title">
            <div className="mb-3">
              <CardTitle id="for-you-title">Suggested</CardTitle>
            </div>
            <div className={rows}>{suggested.map((s) => card(everything.get(s.id)!, s.why))}</div>
          </section>
        )}

        <section aria-label="Everything">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="flex gap-1" role="tablist" aria-label="What to show">
              {(["agents", "skills"] as const).map((k) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={kind === k}
                  onClick={() => {
                    setLast(k);
                    if (asked) setParams({}, { replace: true });
                    setShown(PAGE);
                  }}
                  className={cn("rounded-lg px-3 py-1.5 text-sm font-medium transition-colors", pickClass(kind === k))}
                >
                  {k === "skills" ? "Skills" : "Agents"} <span className="tabular font-normal text-subtle">{k === "skills" ? usable.length : agents.length}</span>
                </button>
              ))}
            </div>
            {kind === "skills" && mine.length > 1 && (
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Works with">
                <span className="mr-1 text-xs text-subtle">Works with</span>
                {mine.map((a) => (
                  <button
                    key={a.id}
                    title={a.name}
                    aria-label={a.name}
                    aria-pressed={agent === a.id}
                    onClick={() => {
                      setAgent(agent === a.id ? "" : a.id);
                      setShown(PAGE);
                    }}
                    className={cn("rounded-lg p-1 transition-[background-color,opacity]", pickClass(agent === a.id), agent && agent !== a.id && "opacity-50 hover:opacity-100")}
                  >
                    <Mark item={a} className="h-6 w-6 rounded-md" />
                  </button>
                ))}
              </div>
            )}
            <label className="relative ml-auto w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" aria-hidden />
              <input
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setShown(PAGE);
                }}
                placeholder={kind === "skills" ? "Search skills" : "Search agents"}
                aria-label={kind === "skills" ? "Search skills" : "Search agents"}
                className={cn(fieldClass, "pl-9")}
              />
            </label>
            {kind === "skills" && (
              <select
                value={topic}
                onChange={(e) => {
                  setTopic(e.target.value);
                  setShown(PAGE);
                }}
                aria-label="Topic"
                className={cn(fieldClass, "w-44")}
              >
                <option value="">Every topic</option>
                {topics.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            )}
          </div>
          {found.length === 0 ? (
            <p role="alert" className="text-sm text-muted">Nothing matches that.</p>
          ) : (
            <div className={rows}>{found.slice(0, shown).map((i) => card(i))}</div>
          )}
          {found.length > shown && (
            <Button className="mt-5" onClick={() => setShown(shown + PAGE)}>
              Show more
            </Button>
          )}
          {kind === "skills" && (
            <p className="mt-6 text-xs text-subtle">
              Skills come from Anthropic's two Claude Code catalogs.{!m.live && " This list may be out of date."}
            </p>
          )}
        </section>
      </div>

      <AnimatePresence>
        {current && (
          <Details key={current.id} item={current} market={m} here={here} agent={agent} check={check} changeStack={changeStack} onOpen={setOpen} onClose={() => setOpen(null)} />
        )}
      </AnimatePresence>
    </div>
  );
}

type State = "installed" | "stack" | "waiting" | null;

function stateOf(i: Item, m: MarketData, here: Installed | null): State {
  const there = isInstalled(i.id, here);
  if (there) return "installed";
  return m.stack.includes(i.id) ? (there === false ? "waiting" : "stack") : null;
}

const STATE = { installed: "Installed", stack: "In your stack", waiting: "Not installed yet" };

/** One surface with rows in it, like the list of cards on Home. */
const rows = "grid grid-cols-2 gap-1 rounded-2xl bg-base-2 p-2 xl:grid-cols-3";

function ItemCard({ item, why, state, onOpen }: { item: Item; why?: string; state: State; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="flex min-w-0 flex-col gap-2 rounded-xl p-4 text-left transition-colors duration-150 hover:bg-base-3">
      <span className="flex w-full items-center gap-3">
        <Mark item={item} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-fg">{nameOf(item)}</span>
          <span className="block truncate text-xs text-subtle">
            {why ? madeBy(item) : `By ${item.maker}`}
          </span>
        </span>
        {state && (
          <span className={cn("flex shrink-0 items-center gap-1 text-xs", state === "waiting" ? "text-accent" : "text-subtle")}>
            {state !== "waiting" && <Check className="h-3.5 w-3.5" aria-hidden />} {STATE[state]}
          </span>
        )}
      </span>
      <span className="line-clamp-2 pl-12 text-xs text-muted">{why ?? item.about}</span>
      {item.can && <span className="pl-12 text-xs text-subtle">Can also {item.can}</span>}
    </button>
  );
}

function useTerminal(id: string) {
  return useSyncExternalStore(
    useCallback((fn) => terminals.subscribe(id, fn), [id]),
    () => terminals.status(id).status,
  );
}

/** One place a skill can go: Claude Code, or the folder every other agent reads. */
interface Target {
  id: "claude" | "shared";
  agents: MarketItem[];
  has: boolean | null;
  /** Someone else's skill has the same name there, and would be replaced. */
  blocked: boolean;
}

function targetsOf(id: string, m: MarketData, here: Installed | null): Target[] {
  const mine = agentsHere(m, here);
  const claude = mine.filter((a) => a.id === "claude");
  const others = placeOf(id) ? mine.filter((a) => a.id !== "claude") : [];
  return [
    ...(claude.length ? [{ id: "claude" as const, agents: claude, has: hasSkill(id, "claude", here), blocked: false }] : []),
    ...(others.length ? [{ id: "shared" as const, agents: others, has: hasSkill(id, others[0].id, here), blocked: inTheWay(id, here).length > 0 }] : []),
  ];
}

const listed = (agents: MarketItem[]) => {
  const names = agents.map((a) => a.name);
  return names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ").replace(/, ([^,]*)$/, " and $1");
};

/** Which agents get the skill. The ones that share a folder go together, because that is how it works out. */
function Targets({ targets, off, onChange }: { targets: Target[]; off: string[]; onChange: (off: string[]) => void }) {
  return (
    <div role="group" aria-label="Agents" className="flex flex-col gap-1">
      {targets.map((t) => {
        const on = !!t.has || (!t.blocked && !off.includes(t.id));
        return (
          <button
            key={t.id}
            aria-pressed={on}
            disabled={!!t.has || t.blocked || targets.length === 1}
            title={t.agents.length > 1 ? `${t.agents.map((a) => a.name).join(", ")}. They share one folder.` : undefined}
            onClick={() => onChange(on ? [...off, t.id] : off.filter((o) => o !== t.id))}
            className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors", on ? "bg-base-3 text-fg" : "text-muted hover:bg-base-3 hover:text-fg")}
          >
            <span className={cn("flex shrink-0 -space-x-1.5", !on && "opacity-50")}>
              {t.agents.slice(0, 5).map((a) => (
                <Mark key={a.id} item={a} className="h-6 w-6 rounded-md" />
              ))}
            </span>
            <span className="min-w-0 flex-1 truncate">{listed(t.agents)}</span>
            {t.has && <span className="text-xs text-subtle">Installed</span>}
            {on && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}

/** One agent or skill: what it is, what adding it runs, and the terminal it runs in. */
function Details({
  item,
  market: m,
  here,
  agent,
  check,
  changeStack,
  onOpen,
  onClose,
}: {
  item: Item;
  market: MarketData;
  here: Installed | null;
  /** The agent whose skills are being looked at, or "". */
  agent: string;
  check: () => Promise<Installed | null>;
  changeStack: (id: string, on: boolean) => Promise<void>;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const terminal = `market-${item.id}`;
  const status = useTerminal(terminal);
  const [job, setJob] = useState<{ add: boolean; to: Target["id"][] }>({ add: true, to: [] });
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [copied, setCopied] = useState(false);
  const [off, setOff] = useState<string[]>(agent && placeOf(item.id) ? [agent === "claude" ? "shared" : "claude"] : []);
  useDialogFocus(box, true);

  const desktop = isDesktop();
  const skill = isSkill(item.id);
  const inStack = m.stack.includes(item.id);
  const targets = skill ? targetsOf(item.id, m, here) : [];
  const blocked = targets.some((t) => t.blocked) ? inTheWay(item.id, here) : [];
  const has = targets.filter((t) => t.has);
  const missing = targets.filter((t) => !t.has);
  const chosen = missing.filter((t) => !t.blocked && !off.includes(t.id));
  const there = skill ? (has.length > 0 && !missing.length ? true : isInstalled(item.id, here) === null ? null : false) : isInstalled(item.id, here);
  const command = skill ? addSkillCommand(item.id, chosen.flatMap((t) => t.agents.map((a) => a.id)), windows) : installCommand(item.id, windows);
  const running = status === "running" || status === "starting";
  const used = running || status === "exited";
  const needsAgent = desktop && skill && here !== null && !targets.length;
  const needsNode = !!command && /\b(npm|npx)\b/.test(command);

  const close = useCallback(() => {
    if (terminals.status(terminal).status === "exited") void terminals.dispose(terminal);
    onClose();
  }, [terminal, onClose]);

  useEffect(() => {
    box.current?.focus();
    function onKey(e: KeyboardEvent) {
      // Escape belongs to the program while someone types in the terminal.
      if (e.key === "Escape" && !(e.target as HTMLElement).closest?.(".xterm")) close();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  useEffect(() => {
    if (!used || !screen.current) return;
    terminals.attach(terminal, screen.current);
    return () => terminals.detach(terminal);
  }, [used, terminal]);

  // Look at the computer when the command is done, and believe that and not the command.
  useEffect(() => {
    if (status !== "exited") return;
    let current = true;
    setChecked(false);
    void check().finally(() => current && setChecked(true));
    return () => {
      current = false;
    };
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(add: boolean, to: Target[], text: string | null) {
    if (!text) return;
    setJob({ add, to: to.map((t) => t.id) });
    setChecked(false);
    // `exit` closes the shell when the command is done, which is how FundaOS knows.
    await terminals.start(terminal, { command: `${text}; exit` });
  }

  async function act(work: () => Promise<unknown>) {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e as Error);
    }
  }

  const add = () =>
    act(async () => {
      if (!inStack) await changeStack(item.id, true);
      if (desktop && there !== true) await run(true, chosen, command);
    });
  const remove = () =>
    act(async () => {
      if (inStack) await changeStack(item.id, false);
      const from = has.length ? has : targets.filter((t) => t.has === null);
      const text = skill ? removeSkillCommand(item.id, { claude: from.some((t) => t.id === "claude"), shared: from.some((t) => t.id === "shared") }, windows) : null;
      if (desktop && text) await run(false, from, text);
      else close();
    });

  const done = status === "exited" && checked;
  // What was asked for, as it is on the computer now. Null when that can't be told.
  const results = skill ? targets.filter((t) => job.to.includes(t.id)).map((t) => t.has) : [there];
  const worked = results.includes(!job.add) ? false : results.includes(null) ? null : true;
  const removable = skill && desktop && (has.length > 0 || targets.some((t) => t.has === null));

  return (
    <>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="fixed inset-0 z-40 bg-black/45" onClick={close} />
      <motion.div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={nameOf(item)}
        tabIndex={-1}
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        className="fixed left-1/2 top-[10vh] z-50 flex max-h-[80vh] w-[600px] max-w-[92vw] -translate-x-1/2 flex-col gap-5 overflow-y-auto rounded-2xl bg-base-2 p-6 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] outline-none"
      >
        <div className="flex items-center gap-4">
          <Mark item={item} className="h-12 w-12 rounded-xl" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-medium text-fg">{nameOf(item)}</h2>
            <p className="truncate text-sm text-subtle">
              {madeBy(item)}
              {skill && !placeOf(item.id) && " · Claude Code only"}
              {there ? " · Installed" : inStack ? " · In your stack" : ""}
            </p>
          </div>
          <button onClick={close} aria-label="Close" className="self-start rounded-lg p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="selectable text-sm leading-relaxed text-muted">
          <p>{item.about}</p>
          {item.can && <p className="mt-2 text-fg">It can {item.can}, not only read.</p>}
        </div>

        {skill && placeOf(item.id) && targets.length > 0 && <Targets targets={targets} off={off} onChange={setOff} />}
        {blocked.length > 0 && <p className="text-sm text-muted">You have another skill called {blocked.join(", ")}. Adding this would replace it, so remove that one first.</p>}

        {there ? (
          <p className="text-sm text-muted">{skill ? "Start a new session to use it." : "Start it from any Terminal card on Home."}</p>
        ) : (
          command && (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-subtle">
                {desktop ? "Runs this on your computer" : "Run this in a terminal"}
                {!desktop && (
                  <button
                    onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true))}
                    className="hit flex items-center gap-1 rounded text-muted hover:text-fg"
                  >
                    <Copy className="h-3 w-3" /> {copied ? "Copied" : "Copy"}
                  </button>
                )}
              </div>
              <code className="selectable block max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-base px-3 py-2.5 font-mono text-xs leading-relaxed text-fg">{command}</code>
              <p className="mt-2 text-xs leading-relaxed text-subtle">
                {skill ? "It can run commands and connect to its maker's service. Only add makers you trust." : "Runs with your access to this computer."}
                {needsNode && " Needs Node.js."}
              </p>
            </div>
          )
        )}

        {used && <div ref={screen} className="h-52 shrink-0 overflow-hidden rounded-lg bg-base p-2" onMouseDown={() => terminals.focus(terminal)} />}
        <div role="status" className={cn("text-sm", done && worked === false ? "text-bad" : "text-muted")}>
          {running && (job.add ? "Installing. The terminal may ask you something." : "Removing.")}
          {status === "exited" && !checked && "Checking."}
          {done && (worked === null ? "Couldn't tell if that worked. See the terminal." : job.add ? (worked ? "Installed." : "It didn't install. The terminal says why.") : worked ? "Removed." : "It's still installed. The terminal says why.")}
        </div>
        <ErrorNote error={error ?? (status === "error" ? terminals.status(terminal).error : null)} />

        <div className="flex items-center gap-2">
          {needsAgent ? (
            <Button variant="primary" onClick={() => onOpen("claude")}>
              Get Claude Code first
            </Button>
          ) : (
            there !== true &&
            (!inStack || desktop) && (
              <Button variant="primary" onClick={() => void add()} loading={running && job.add} disabled={running || (desktop && !command)}>
                {inStack || has.length ? "Install" : "Add and install"}
              </Button>
            )
          )}
          {(inStack || removable) && (
            <Button onClick={() => void remove()} disabled={running}>
              {removable ? "Remove" : "Take off the stack"}
            </Button>
          )}
          <Button variant="ghost" onClick={() => void openExternal(item.url)} className="ml-auto">
            Learn more <ExternalLink className="h-3.5 w-3.5" />
          </Button>
        </div>
      </motion.div>
    </>
  );
}
