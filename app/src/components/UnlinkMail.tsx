import { useEffect, useRef } from "react";
import { Button } from "./ui";

/** Unlinking Gmail leaves the copy of the mail here. This says so, and asks what should happen to it. */
export default function UnlinkMail({ emails, both, busy, onUnlink, onCancel }: { emails: number; both?: boolean; busy: boolean; onUnlink: (deleteCopy: boolean) => void; onCancel: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label="Unlink Gmail" onKeyDown={(e) => e.key === "Escape" && onCancel()} className="mt-3 rounded-xl bg-base-3 p-4 text-sm outline-none">
      <p className="max-w-[60ch] leading-relaxed text-muted">
        {both && "Gmail and Google Calendar share one sign-in, so both are unlinked. "}
        FundaOS has a stored copy of <span className="tabular text-fg">{emails.toLocaleString()}</span> {emails === 1 ? "email" : "emails"}. Delete that too, with what your briefs and raise quote from it? Your mail in Gmail stays as it is.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => onUnlink(true)} disabled={busy} className="bg-base-4">
          Unlink and delete the copy
        </Button>
        <Button onClick={() => onUnlink(false)} disabled={busy} className="bg-base-4">
          Unlink, keep the copy
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy} className="hover:bg-base-4">
          Cancel
        </Button>
      </div>
    </div>
  );
}
