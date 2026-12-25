import { Copy, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useDialogFocus } from "../lib/dialog";
import { isDesktop } from "../workspace/catalog";
import * as terminals from "../workspace/terminals";
import { AppMark } from "./AppPicker";
import { Button, ErrorNote } from "./ui";

const TERMINAL = "claude-signin";

/** Signs in with Anthropic's own command line tool, in a terminal the founder can see. `check` asks the server whether it worked. */
export default function ClaudeSignIn({ logo, command, check, onClose }: { logo: string; command: string; check: () => Promise<unknown>; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const desktop = isDesktop();
  const status = useSyncExternalStore(
    useCallback((fn) => terminals.subscribe(TERMINAL, fn), []),
    () => terminals.status(TERMINAL).status,
  );
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [copied, setCopied] = useState(false);
  const running = status === "running" || status === "starting";
  const used = running || status === "exited";
  useDialogFocus(box, true);
  const [inside, setInside] = useState(false);

  const close = useCallback(() => {
    void terminals.dispose(TERMINAL);
    onClose();
  }, [onClose]);

  const look = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      await check();
      close();
    } catch (e) {
      setError(e as Error);
    } finally {
      setChecking(false);
    }
  }, [check, close]);

  useEffect(() => {
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // Escape belongs to the program while someone types in the terminal.
      if (e.key === "Escape" && !(e.target as HTMLElement).closest?.(".xterm")) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  useEffect(() => {
    if (!used || !screen.current) return;
    terminals.attach(TERMINAL, screen.current);
    return () => terminals.detach(TERMINAL);
  }, [used]);

  // The server tries the sign-in for real, so what the command says doesn't have to be believed.
  const was = useRef(status);
  useEffect(() => {
    if (status === "exited" && was.current !== "exited") void look();
    was.current = status;
  }, [status, look]);

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/45" onClick={close} />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label="Sign in with Claude"
        tabIndex={-1}
        className="fixed left-1/2 top-[10vh] z-50 flex max-h-[80vh] w-[600px] max-w-[92vw] -translate-x-1/2 flex-col gap-5 overflow-y-auto rounded-2xl bg-base-2 p-6 text-left shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] outline-none"
      >
        <div className="flex items-center gap-4">
          <AppMark app={{ name: "Claude", logo }} className="h-12 w-12 rounded-xl" />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-medium text-fg">Sign in with Claude</h2>
            <p className="text-sm text-subtle">With your Claude Console account</p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="self-start rounded-lg p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-sm leading-relaxed text-muted">
          Pick a workspace in your browser. Its Console organization is billed, not a claude.ai plan.
        </p>
        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs text-subtle">
            {desktop ? "Runs on your computer, and gets Anthropic's ant tool if it's missing" : "Run this in a terminal on this computer"}
            {inside && <span className="shrink-0">⇧Esc to leave</span>}
            {!desktop && (
              <button type="button" onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true))} className="hit flex items-center gap-1 text-muted hover:text-fg">
                <Copy className="h-3 w-3" /> {copied ? "Copied" : "Copy"}
              </button>
            )}
          </div>
          <code className="selectable block whitespace-pre-wrap break-words rounded-lg bg-base px-3 py-2.5 font-mono text-xs leading-relaxed text-fg">{command.split("; ").join("\n")}</code>
        </div>
        {used && (
          <div
            ref={screen}
            className="h-44 shrink-0 overflow-hidden rounded-lg bg-base p-2"
            onMouseDown={() => terminals.focus(TERMINAL)}
            onFocus={() => setInside(true)}
            onBlur={() => setInside(false)}
            onKeyDownCapture={(e) => {
              if (e.key !== "Escape" || !e.shiftKey) return;
              e.preventDefault();
              e.stopPropagation();
              box.current?.querySelector("button")?.focus();
            }}
          />
        )}
        <ErrorNote error={error ?? (status === "error" ? terminals.status(TERMINAL).error : null)} />
        <div className="flex items-center gap-3">
          {desktop ? (
            <Button variant="primary" loading={running || checking} onClick={() => void terminals.start(TERMINAL, { command: `${command}; exit` })}>
              {status === "exited" ? "Try again" : "Sign in"}
            </Button>
          ) : (
            <Button variant="primary" loading={checking} onClick={() => void look()}>
              I've signed in
            </Button>
          )}
          <span role="status" className="text-xs text-subtle">
            {running ? "Finish in your browser." : checking ? "Checking." : ""}
          </span>
        </div>
      </div>
    </>
  );
}
