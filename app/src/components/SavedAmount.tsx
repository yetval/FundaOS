import { useEffect, useState } from "react";
import { editableMoney, parseAmount } from "../lib/amount";
import { composing, selectAll } from "../lib/fields";
import { cn } from "../lib/utils";
import Reading, { readAs } from "./Reading";
import { smallFieldClass } from "./ui";

/**
 * An amount in dollars that saves when the field is left, not on every key. What can't be read stays, with what is wrong
 * with it, and so does what couldn't be saved (`onSave` answers false).
 */
export default function SavedAmount({
  id,
  value,
  label,
  max,
  onSave,
  onError,
  onReading,
  className,
}: {
  id?: string;
  value: number | null;
  label: string;
  max: number;
  onSave: (n: number | null) => Promise<boolean>;
  /** What is wrong with it. The screen says so, where there is room for a sentence. */
  onError: (message: string | null) => void;
  /** Where "Read as $980,000" shows while it is typed. In a row it fits under the field. */
  onReading?: (says: string | null) => void;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const says = error ? null : readAs(text);
  useEffect(() => onReading?.(says), [says]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onError(error), [error]); // eslint-disable-line react-hooks/exhaustive-deps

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
        id={id}
        value={text ?? editableMoney(value)}
        inputMode="decimal"
        aria-label={label}
        aria-invalid={error !== null}
        placeholder="$0"
        title={value ? editableMoney(value) : undefined}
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
        className={cn(smallFieldClass, "tabular [text-align:inherit]", error && "ring-1 ring-[rgb(var(--bad))]")}
      />
      {!onReading && <Reading place="tucked" text={error ? null : text} />}
    </span>
  );
}
