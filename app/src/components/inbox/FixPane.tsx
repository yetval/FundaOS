import { motion } from "framer-motion";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { LAYOUT } from "../../lib/motion";
import { changeFix, closeFix, fixTerminal, isRunning, useFixRunning, type OpenFix } from "../../workspace/fixes";
import { TerminalPanel } from "../../workspace/panels/TerminalPanel";
import { Button, IconButton } from "../ui";
import FixEnd from "./FixEnd";

/** The coding agent at work on an email's bug, beside the email. Its top line is where the email has its own. */
export default function FixPane({ emailId, fix }: { emailId: string; fix: OpenFix }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => setLeaving(false), [emailId]);
  const running = useFixRunning(emailId);
  const close = () => void closeFix(emailId);
  return (
    // It comes in with the email's own move, see Inbox.
    <motion.section aria-label="Fix with AI" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} transition={LAYOUT} className="min-w-0 flex-1 rounded-2xl bg-base-2">
      <TerminalPanel
        key={`${emailId}:${fix.run}`}
        panel={{ id: fixTerminal(emailId), type: "terminal", config: fix.config }}
        setConfig={(patch) => changeFix(emailId, patch)}
        offerUndo={() => undefined}
        ended={!running}
        fix={{
          asks: leaving && (
            <>
              <span className="mr-1 whitespace-nowrap text-xs text-subtle">Stop it?</span>
              <Button size="sm" autoFocus onClick={close}>
                Stop
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setLeaving(false)}>
                Keep it
              </Button>
            </>
          ),
          close: (
            <IconButton label="Close the fix" title="Close" onClick={() => (isRunning(emailId) ? setLeaving(true) : close())}>
              <X className="h-4 w-4" />
            </IconButton>
          ),
          news: <FixEnd emailId={emailId} />,
        }}
      />
    </motion.section>
  );
}
