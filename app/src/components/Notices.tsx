import { CheckCircle2, TriangleAlert, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { dismiss, useNotices } from "../lib/notices";

/** Sits above the undo toast, so both can show at once. */
export default function Notices() {
  const navigate = useNavigate();
  const notices = useNotices();
  return (
    <div className="pointer-events-none fixed bottom-[4.5rem] left-8 z-30 flex max-w-[22rem] flex-col items-start gap-2">
      {notices.map((n) => (
        <div key={n.key} role={n.tone === "bad" ? "alert" : "status"} className="appear pointer-events-auto flex max-w-full flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-base bg-base-3 py-1.5 pl-3 pr-1.5 text-sm text-fg shadow-[0_12px_32px_-8px_rgba(0,0,0,0.5)]">
          {n.tone === "bad" ? <TriangleAlert aria-hidden className="h-4 w-4 shrink-0 text-bad" /> : <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-good" />}
          <span className="selectable min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{n.text}</span>
          {n.action && (
            <button
              onClick={() => {
                navigate(n.action!.to);
                dismiss(n.key);
              }}
              className="shrink-0 rounded-md px-2 py-1 font-medium text-fg hover:bg-base-4"
            >
              {n.action.label}
            </button>
          )}
          <button onClick={() => dismiss(n.key)} aria-label="Dismiss" className="shrink-0 rounded-md p-1.5 text-subtle hover:bg-base-4 hover:text-fg">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
