import { FolderOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { useDialogFocus } from "../../lib/dialog";
import { cn, openExternal } from "../../lib/utils";
import { installed, onWindows } from "../../workspace/agents";
import { chooseAgent, lastAgent, lookAt, pickFolder, repos, type FixPlan, type Place } from "../../workspace/fix";
import { Button, fieldClass, pickClass } from "../ui";
import { exact } from "../../lib/fields";

const NOT_TOLD: Partial<Record<Place["kind"], string>> = {
  folder: "Not a git repo, so your reply can't say what changed.",
  noCommits: "Git can't read any commits here, so your reply can't say what changed.",
};

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Which programs were there last time. Looking again takes a moment, so this is shown meanwhile. */
let programs: string[] | null = null;

/** What there is to know and choose before a coding agent starts: who is on it already, where, and which agent. */
export default function FixStart({
  emailId,
  desktop,
  onStart,
  onClose,
}: {
  emailId: string;
  desktop: boolean;
  onStart: (prompt: string, agent: string, cwd: string) => Promise<void>;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [recent] = useState(repos.recent);
  const [folder, setFolder] = useState(recent[0] ?? "");
  const [place, setPlace] = useState<(Place & { typed: string }) | null>(null);
  const [plan, setPlan] = useState<FixPlan | null>(null);
  const [here, setHere] = useState(programs);
  const [wanted, setWanted] = useState(lastAgent.get);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const typed = folder.trim();

  const [tries, setTries] = useState(0);
  useEffect(() => {
    let open = true;
    setError("");
    api.fixPrompt(emailId).then(
      (p) => open && setPlan(p),
      (e: Error) => open && setError(e.message),
    );
    return () => {
      open = false;
    };
  }, [emailId, tries]);

  useEffect(() => {
    let open = true;
    installed().then(
      (found) => {
        if (found) programs = found.programs;
        if (open) setHere(programs);
      },
      () => undefined,
    );
    return () => {
      open = false;
    };
  }, []);

  useEffect(() => {
    if (!desktop || !typed) return;
    let open = true;
    const t = window.setTimeout(() => void lookAt(typed).then((p) => open && setPlace({ ...p, typed }), () => undefined), 400);
    return () => {
      open = false;
      window.clearTimeout(t);
    };
  }, [desktop, typed]);

  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLFormElement>(null);
  useDialogFocus(box, true);
  async function browse() {
    setError("");
    try {
      const picked = await pickFolder(typed);
      if (picked) setFolder(picked);
      input.current?.focus();
    } catch (e) {
      setError(String(e));
    }
  }

  const { agent, choices, found } = chooseAgent(here, wanted, onWindows());

  async function start() {
    if (!plan) return void (error && setTries((n) => n + 1));
    if (busy || (desktop && !typed)) return;
    setBusy(true);
    setError("");
    try {
      let cwd = "";
      if (desktop) {
        const p = await lookAt(typed);
        setPlace({ ...p, typed });
        if (p.kind === "missing") return;
        cwd = p.path;
        repos.use(cwd);
      }
      await onStart(plan.prompt, agent.id, cwd);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const issues = plan?.issues ?? [];
  const owner = issues[0]?.assignee;
  const known = place?.typed === typed ? place : null;
  const problem = error || (known?.kind === "missing" ? "There is no folder here. Type the whole path." : "");

  return (
    <form
      ref={box}
      role="dialog"
      aria-label="Fix with AI"
      onKeyDown={(e) => {
        // Single keys and ⌘↵ must not act on the email behind it.
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
      className="rounded-xl bg-base-3 p-4 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.6)]"
    >
      {issues.length > 0 && (
        <div role="status" className="mb-4 rounded-lg bg-base-4 px-3 py-2.5 text-sm">
          <p className="font-medium text-fg">{owner ? `${owner} may already be on this` : "This may be a known issue. Nobody is on it"}</p>
          {issues.map((i) => (
            <button key={`${i.repo}#${i.number}`} type="button" onClick={() => void openExternal(i.url)} title={`${i.title}\nOpens in your browser`} className="mt-1 block w-full truncate rounded text-left text-xs text-muted hover:text-fg">
              #{i.number} {i.title}
            </button>
          ))}
        </div>
      )}
      {desktop && (
        <>
          <label htmlFor="fix-folder" className="block text-sm text-fg">
            Repo folder
          </label>
          <div className="mt-2 flex gap-2">
            <input
              ref={input}
              id="fix-folder"
              autoFocus
              value={folder}
              onChange={(e) => {
                setFolder(e.target.value);
                setError("");
              }}
              placeholder="~/code/app"
              {...exact}
              aria-describedby="fix-folder-note"
              className={cn(fieldClass, "min-w-0 flex-1 border-subtle bg-base-4 font-mono")}
            />
            <Button type="button" className="bg-base-4" onClick={() => void browse()}>
              <FolderOpen aria-hidden className="h-4 w-4 text-subtle" strokeWidth={1.75} /> Browse
            </Button>
          </div>
          {recent.length > 1 && (
            <div role="group" aria-label="Recent folders" className="mt-2 flex flex-wrap gap-1">
              {recent.map((path) => (
                <button key={path} type="button" title={path} aria-pressed={path === typed} onClick={() => setFolder(path)} className={cn("max-w-40 truncate rounded-md px-2 py-1 text-xs", pickClass(path === typed))}>
                  {nameOf(path)}
                </button>
              ))}
            </div>
          )}
          <p id="fix-folder-note" className="mt-2 text-xs text-subtle empty:hidden">
            {known ? NOT_TOLD[known.kind] : null}
          </p>
        </>
      )}
      {choices.length > 1 && (
        <div role="group" aria-label="Agent" className="mt-3 flex flex-wrap gap-1">
          {choices.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-pressed={a.id === agent.id}
              onClick={() => {
                lastAgent.set(a.id);
                setWanted(a.id);
              }}
              className={cn("rounded-md px-2.5 py-1 text-sm", pickClass(a.id === agent.id))}
            >
              {a.name}
            </button>
          ))}
        </div>
      )}
      <p className={cn("text-xs text-muted", desktop && "mt-3")}>
        {desktop ? `Runs ${agent.name} here.` : `Copies a command that runs ${agent.name}. Paste it in your repo.`} It asks before it changes anything.
        {desktop && !found && (
          <>
            {" "}
            {agent.name} wasn't found.{" "}
            <button type="button" onClick={() => navigate("/market?show=agents")} className="text-fg underline underline-offset-2">
              Install it
            </button>
          </>
        )}
      </p>
      {plan?.issues === null && <p className="mt-2 text-xs text-muted">Couldn't check GitHub for open issues.</p>}
      {problem && (
        <p role="alert" className="mt-2 text-xs text-bad">
          {problem}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy || (!plan && !error)} disabled={desktop && (!typed || known?.kind === "missing")}>
          {!plan && error ? "Try again" : !desktop ? "Copy command" : owner ? "Start anyway" : "Start"}
        </Button>
      </div>
    </form>
  );
}
