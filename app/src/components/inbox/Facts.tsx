import type { Fact } from "../../lib/day";
import { cn, openExternal } from "../../lib/utils";

/** The value of a fact. All of these meetings are today's, and a time alone could be any day. */
export const factValue = (f: Fact) => (f.kind !== "meeting" ? f.value : f.over ? `Met at ${f.value}` : `${f.value} today`);

/** What the other tools know about whoever wrote, as plain text: a column of its own, or two under the sender when `folded`. */
export default function Facts({ facts, folded, className }: { facts: Fact[]; folded: boolean; className?: string }) {
  return (
    <dl aria-label="What your other tools know" className={cn("grid grid-cols-2 content-start gap-x-6 gap-y-3", !folded && "min-[1200px]:grid-cols-1 min-[1200px]:gap-y-4", className)}>
      {facts.map((f) => {
        const value = factValue(f);
        return (
          <div key={f.kind} className="group/fact relative min-w-0">
            <dt className="selectable tabular text-sm font-medium text-fg [overflow-wrap:anywhere]">
              {f.url ? (
                <button onClick={() => void openExternal(f.url!)} title="Opens in your browser" className="text-left underline-offset-4 after:absolute after:inset-0 group-hover/fact:underline">
                  {value}
                </button>
              ) : (
                value
              )}
            </dt>
            <dd className={cn("selectable line-clamp-1 text-xs text-subtle [overflow-wrap:anywhere]", !folded && "min-[1200px]:line-clamp-3")} title={f.note}>
              {f.note}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
