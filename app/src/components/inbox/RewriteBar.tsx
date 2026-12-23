import { Undo2 } from "lucide-react";
import { useState } from "react";
import { Button, Spinner } from "../ui";

export type RewriteKind = "shorter" | "warmer" | "custom";

const small = "px-2 py-1 text-xs";

/** Rewords the reply in the box. `off` is the one-line reason it can't be used at all. */
export default function RewriteBar({
  off,
  disabled,
  busy,
  onRun,
  onStop,
  swap,
}: {
  off: string | null;
  disabled: boolean;
  busy: boolean;
  onRun: (how: RewriteKind, instruction?: string) => Promise<boolean>;
  onStop: () => void;
  swap: { label: string; run: () => void } | null;
}) {
  const [instruction, setInstruction] = useState("");
  const blocked = Boolean(off) || disabled || busy;
  const why = off ? "rewrite-off" : undefined;
  return (
    <div className="border-t border-base px-4 py-2">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Rewrite your reply">
        <Button className={small} disabled={blocked} aria-describedby={why} onClick={() => void onRun("shorter")}>
          Shorter
        </Button>
        <Button className={small} disabled={blocked} aria-describedby={why} onClick={() => void onRun("warmer")}>
          Warmer
        </Button>
        <form
          className="min-w-40 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!blocked && instruction.trim()) void onRun("custom", instruction.trim()).then((ok) => ok && setInstruction(""));
          }}
        >
          <input
            aria-label="Say what to change"
            aria-describedby={why}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
            disabled={Boolean(off)}
            maxLength={300}
            placeholder="Or say what to change, like “say we ship it Friday”"
            className="w-full rounded-md bg-transparent px-2 py-1 text-xs text-fg outline-none placeholder:text-subtle focus:bg-base-3 disabled:opacity-50"
          />
        </form>
        {busy ? (
          <span role="status" className="flex items-center gap-2 text-xs text-subtle">
            <Spinner className="h-3 w-3" /> Rewriting…
            <Button variant="ghost" className={small} onClick={onStop}>
              Stop
            </Button>
          </span>
        ) : (
          swap && (
            <Button variant="ghost" className={small} onClick={swap.run} disabled={disabled}>
              <Undo2 className="h-3 w-3" /> {swap.label}
            </Button>
          )
        )}
      </div>
      {off && (
        <div id="rewrite-off" className="mt-1 text-[11px] text-subtle">
          {off}
        </div>
      )}
    </div>
  );
}
