import { WandSparkles } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { api, type EmailSummary } from "../../lib/api";
import { useApp } from "../../lib/app";
import { isDesktop } from "../../workspace/catalog";
import { fixCommand, rememberFix, repoPath, withFixTerminal } from "../../workspace/fix";
import { saver } from "../../workspace/saver";
import { cn } from "../../lib/utils";
import { Button, ErrorNote, fieldClass } from "../ui";

/** Opens a coding agent in the founder's repo with the bug report, the customer and related PRs as context. */
export default function FixButton({ email, quiet = false }: { email: Pick<EmailSummary, "id" | "subject">; /** The email doesn't read like a bug report. */ quiet?: boolean }) {
  const { me, setMe } = useApp();
  const navigate = useNavigate();
  const desktop = isDesktop();
  const [asking, setAsking] = useState(false);
  const [folder, setFolder] = useState(repoPath.get());
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function run(cwd: string) {
    if (!me) return;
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
      const { workspace } = await saver.saveNow(withFixTerminal(me, prompt, cwd, email.subject));
      setMe((now) => now && { ...now, workspace });
      navigate("/");
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  /** Shift asks for the folder again, for a bug in another repo. */
  function click(e: React.MouseEvent) {
    setError(null);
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

  return (
    <span ref={button} className="inline-flex">
      <Button
        variant={quiet ? "ghost" : "secondary"}
        onClick={click}
        loading={busy}
        title={desktop ? `Opens Claude Code in ${folder.trim() || "your repo"} with this bug as context. Hold Shift to pick another folder` : "Copies a Claude Code command for this bug. In the desktop app it opens by itself"}
      >
        <WandSparkles aria-hidden className={cn("h-4 w-4", !quiet && "text-accent")} strokeWidth={1.75} /> {copied ? "Command copied" : "Fix with AI"}
      </Button>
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
                  Your repo folder on this computer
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
