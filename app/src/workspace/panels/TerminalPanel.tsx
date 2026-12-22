import { FolderOpen, Play, RotateCcw, Square, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "../../lib/utils";
import { isDesktop } from "../catalog";
import * as terminals from "../terminals";
import type { PanelProps } from "./types";

export function TerminalPanel({ panel, setConfig }: PanelProps) {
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
  const desktop = isDesktop();
  const preset = terminals.PRESETS.find((p) => p.id === cfg.preset);

  useEffect(() => {
    if (!host.current) return;
    terminals.attach(panel.id, host.current);
    if (cfg.autostart && terminals.status(panel.id).status === "idle" && desktop) {
      void terminals.start(panel.id, { command: cfg.command, cwd: cfg.cwd });
      // A fix runs when it is asked for, not again every time the app opens.
      if (cfg.once) setConfig({ autostart: false });
    }
    return () => terminals.detach(panel.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel.id]);

  function launch(presetId: string, command: string) {
    setConfig({ preset: presetId, command, cwd: cwd.trim(), autostart: true });
    void terminals.start(panel.id, { command, cwd });
  }

  const showLauncher = status === "idle" || status === "error";
  const running = status === "running" || status === "starting";

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex items-center gap-2 px-3 pb-1.5 text-xs text-subtle">
        <span className={cn("h-1.5 w-1.5 rounded-full", running ? "bg-good" : "bg-base-3")} />
        <span className="flex-1 truncate">
          {running ? (preset && preset.id !== "custom" ? preset.label : cfg.command || "Shell") : status === "exited" ? "Stopped" : "Not running"}
          {cfg.cwd ? ` · ${cfg.cwd}` : ""}
        </span>
        {running && (
          <button onClick={() => void terminals.stop(panel.id)} title="Stop" className="rounded p-1 hover:bg-base-3 hover:text-fg">
            <Square className="h-3 w-3" />
          </button>
        )}
        {status === "exited" && (
          <>
            <button
              onClick={() => void terminals.start(panel.id, { command: cfg.command, cwd: cfg.cwd })}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-base-3 hover:text-fg"
            >
              <RotateCcw className="h-3 w-3" /> Restart
            </button>
            <button
              onClick={() => {
                setConfig({ autostart: false });
                void terminals.dispose(panel.id).then(() => {
                  if (host.current) terminals.attach(panel.id, host.current);
                });
              }}
              className="rounded px-1.5 py-0.5 hover:bg-base-3 hover:text-fg"
            >
              Change
            </button>
          </>
        )}
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-b-2xl px-2 pb-2">
        <div ref={host} className="h-full w-full" onMouseDown={() => terminals.focus(panel.id)} />
        {showLauncher && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 overflow-y-auto bg-base-2 px-6 py-4">
            <SquareTerminal className="h-5 w-5 text-subtle" />
            {!desktop ? (
              <p className="max-w-xs text-center text-sm text-muted">The terminal runs in the FundaOS desktop app, where it can use the tools on your computer.</p>
            ) : (
              <>
                <div className="flex flex-wrap justify-center gap-2">
                  {terminals.PRESETS.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => launch(p.id, p.command)}
                      className={cn(
                        "flex items-center gap-1.5 rounded-lg border border-base px-3 py-1.5 text-sm text-fg hover:border-accent/60",
                        p.id === "claude" && "bg-base-3",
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
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                    placeholder="Or run a command, e.g. npm run dev"
                    className="min-w-0 flex-1 rounded-lg border border-base bg-base px-3 py-1.5 font-mono text-xs text-fg outline-none focus:border-accent"
                  />
                  <button type="submit" disabled={!custom.trim()} className="rounded-lg bg-fg px-3 text-xs font-medium text-bg disabled:opacity-40">
                    Run
                  </button>
                </form>
                <label className="flex w-full max-w-sm items-center gap-2 rounded-lg border border-base bg-base px-3 py-1.5 focus-within:border-accent">
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-subtle" />
                  <input
                    value={cwd}
                    onChange={(e) => setCwd(e.target.value)}
                    placeholder="Folder (defaults to your home folder)"
                    className="min-w-0 flex-1 bg-transparent font-mono text-xs text-fg outline-none placeholder:text-subtle"
                  />
                </label>
                <p className="max-w-sm text-center text-[11px] text-subtle">
                  Runs on this computer with your own sign-ins. If a tool isn't found, install it first, for example{" "}
                  <code className="selectable font-mono">{terminals.PRESETS[0].hint}</code>
                </p>
              </>
            )}
            {error && desktop && <p className="text-center text-xs text-bad">{error}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
