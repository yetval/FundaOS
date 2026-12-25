import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { changeFix, closeFix, fixTerminal, isRunning, useFixRunning, type OpenFix } from "../../workspace/fixes";
import { TerminalPanel } from "../../workspace/panels/TerminalPanel";
import { cardTitle } from "../ui";
import FixEnd from "./FixEnd";

/** The coding agent at work on an email's bug, beside the email. */
export default function FixPane({ emailId, fix }: { emailId: string; fix: OpenFix }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => setLeaving(false), [emailId]);
  const running = useFixRunning(emailId);
  const close = () => void closeFix(emailId);
  return (
    <section aria-label="Fix with AI" className="appear flex min-w-0 flex-1 flex-col rounded-2xl bg-base-2 pt-5">
      <div className="flex items-center gap-2 pb-2 pl-6 pr-4">
        <h2 id={`panel-${fixTerminal(emailId)}`} tabIndex={-1} className={`${cardTitle} flex-1 truncate outline-none`}>
          Fix with AI
        </h2>
        {leaving ? (
          <span className="flex items-center gap-1 text-xs text-subtle">
            Stop it?
            <button autoFocus onClick={close} className="ml-1 rounded bg-base-3 px-2 py-0.5 text-fg hover:bg-base-4">
              Stop
            </button>
            <button onClick={() => setLeaving(false)} className="rounded px-2 py-0.5 hover:bg-base-3 hover:text-fg">
              Keep it
            </button>
          </span>
        ) : (
          <button onClick={() => (isRunning(emailId) ? setLeaving(true) : close())} aria-label="Close the fix" title="Close" className="rounded-lg p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <FixEnd emailId={emailId} />
      <div className="min-h-0 flex-1">
        <TerminalPanel
          key={`${emailId}:${fix.run}`}
          panel={{ id: fixTerminal(emailId), type: "terminal", config: fix.config }}
          setConfig={(patch) => changeFix(emailId, patch)}
          offerUndo={() => undefined}
          ended={!running}
        />
      </div>
    </section>
  );
}
