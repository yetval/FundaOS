import { ArrowLeft, FolderOpen, Play, RotateCcw, Square, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { useAsync } from "../../lib/useAsync";
import { Button, fieldClass } from "../../components/ui";
import { cn } from "../../lib/utils";
import { AGENTS, installed } from "../agents";
import { isDesktop } from "../catalog";
import * as terminals from "../terminals";
import { allow, mayRun, plainly } from "../trust";
import type { PanelProps } from "./types";
import { exact } from "../../lib/fields";

/** `ended`: the agent is gone and only its shell is left, when whoever shows this knows. */
export function TerminalPanel({ panel, setConfig, ended = false }: PanelProps & { ended?: boolean }) {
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

  return (
    <div
      className="relative flex h-full flex-col"
      onBlur={(e) => {
        const typed = host.current?.querySelector("textarea");
        if (typed && !e.currentTarget.contains(e.relatedTarget)) typed.tabIndex = 0;
      }}
    >
      <div ref={bar} className="flex items-center gap-2 px-6 pb-1.5 text-xs text-subtle">
        <span className={cn("h-1.5 w-1.5 rounded-full", running && !ended ? "bg-good" : "bg-base-3")} />
        <span className="flex-1 truncate">
          {running ? (ended ? "Shell" : (label ?? (cfg.command || "Shell"))) : status === "exited" ? "Stopped" : "Not running"}
          {cfg.cwd ? ` · ${cfg.cwd}` : ""}
        </span>
        {inside && <span className="shrink-0">⇧Esc to leave</span>}
        {leaving ? (
          <>
            <span>Stop it and go back?</span>
            <button type="button" autoFocus onClick={back} className="rounded bg-base-3 px-1.5 py-0.5 text-fg hover:bg-base-4">
              Stop
            </button>
            <button type="button" onClick={() => setLeaving(false)} className="rounded px-1.5 py-0.5 hover:bg-base-3 hover:text-fg">
              Keep it running
            </button>
          </>
        ) : (
          !showLauncher && (
            <button
              type="button"
              onClick={() => (running ? setLeaving(true) : back())}
              title="Back"
              className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-base-3 hover:text-fg"
            >
              <ArrowLeft className="h-3 w-3" /> Commands
            </button>
          )
        )}
        {status === "running" && !leaving && (
          <button type="button" onClick={() => void terminals.stop(panel.id)} title="Stop" aria-label="Stop" className="press-icon -my-1 flex h-7 w-7 items-center justify-center rounded-lg transition-[color,background-color,scale] hover:bg-base-3 hover:text-fg">
            <Square className="h-3 w-3" />
          </button>
        )}
        {status === "exited" && (
          <button
            onClick={again}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-base-3 hover:text-fg"
          >
            <RotateCcw className="h-3 w-3" /> Restart
          </button>
        )}
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden px-4 pb-3">
        {/* Tab belongs to the program in here. Shift and Escape is the way out, and Tab then goes past it. */}
        <div
          ref={host}
          role="group"
          aria-label="Terminal. Press Shift and Escape to leave it."
          className="h-full w-full overflow-hidden rounded-xl bg-base p-3"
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
