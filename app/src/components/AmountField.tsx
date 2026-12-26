import { useEffect, useId, useRef, useState } from "react";
import { editableMoney, readAmount } from "../lib/amount";
import { composing, selectAll } from "../lib/fields";
import { cn, money } from "../lib/utils";
import Reading, { readAs } from "./Reading";
import { smallFieldClass } from "./ui";

/**
 * A money field. What is typed stays as it is until the field is left or Enter is pressed, and is read then, so "1.5M" and
 * "$12,000.00" mean what they say. Anything that isn't an amount is refused, and the last good one keeps counting.
 */
export default function AmountField({
  value,
  onChange,
  label,
  max,
  live = false,
  onError,
  onReading,
  className,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  max: number;
  /** Also count every readable amount while typing. */
  live?: boolean;
  /** Where the error shows, when that isn't in the row under the field. */
  onError?: (message: string | null) => void;
  /** Where "Read as $980,000" shows while it is typed, when there is something over the field that it would cover. */
  onReading?: (says: string | null) => void;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const before = useRef(value);
  const errorId = useId();
  const say = (message: string | null) => {
    setError(message);
    onError?.(message);
  };

  function read() {
    if (text === null) return;
    try {
      const n = readAmount(text, label, max);
      if (n !== value) onChange(n);
      setText(null);
      say(null);
    } catch (e) {
      if (live) onChange(before.current);
      say(`${(e as Error).message} Still counting ${money(before.current)}.`);
    }
  }

  const says = error ? null : readAs(text);
  useEffect(() => onReading?.(says), [says]); // eslint-disable-line react-hooks/exhaustive-deps

  // A shortcut leaves the page without leaving the field first.
  const leave = useRef(read);
  leave.current = read;
  useEffect(() => () => leave.current(), []);

  const content = text ?? editableMoney(value);
  return (
    <>
      <span className="relative inline-flex min-w-0 max-w-full shrink-0">
        <input
          {...selectAll}
          value={content}
          inputMode="decimal"
          onFocus={(e) => {
            if (text === null) before.current = value;
            selectAll.onFocus(e);
          }}
          onChange={(e) => {
            setText(e.target.value);
            if (error) say(null);
            if (!live) return;
            try {
              onChange(readAmount(e.target.value, label, max));
            } catch {
              // Half an amount, or a wrong one. It's read again when the field is left.
            }
          }}
          onBlur={read}
          onKeyDown={(e) => e.key === "Enter" && !composing(e) && read()}
          placeholder="$0"
          aria-label={label}
          aria-invalid={error !== null}
          aria-describedby={error && !onError ? errorId : undefined}
          style={{ width: `calc(${content.length}ch + 1.625rem)` }}
          className={cn(smallFieldClass, "tabular max-w-full shrink-0 text-right", error && "text-bad", className)}
        />
        {!onReading && <Reading place="floating" text={error ? null : text} />}
      </span>
      {error && !onError && (
        <p id={errorId} role="alert" className="order-last basis-full text-xs text-bad">
          {error}
        </p>
      )}
    </>
  );
}
