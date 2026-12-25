import { useState } from "react";
import { editableMoney, parseAmount } from "../lib/amount";
import { composing, selectAll } from "../lib/fields";
import { cn } from "../lib/utils";
import Reading from "./Reading";

/**
 * An amount in dollars that saves when the field is left, not on every key. What can't be read stays, with what is wrong
 * with it, and so does what couldn't be saved (`onSave` answers false).
 */
export default function SavedAmount({ value, label, max, onSave, className }: { value: number | null; label: string; max: number; onSave: (n: number | null) => Promise<boolean>; className?: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function read() {
    if (text === null) return;
    let next: number | null;
    try {
      next = parseAmount(text, label, max);
    } catch (e) {
      return setError((e as Error).message);
    }
    if (next === value || (!next && !value)) return setText(null);
    const understood = editableMoney(next);
    setText(understood);
    // Typed on meanwhile, that stays.
    if (await onSave(next)) setText((now) => (now === understood ? null : now));
  }

  return (
    <span className={cn("relative inline-block", className)}>
      <input
        {...selectAll}
        value={text ?? editableMoney(value)}
        inputMode="decimal"
        aria-label={label}
        aria-invalid={error !== null}
        placeholder="$0"
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setText(null);
            setError(null);
          }
        }}
        onBlur={() => void read()}
        className={cn("tabular h-8 w-full rounded-md border border-edge bg-transparent px-2 text-sm text-fg [text-align:inherit] placeholder:text-subtle", error && "border-[rgb(var(--bad))]")}
      />
      <Reading floating text={text} error={error} />
    </span>
  );
}
