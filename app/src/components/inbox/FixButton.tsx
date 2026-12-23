import { SquareTerminal } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type EmailFull } from "../../lib/api";
import { useApp } from "../../lib/app";
import { isDesktop } from "../../workspace/catalog";
import { fixCommand, rememberFix, repoPath, withFixTerminal } from "../../workspace/fix";
import { saver } from "../../workspace/saver";
import { Button, ErrorNote } from "../ui";

/** Opens a coding agent in the founder's repo with the bug report, the customer and related PRs as context. */
export default function FixButton({ email }: { email: EmailFull }) {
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
        variant="secondary"
        onClick={click}
        loading={busy}
        title={desktop ? "Open Claude Code in your repo with this bug as context" : "Copy a Claude Code command for this bug"}
      >
        <SquareTerminal className="h-4 w-4" /> {desktop ? "Fix in terminal" : copied ? "Command copied" : "Copy fix command"}
      </Button>
      {asking && (
        <form
          onKeyDown={(e) => e.key === "Escape" && setAsking(false)}
          className="appear absolute right-0 top-full z-10 mt-2 w-80 rounded-xl bg-base-2 p-3 shadow-lg ring-1 ring-[rgb(var(--border))]"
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
            className="mt-1.5 w-full rounded-lg bg-base px-3 py-2 font-mono text-[13px] text-fg outline-none ring-1 ring-[rgb(var(--border))] focus:ring-[rgb(var(--ring))]"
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
