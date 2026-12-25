import { reading } from "../lib/amount";
import { cn } from "../lib/utils";

/** What an amount is read as while it is typed: "Read as $980,000". Null when that is plain to see. */
export const readAs = (text: string | null, sign?: string): string | null => {
  const says = text === null ? null : reading(text, sign);
  return says && `Read as ${says}`;
};

/**
 * That sentence, where it covers nothing and moves nothing. It stands under a field that has room there. `floating` is for
 * one with nothing above it, and `tucked` for one in a row, which has just enough space under it. A field with neither
 * hands the words to its screen (`onReading`), for a line that is there already.
 */
export default function Reading({ text, sign, place = "line" }: { text: string | null; sign?: string; place?: "line" | "floating" | "tucked" }) {
  return (
    <span
      role="status"
      className={cn(
        "tabular text-muted empty:hidden",
        place === "line" && "mt-1 block text-xs",
        place === "floating" && "pointer-events-none absolute bottom-full right-0 z-30 mb-1 w-max max-w-64 rounded-md bg-base-4 px-2 py-1 text-left text-xs font-normal shadow-lg",
        place === "tucked" && "pointer-events-none absolute right-0 top-full whitespace-nowrap text-2xs font-normal leading-4",
      )}
    >
      {readAs(text, sign)}
    </span>
  );
}
