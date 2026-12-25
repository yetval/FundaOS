import { reading } from "../lib/amount";
import { cn } from "../lib/utils";

/**
 * What an amount is read as while it is typed: "Read as $980,000". Nothing when that is plain to see. It stands under a
 * field that has room there, and floats over one that hasn't, so nothing moves.
 */
export default function Reading({ text, sign, error, floating = false }: { text: string | null; sign?: string; /** Said instead, by a field with no other place for it. */ error?: string | null; floating?: boolean }) {
  const says = text === null ? null : reading(text, sign);
  return (
    <span
      role="status"
      className={cn(
        "tabular text-xs empty:hidden",
        error ? "text-bad" : "text-muted",
        floating ? "pointer-events-none absolute bottom-full right-0 z-30 mb-1 w-max max-w-64 rounded-md bg-base-4 px-2 py-1 text-left font-normal shadow-lg" : "mt-1 block",
      )}
    >
      {error || (says && `Read as ${says}`)}
    </span>
  );
}
