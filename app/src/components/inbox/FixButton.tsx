import { MoreHorizontal, SquareTerminal } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { api, type EmailSummary } from "../../lib/api";
import { isDesktop } from "../../workspace/catalog";
import { fixCommand, rememberFix, repoPath } from "../../workspace/fix";
import { fixTerminal, isRunning, openFix } from "../../workspace/fixes";
import * as terminals from "../../workspace/terminals";
import { cn } from "../../lib/utils";
import { Button, ErrorNote, fieldClass } from "../ui";

/** Opens a coding agent beside the email, in the founder's repo, with the bug report, the customer and related PRs as context. */
export default function FixButton({ email, menu = false }: { email: Pick<EmailSummary, "id" | "subject">; /** Out of the way, for an email that doesn't read like a bug report. */ menu?: boolean }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const desktop = isDesktop();
  const [asking, setAsking] = useState(false);
  const [folder, setFolder] = useState(repoPath.get());
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function run(cwd: string) {
    setBusy(true);
    setError(null);
    try {
      const { prompt } = await api.fixPrompt(email.id);
      if (!desktop) {
        await navigator.clipboard.writeText(fixCommand(prompt));
        setCopied(true);
        return;
      }
      if (await folderMissing(cwd)) {
        setFolder(cwd);
        setAsking(true);
        throw new Error(`There is no folder at ${cwd}. Check the path and try again.`);
      }
      repoPath.set(cwd);
      await rememberFix(email.id, cwd);
      await terminals.reset(fixTerminal(email.id)); // an earlier fix of this email that is done
      openFix(email.id, { subject: email.subject, config: { preset: "claude", command: fixCommand(prompt), cwd, autostart: true, once: true } });
      show();
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  /** The fix is beside its email, so from Home that is where it leads. */
  function show() {
    if (pathname !== "/inbox") navigate(`/inbox?id=${encodeURIComponent(email.id)}`);
  }

  /** Shift asks for the folder again, for a bug in another repo. */
  function click(e: React.MouseEvent) {
    setError(null);
    if (isRunning(email.id)) return show(); // one at a time for an email
    if (desktop && (!folder.trim() || e.shiftKey)) setAsking(true);
    else void run(folder.trim());
  }

  // Above the cards, so a narrow one doesn't cut the question off.
  const button = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState({ left: 0, top: 0 });
  const open = asking || error !== null;
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const b = button.current.getBoundingClientRect();
    setAt({ left: Math.max(16, Math.min(b.right - 320, window.innerWidth - 336)), top: Math.min(b.bottom + 8, window.innerHeight - 220) });
  }, [open]);

  const [more, setMore] = useState(false);
  const item = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!more) return;
    item.current?.focus();
    const away = (e: PointerEvent) => !button.current?.contains(e.target as Node) && setMore(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [more]);
  const closeMore = () => {
    setMore(false);
    button.current?.querySelector("button")?.focus();
  };

  const title = desktop ? `Opens Claude Code in ${folder.trim() || "your repo"}. Shift to change folder` : "Copies a Claude Code command";
  const icon = <SquareTerminal aria-hidden className="h-4 w-4 text-subtle" strokeWidth={1.75} />;

  return (
    <span ref={button} className="relative inline-flex">
      {menu ? (
        <Button variant="ghost" className={copied ? undefined : "px-2"} onClick={() => setMore(!more)} loading={busy} aria-haspopup="menu" aria-expanded={more} aria-label={copied ? undefined : "More"} title="More">
          {copied ? "Command copied" : !busy && <MoreHorizontal aria-hidden className="h-4 w-4" />}
        </Button>
      ) : (
        <Button variant="secondary" onClick={click} loading={busy} title={title}>
          {icon} {copied ? "Command copied" : "Fix with AI"}
        </Button>
      )}
      {more && (
        <div
          role="menu"
          aria-label="More"
          onKeyDown={(e) => {
            // While this is open, single keys must not act on the email behind it.
            if (!(e.metaKey || e.ctrlKey)) e.stopPropagation();
            if (e.key !== "Escape") return;
            e.preventDefault();
            closeMore();
          }}
          onBlur={(e) => e.relatedTarget && !button.current?.contains(e.relatedTarget) && setMore(false)}
          className="appear absolute right-0 top-full z-20 mt-2 rounded-lg bg-base-2 p-1.5 shadow-lg ring-1 ring-[rgb(var(--border))]"
        >
          <button
            ref={item}
            role="menuitem"
            title={title}
            onClick={(e) => {
              closeMore();
              click(e);
            }}
            className="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-sm text-fg hover:bg-base-3 focus:bg-base-3 focus:outline-none"
          >
            {icon} Fix with AI
          </button>
        </div>
      )}
      {open &&
        createPortal(
          <div style={at} className="appear fixed z-40 w-80">
            {asking && (
              <form
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key !== "Escape") return;
                  setAsking(false);
                  setError(null);
                  button.current?.querySelector("button")?.focus();
                }}
                className="rounded-xl bg-base-3 p-4 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.6)]"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!folder.trim()) return;
                  setAsking(false);
                  void run(folder.trim());
                }}
              >
                <label className="block text-sm text-fg">
                  Repo folder
                  <input autoFocus value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="~/code/app" className={cn(fieldClass, "mt-2 bg-base-4 font-mono")} />
                </label>
                {error && (
                  <p role="alert" className="mt-2 text-xs text-bad">
                    {error.message}
                  </p>
                )}
                <div className="mt-3 flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setAsking(false);
                      setError(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" disabled={!folder.trim()}>
                    Open terminal
                  </Button>
                </div>
              </form>
            )}
            {error && !asking && <ErrorNote error={error} />}
          </div>,
          document.body,
        )}
    </span>
  );
}

/** Only when git says so. Any other answer, such as a folder without git, still gets its terminal. */
async function folderMissing(cwd: string): Promise<boolean> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("repo_head", { cwd });
    return false;
  } catch (e) {
    return /cannot change to|no such file|not a directory/i.test(String(e));
  }
}
