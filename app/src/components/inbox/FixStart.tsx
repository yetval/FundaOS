import { FolderOpen } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, type FixClaim, type FixPlan, type GithubIssue, type IssueNow } from "../../lib/api";
import { asksName, Held, holder, setName, type Asked } from "../../lib/claims";
import { useDialogFocus } from "../../lib/dialog";
import { issueSays } from "../../lib/promises";
import { cn, timeAgo } from "../../lib/utils";
import { installed, onWindows } from "../../workspace/agents";
import { chooseAgent, lastAgent, lookAt, pickFolder, repos, type Place } from "../../workspace/fix";
import { isRunning, openIn } from "../../workspace/fixes";
import { Button, fieldClass, pickClass } from "../ui";
import { exact } from "../../lib/fields";
import FixHeld from "./FixHeld";
import { askNow, SameOne, ThisIssue } from "./FixIssue";

const NOT_TOLD: Partial<Record<Place["kind"], string>> = {
  folder: "Not a git repo, so your reply can't say what changed.",
  noCommits: "Git can't read any commits here, so your reply can't say what changed.",
};

const LOOK = "rounded-xl bg-base-3 p-4 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.6)]";
const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Which programs were there last time. Looking again takes a moment, so this is shown meanwhile. */
let programs: string[] | null = null;

/** Whether a claim is a reason not to start. This computer's own isn't, once nothing runs or waits for an answer there. */
function inTheWay(claim: FixClaim | null | undefined, emailId: string): FixClaim | null {
  if (!claim || (claim.mine && (claim.email_id === emailId || !(isRunning(claim.email_id) || claim.state === "changed")))) return null;
  return claim;
}

/** What there is to know and choose before a coding agent starts: who is on it already, where, and which agent. */
export default function FixStart({
  emailId,
  desktop,
  onStart,
  onOpen,
  onJoin,
  onClose,
}: {
  emailId: string;
  desktop: boolean;
  onStart: (prompt: string, agent: string, at: { cwd: string; root: string }, asked: Asked) => Promise<void>;
  /** Goes to another email's fix. */
  onOpen: (emailId: string) => void;
  /** This customer waits for a fix that is under way. */
  onJoin: (claim: FixClaim) => Promise<void>;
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
  // Someone has it. Taking over is said here, and done when the fix starts.
  const [held, setHeld] = useState<FixClaim | null>(null);
  const [instead, setInstead] = useState<FixClaim | null>(null);
  // The issue the founder said it is, what GitHub says about that now, and what they said it isn't.
  const [issue, setIssue] = useState<GithubIssue | null>(null);
  const [now, setNow] = useState<IssueNow | null>();
  const [not, setNot] = useState<string[]>([]);
  const [warned, setWarned] = useState(false);
  const [asks] = useState(asksName);
  const [name, setTheirName] = useState("");

  const [tries, setTries] = useState(0);
  useEffect(() => {
    let open = true;
    setError("");
    api.fixPrompt(emailId, holder()).then(
      (p) => {
        if (!open) return;
        setPlan(p);
        setHeld(inTheWay(p.claim, emailId));
      },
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
    if (busy || held || (desktop && !typed)) return;
    if (desktop && asks && !name.trim()) return setError("Say who you are, so your team knows whose fix it is.");
    setBusy(true);
    setError("");
    try {
      let at = { cwd: "", root: "" };
      if (desktop) {
        const p = await lookAt(typed);
        setPlace({ ...p, typed });
        if (p.kind === "missing" || openIn(p.root, emailId)) return;
        at = { cwd: p.path, root: p.root };
        repos.use(p.path);
        if (asks) setName(name);
      }
      if (issue && !(await stillFree(issue))) return;
      const go = (insteadOf?: string) => onStart(plan.prompt, agent.id, at, { issue: issue ?? undefined, insteadOf });
      await go(instead?.id).catch((e) => {
        const other = e instanceof Held ? inTheWay(e.claim, emailId) : null;
        // An earlier fix of this computer that ended without a word.
        if (e instanceof Held && !other) return go(e.claim.id);
        if (other) return setHeld(other), setInstead(null);
        throw e;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  /** Asks GitHub again, since someone may have taken it while this was open. What is new is shown first, and the next press starts. */
  async function stillFree(issue: GithubIssue): Promise<boolean> {
    const latest = await askNow(issue);
    setNow(latest);
    if (!latest) {
      setWarned(true);
      return warned || now === null;
    }
    const says = issueSays(issue.number, latest, timeAgo);
    return !says.taken || (Boolean(now) && issueSays(issue.number, now!, timeAgo).text === says.text);
  }

  // One question at a time, and none once it is known which one it is.
  const alike = (plan?.similar ?? []).find((c) => !not.includes(c.id));
  const maybe = issue || alike ? undefined : (plan?.issues ?? []).find((i) => !not.includes(`${i.repo}#${i.number}`));
  // Found by its words, so it only may be about this. The ones that name the issue are said with it.
  const pulls = (plan?.pull_requests ?? []).filter((p) => p.state === "open" && !now?.pull_requests.some((n) => n.number === p.number)).slice(0, 2);
  const taken = pulls.length > 0 || (issue ? now === null || Boolean(now && issueSays(issue.number, now, timeAgo).taken) : Boolean(maybe?.assignee && maybe.assignee !== plan?.you));
  function isIt(it: GithubIssue & { claim?: FixClaim | null }) {
    const other = inTheWay(it.claim, emailId);
    if (other) return setHeld(other);
    setIssue(it);
    setNow(undefined);
    void askNow(it).then(setNow);
  }
  const known = place?.typed === typed ? place : null;
  const beside = known && known.kind !== "missing" ? openIn(known.root, emailId) : null;
  const problem = error || (known?.kind === "missing" ? "There is no folder here. Type the whole path." : "");

  const keys = (e: KeyboardEvent) => {
    // Single keys and ⌘↵ must not act on the email behind it.
    e.stopPropagation();
    if (e.key === "Escape") onClose();
  };
  if (held) {
    return (
      <form ref={box} role="dialog" aria-label="Fix with AI" onKeyDown={keys} onSubmit={(e) => e.preventDefault()} className={LOOK}>
        <FixHeld
          claim={held}
          onOpen={() => onOpen(held.email_id)}
          onJoin={() => void onJoin(held).catch((e: Error) => (setHeld(null), setError(e.message)))}
          onTakeOver={() => (setInstead(held), setHeld(null))}
          onClose={onClose}
        />
      </form>
    );
  }

  return (
    <form
      ref={box}
      role="dialog"
      aria-label="Fix with AI"
      onKeyDown={keys}
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
      className={LOOK}
    >
      {instead && <p className="mb-4 text-sm text-fg">You're taking this over from {instead.who}. What {instead.who} changed isn't here.</p>}
      {alike && <SameOne claim={alike} you={null} onAnswer={(yes) => (yes ? setHeld(alike) : setNot([...not, alike.id]))} />}
      {maybe && <SameOne issue={maybe} you={plan?.you ?? null} onAnswer={(yes) => (yes ? isIt(maybe) : setNot([...not, `${maybe.repo}#${maybe.number}`]))} />}
      {issue && <ThisIssue issue={issue} now={now} onNow={setNow} />}
      {pulls.map((p) => (
        <p key={p.number} className="mb-3 truncate text-xs text-muted" title={p.title}>
          PR #{p.number} is open and may be about this: {p.title}
        </p>
      ))}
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
                <button key={path} type="button" title={path} aria-pressed={path === typed} onClick={() => setFolder(path)} className={cn("press-fill h-7 max-w-40 truncate rounded-lg px-2.5 text-xs transition-colors", pickClass(path === typed))}>
                  {nameOf(path)}
                </button>
              ))}
            </div>
          )}
          {asks && (
            <label className="mt-3 block text-sm text-fg">
              Your name, for your team
              <input value={name} onChange={(e) => setTheirName(e.target.value)} maxLength={80} autoComplete="name" className={cn(fieldClass, "mt-2 border-subtle bg-base-4")} />
            </label>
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
              className={cn("press-fill h-7 rounded-lg px-2.5 text-sm transition-colors", pickClass(a.id === agent.id))}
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
            <button type="button" onClick={() => navigate("/market?show=agents")} className="hit text-fg underline underline-offset-4">
              Install it
            </button>
          </>
        )}
      </p>
      {plan?.issues === null && <p className="mt-2 text-xs text-muted">Couldn't check GitHub for open issues.</p>}
      {beside && (
        <p role="status" className="mt-2 text-xs text-muted">
          The fix for {beside.name} is still open in this folder, and changes would mix. Close it first, or pick another folder.{" "}
          <button type="button" onClick={() => onOpen(beside.emailId)} className="hit text-fg underline underline-offset-4">
            Open it
          </button>
        </p>
      )}
      {problem && (
        <p role="alert" className="mt-2 text-xs text-bad">
          {problem}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" className="disabled:bg-base-4" loading={busy || (!plan && !error)} disabled={desktop && (!typed || known?.kind === "missing" || Boolean(beside))}>
          {!plan && error ? "Try again" : !desktop ? "Copy command" : taken ? "Start anyway" : "Start"}
        </Button>
      </div>
    </form>
  );
}
