import { useMemo, useState } from "react";
import { linkPieces, splitQuoted } from "../../lib/mailText";
import { cn, openExternal } from "../../lib/utils";
import { TextButton } from "../ui";

/** The server stores this much of an email. */
const STORED = 20_000;

/** Email text as written. Links show their full address, and only open when the founder clicks one. */
export function MailText({ text }: { text: string }) {
  const pieces = useMemo(() => linkPieces(text), [text]);
  return pieces.map((piece, i) => {
    if (typeof piece === "string") return piece;
    const open = () => void openExternal(piece.url).catch(() => undefined);
    return (
      // Not an <a>: a click with a modifier would open it inside the app.
      <span
        key={i}
        role="link"
        tabIndex={0}
        title={`Opens ${piece.host} in your browser`}
        onClick={() => window.getSelection()?.isCollapsed !== false && open()}
        onKeyDown={(e) => e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.repeat && open()}
        className="scroll-mb-80 scroll-mt-14 cursor-pointer underline decoration-[rgb(var(--fg-3))] underline-offset-4 hover:decoration-current"
      >
        {piece.url}
      </span>
    );
  });
}

export default function EmailBody({ body, className }: { body: string; className?: string }) {
  const { text, quoted } = useMemo(() => splitQuoted(body), [body]);
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("selectable whitespace-pre-wrap text-base leading-[26px] text-fg [overflow-wrap:anywhere]", className)}>
      <div dir="auto" className="[unicode-bidi:plaintext]">
        <MailText text={text} />
      </div>
      {quoted && (
        <div className="mt-3">
          <TextButton quiet onClick={() => setOpen(!open)} aria-expanded={open} className="scroll-mb-80 scroll-mt-14 text-xs">
            {open ? "Hide earlier messages" : "Show earlier messages"}
          </TextButton>
          {open && (
            <div dir="auto" className="mt-2 text-sm text-muted [unicode-bidi:plaintext]">
              <MailText text={quoted} />
            </div>
          )}
        </div>
      )}
      {body.length >= STORED && <div className="mt-3 text-xs text-subtle">The rest is in Gmail.</div>}
    </div>
  );
}
