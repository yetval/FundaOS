import { WandSparkles } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type EmailSummary } from "../../lib/api";
import { useApp } from "../../lib/app";
import { isDesktop } from "../../workspace/catalog";
import { fixCommand, rememberFix, repoPath, withFixTerminal } from "../../workspace/fix";
import { saver } from "../../workspace/saver";
import { cn } from "../../lib/utils";
import { Button, ErrorNote } from "../ui";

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
      repoPath.set(cwd);
      await rememberFix(email.id, cwd);
      const { workspace } = await saver.saveNow(withFixTerminal(me, prompt, cwd, email.subject));
      setMe({ ...me, workspace });
      navigate("/");
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  function click() {
    if (desktop && !folder.trim()) setAsking(true);
    else void run(folder.trim());
  }

  return (
    <div className="relative">
      <Button
        variant={quiet ? "ghost" : "secondary"}
        onClick={click}
        loading={busy}
        title={desktop ? "Opens Claude Code in your repo with this bug as context" : "Copies a Claude Code command for this bug. In the desktop app it opens by itself"}
      >
        <WandSparkles aria-hidden className={cn("h-4 w-4", !quiet && "text-accent")} strokeWidth={1.75} /> {copied ? "Command copied" : "Fix with AI"}
      </Button>
      {asking && (
        <form
          onKeyDown={(e) => e.key === "Escape" && setAsking(false)}
          className="appear absolute right-0 top-full z-10 mt-2 w-80 rounded-lg bg-base-2 p-3 shadow-lg ring-1 ring-[rgb(var(--border))]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!folder.trim()) return;
            setAsking(false);
            void run(folder.trim());
          }}
        >
          <label className="block text-xs text-muted" htmlFor="repo-folder">
            Your repo folder on this computer
          </label>
          <input
            id="repo-folder"
            autoFocus
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="~/code/app"
            className="mt-1.5 w-full rounded-lg bg-base px-3 py-2 font-mono text-sm text-fg outline-none ring-1 ring-[rgb(var(--border))] focus:ring-[rgb(var(--ring))]"
          />
          <div className="mt-2.5 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!folder.trim()}>
              Open terminal
            </Button>
          </div>
        </form>
      )}
      {error && <ErrorNote error={error} className="absolute right-0 top-full mt-2 w-72" />}
    </div>
  );
}
