import { ArrowLeft, FolderOpen, Play, RotateCcw, Square, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { useAsync } from "../../lib/useAsync";
import { Button, endClass, fieldClass, IconButton } from "../../components/ui";
import { cn } from "../../lib/utils";
import { AGENTS, installed } from "../agents";
import { isDesktop } from "../catalog";
import * as terminals from "../terminals";
import { allow, mayRun, plainly } from "../trust";
import type { PanelProps } from "./types";
import { exact } from "../../lib/fields";

/** What a fix beside its email adds. Its terminal is a pane of its own, so this line is also the title of that pane. */
interface FixParts {
  /** The question that takes the place of the buttons, once it is asked. */
  asks: ReactNode;
  close: ReactNode;
  /** Said under the title. */
  news: ReactNode;
}

/** `ended`: the agent is gone and only its shell is left, when whoever shows this knows. */
export function TerminalPanel({ panel, setConfig, ended = false, fix }: PanelProps & { ended?: boolean; fix?: FixParts }) {
  const navigate = useNavigate();
  const host = useRef<HTMLDivElement>(null);
  const cfg = panel.config as { preset?: string; command?: string; cwd?: string; autostart?: boolean; once?: boolean };
  const state = useSyncExternalStore(
    (fn) => terminals.subscribe(panel.id, fn),
    () => {
      const s = terminals.status(panel.id);
      return `${s.status}|${s.error ?? ""}`;
    },
  );
  const [status, error] = state.split("|") as [terminals.TerminalStatus, string];
  const [custom, setCustom] = useState(cfg.preset === "custom" ? cfg.command ?? "" : "");
  const [cwd, setCwd] = useState(cfg.cwd ?? "");
  const [leaving, setLeaving] = useState(false);
  const [inside, setInside] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const desktop = isDesktop();
  // Until the stack is known, or when the server is away, the usual ones are enough.
  const market = useAsync("market", () => api.market());
  const here = useAsync("installed", installed);
  const presets = terminals.presets(market.data?.stack ?? [], here.data?.programs);
  const label = cfg.preset && cfg.preset !== "custom" ? AGENTS.find((a) => a.id === cfg.preset)?.name ?? "Shell" : null;

  useEffect(() => {
    if (!host.current) return;
    terminals.attach(panel.id, host.current);
    if (terminals.startsAgain(cfg) && terminals.status(panel.id).status === "idle" && desktop && mayRun(panel.id, cfg.command, cfg.cwd)) {
      void terminals.start(panel.id, { command: cfg.command, cwd: cfg.cwd });
      // A fix runs when it is asked for, not again every time the app opens.
      if (cfg.once) setConfig({ autostart: false });
    }
    return () => terminals.detach(panel.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel.id]);

  function launch(presetId: string, command: string) {
    allow(panel.id, command, cwd);
    setConfig({ preset: presetId, command, cwd: cwd.trim(), autostart: true });
    void terminals.start(panel.id, { command, cwd });
  }

  /** The command saved with the card. When a server somewhere else saved it, the founder sees it first. */
  function again() {
    setConfig({ autostart: true });
    if (mayRun(panel.id, cfg.command, cfg.cwd)) return void terminals.start(panel.id, { command: cfg.command, cwd: cfg.cwd });
    void terminals.reset(panel.id);
  }

  const showLauncher = status === "idle" || status === "error";
  const asks = desktop && status === "idle" && cfg.autostart && !mayRun(panel.id, cfg.command, cfg.cwd);
  const running = status === "running" || status === "starting";
  useEffect(() => {
    if (!running) setLeaving(false);
  }, [running]);
  // Ended or stopped is how it stays, also after the app was closed.
  const over = status === "exited" && cfg.autostart;
  useEffect(() => {
    if (over) setConfig({ autostart: false });
  }, [over]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Back to the list of what can be started here. Whatever runs is stopped first. */
  function back() {
    setLeaving(false);
    setConfig({ autostart: false });
    void terminals.reset(panel.id);
  }

  const what = running ? (ended ? "Shell" : (label ?? (cfg.command || "Shell"))) : status === "exited" ? "Stopped" : "Not running";
  const Name = fix ? "h2" : "span";

  return (
    <div
      className="relative flex h-full flex-col"
      onBlur={(e) => {
        const typed = host.current?.querySelector("textarea");
        if (typed && !e.currentTarget.contains(e.relatedTarget)) typed.tabIndex = 0;
      }}
    >
      <div ref={bar} className={cn("flex shrink-0 items-center gap-1 px-6 text-xs text-subtle", fix ? "h-11 pt-1" : "h-7", endClass)}>
        <span className={cn("mr-1 h-1.5 w-1.5 shrink-0 rounded-full", running && !ended ? "bg-good" : "bg-base-3")} />
        <Name
          id={fix && `panel-${panel.id}`}
          tabIndex={fix && -1}
          data-card-title={fix && ""}
          title={cfg.cwd ? `${what} · ${cfg.cwd}` : what}
          className={cn("mr-1 min-w-0 flex-1 truncate", fix && "text-sm font-medium text-muted outline-none")}
        >
          {what}
          {cfg.cwd && <span className={cn(fix && "font-normal text-subtle")}> · {cfg.cwd}</span>}
        </Name>
        {fix?.asks ? (
          fix.asks
        ) : (
          <>
            {inside && !leaving && <span className="mr-1.5 shrink-0">⇧Esc to leave</span>}
            {leaving ? (
              <>
                <span className="mr-1 whitespace-nowrap">Stop it and go back?</span>
                <Button size="sm" autoFocus onClick={back}>
                  Stop
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setLeaving(false)}>
                  Keep it running
                </Button>
              </>
            ) : (
              !showLauncher && (
                <Button size="sm" variant="ghost" onClick={() => (running ? setLeaving(true) : back())} title="Back">
                  <ArrowLeft className="h-3.5 w-3.5" /> Commands
                </Button>
              )
            )}
            {status === "running" && !leaving && (
              <IconButton label="Stop" onClick={() => void terminals.stop(panel.id)}>
                <Square className="h-3 w-3" />
              </IconButton>
            )}
            {status === "exited" && (
              <Button size="sm" variant="ghost" onClick={again}>
                <RotateCcw className="h-3.5 w-3.5" /> Restart
              </Button>
            )}
            {!leaving && fix?.close}
          </>
        )}
      </div>
      {fix?.news}
      <div className={cn("relative min-h-0 flex-1 overflow-hidden pb-3 pl-3 pr-2", !fix && "pt-1")}>
        {/* Tab belongs to the program in here. Shift and Escape is the way out, and Tab then goes past it. */}
        <div
          ref={host}
          role="group"
          aria-label="Terminal. Press Shift and Escape to leave it."
          className="h-full w-full overflow-hidden rounded-xl bg-base py-3 pl-3 pr-1"
          onMouseDown={() => terminals.focus(panel.id)}
          onFocus={() => setInside(true)}
          onBlur={() => setInside(false)}
          onKeyDownCapture={(e) => {
            if (e.key !== "Escape" || !e.shiftKey) return;
            e.preventDefault();
            e.stopPropagation();
            (e.target as HTMLElement).tabIndex = -1;
            bar.current?.querySelector("button")?.focus();
          }}
        />
        {showLauncher && (
          <div className="absolute inset-0 flex overflow-y-auto bg-base-2 px-4 py-4">
            <div className="m-auto flex w-full min-w-0 flex-col items-center gap-4">
              <SquareTerminal className="h-5 w-5 shrink-0 text-subtle" />
              {!desktop ? (
                <p className="max-w-xs text-center text-sm text-muted">Only in the desktop app.</p>
              ) : asks ? (
                <div role="group" aria-label="Run this?" className="flex w-full max-w-md flex-col items-center gap-3">
                  <p className="text-center text-sm text-muted">Run this on your computer{cfg.cwd ? ` in ${plainly(cfg.cwd)}` : ""}?</p>
                  <pre dir="ltr" className="selectable max-h-40 w-full overflow-auto whitespace-pre-wrap rounded-lg bg-base px-3 py-2.5 font-mono text-xs text-fg [overflow-wrap:anywhere]">{plainly(cfg.command ?? "")}</pre>
                  <div className="flex gap-2">
                    <Button variant="ghost" onClick={back}>
                      Don't run
                    </Button>
                    <Button
                      onClick={() => {
                        allow(panel.id, cfg.command, cfg.cwd);
                        again();
                      }}
                    >
                      Run
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap justify-center gap-2">
                    {presets.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => launch(p.id, p.command)}
                        className={cn(
                          "press flex h-8 items-center gap-1.5 rounded-lg bg-base-3 px-3 text-sm text-fg transition-[background-color,opacity,scale] hover:bg-base-4",
                          p.id === "claude" && "bg-fg text-bg hover:bg-fg hover:opacity-90",
                        )}
                      >
                        <Play className="h-3 w-3" /> {p.label}
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (custom.trim()) launch("custom", custom.trim());
                    }}
                    className="flex w-full max-w-sm gap-2"
                  >
                    <input
                      {...exact}
                      value={custom}
                      onChange={(e) => setCustom(e.target.value)}
                      placeholder="Or a command, like npm run dev"
                      aria-label="Command"
                      className={cn(fieldClass, "min-w-0 flex-1 font-mono text-xs")}
                    />
                    <button type="submit" disabled={!custom.trim()} className="press h-8 rounded-lg bg-base-3 px-3 text-xs font-medium text-fg transition-[background-color,opacity,scale] hover:bg-base-4 disabled:opacity-40">
                      Run
                    </button>
                  </form>
                  <label className="flex w-full h-8 max-w-sm items-center gap-2 rounded-lg border border-edge bg-transparent px-3 ring-[rgb(var(--ring))] focus-within:ring-1">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-subtle" />
                    <input
                      {...exact}
                      value={cwd}
                      onChange={(e) => setCwd(e.target.value)}
                      placeholder="Folder (home by default)"
                      aria-label="Folder"
                      className="min-w-0 flex-1 bg-transparent font-mono text-xs text-fg outline-none placeholder:text-subtle"
                    />
                  </label>
                  <p className="max-w-sm text-center text-2xs text-subtle">
                    Tool not found? Install it from the{" "}
                    <button type="button" onClick={() => navigate("/market?show=agents")} className="hit text-muted underline underline-offset-2 hover:text-fg">
                      Marketplace
                    </button>
                    .
                  </p>
                </>
              )}
              {error && desktop && <p className="text-center text-xs text-bad">{error}</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
