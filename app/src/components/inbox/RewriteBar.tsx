import { Undo2 } from "lucide-react";
import { useState } from "react";
import { Button, Working } from "../ui";

export type RewriteKind = "shorter" | "warmer" | "custom";

/** Rewords the reply in the box. Only there with an AI model, because it can't work without one. */
export default function RewriteBar({
  disabled,
  busy,
  onRun,
  onStop,
  swap,
}: {
  disabled: boolean;
  busy: boolean;
  onRun: (how: RewriteKind, instruction?: string) => Promise<boolean>;
  onStop: () => void;
  swap: { label: string; run: () => void } | null;
}) {
  const [instruction, setInstruction] = useState("");
  const blocked = disabled || busy;
  return (
    <div className="flex flex-wrap items-center gap-1 px-4 pb-2" role="group" aria-label="Rewrite your reply">
      <Button variant="ghost" size="sm" className="-ml-2.5 hover:bg-base-4" disabled={blocked} onClick={() => void onRun("shorter")}>
        Shorter
      </Button>
      <Button variant="ghost" size="sm" className="hover:bg-base-4" disabled={blocked} onClick={() => void onRun("warmer")}>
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
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
          maxLength={300}
          placeholder="Or say what to change"
          className="h-7 w-full rounded-lg bg-transparent px-2.5 text-sm text-fg placeholder:text-subtle"
        />
      </form>
      {busy ? (
        <>
          <Working>Rewriting…</Working>
          <Button variant="ghost" size="sm" className="hover:bg-base-4" onClick={onStop}>
            Stop
          </Button>
        </>
      ) : (
        swap && (
          <Button variant="ghost" size="sm" className="hover:bg-base-4" onClick={swap.run} disabled={disabled}>
            <Undo2 className="h-3.5 w-3.5" /> {swap.label}
          </Button>
        )
      )}
    </div>
  );
}
