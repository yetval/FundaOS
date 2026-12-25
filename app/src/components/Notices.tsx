import { CheckCircle2, Send, TriangleAlert, X } from "lucide-react";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { isShortcut, useChoice } from "../lib/access";
import { isTyping } from "../lib/keys";
import { dismiss, undoNext, useNotices, useUndoNext, type Notice } from "../lib/notices";
import { restoreSends } from "../lib/sending";
import { cn } from "../lib/utils";
import { Kbd } from "./ui";

/** Sits above the undo toast, so both can show at once. */
export default function Notices() {
  const navigate = useNavigate();
  const notices = useNotices();
  const next = useUndoNext();
  const keys = useChoice("singleKeys");
  function undo(n: Notice) {
    dismiss(n.key);
    n.undo!.run();
    if (n.undo!.to) navigate(n.undo!.to);
  }
  useEffect(() => void restoreSends(), []);
  // Before the screen's own Z, which stays for what is newer than this.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== "z" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || !isShortcut(e.key) || isTyping(e.target)) return;
      const n = undoNext();
      if (!n || document.querySelector("[role=dialog][aria-modal=true]")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      undo(n);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pointer-events-none fixed bottom-[4.5rem] left-[max(2rem,calc((100vw-1768px)/2))] z-30 flex max-w-[22rem] flex-col items-start gap-2">
      {notices.map((n) => (
        <div key={n.key} role={n.tone === "bad" ? "alert" : "status"} className={cn("appear pointer-events-auto flex max-w-full items-center gap-x-2.5 gap-y-1 rounded-lg border border-base bg-base-3 py-1.5 pl-3 pr-1.5 text-sm text-fg shadow-[0_12px_32px_-8px_rgba(0,0,0,0.5)]", !n.undo && (n.tone === "wait" ? "pr-3" : "flex-wrap"))}>
          {n.tone === "bad" && <TriangleAlert aria-hidden className="h-4 w-4 shrink-0 text-bad" />}
          {n.tone === "good" && <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-good" />}
          {n.tone === "wait" && <Send aria-hidden className="h-4 w-4 shrink-0 text-subtle" />}
          <span className={cn("selectable min-w-0 [overflow-wrap:anywhere]", !n.undo && n.tone !== "wait" && "flex-1 basis-36")}>{n.text}</span>
          {n.action && (
            <button
              onClick={() => {
                dismiss(n.key); // first, because what it does can say something new in its place
                n.action!.run?.();
                if (n.action!.to) navigate(n.action!.to);
              }}
              className="shrink-0 rounded-md px-2 py-1 font-medium text-fg hover:bg-base-4"
            >
              {n.action.label}
            </button>
          )}
          {n.retry && (
            <button
              onClick={() => {
                dismiss(n.key);
                n.retry!();
              }}
              className="shrink-0 rounded-md px-2 py-1 font-medium text-fg hover:bg-base-4"
            >
              Retry
            </button>
          )}
          {n.undo && (
            <button onClick={() => undo(n)} className="flex shrink-0 items-center gap-2 rounded-md px-2 py-1 font-medium text-fg hover:bg-base-4">
              Undo {keys && next === n && <Kbd>Z</Kbd>}
            </button>
          )}
          {n.tone !== "wait" && (
            <button onClick={() => dismiss(n.key)} aria-label="Dismiss" className="shrink-0 rounded-md p-1.5 text-subtle hover:bg-base-4 hover:text-fg">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
