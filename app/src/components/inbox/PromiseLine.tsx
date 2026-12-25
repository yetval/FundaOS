import { type CustomerPromise, type EmailSummary } from "../../lib/api";
import { drop, markShipped } from "../../lib/promiseStore";
import { stageOf } from "../../lib/promises";
import { cn, openExternal } from "../../lib/utils";
import { useFixesSeen } from "../../workspace/fixes";
import { Button } from "../ui";

/** Where the problem in this email stands. Home has the same words, with only the next step. */
export default function PromiseLine({ promise, email, sending, onShipped, className }: { promise: CustomerPromise; email: EmailSummary; sending: boolean; onShipped: (shipped: boolean) => void; className?: string }) {
  const seen = useFixesSeen().get(promise.fix_email_id ?? email.id) ?? (promise.fix_started_at ? "unknown" : null);
  const { words, step } = stageOf(promise, email, seen);
  return (
    <div role="group" aria-label="Where this stands" className={cn("flex min-h-8 items-center gap-1.5 text-sm", className)}>
      <span className="mr-auto min-w-0 truncate text-muted">
        {promise.pr ? (
          <button onClick={() => void openExternal(promise.pr!.url)} title={promise.pr.title} className="rounded-md hover:text-fg">
            {words}
          </button>
        ) : (
          words
        )}
      </span>
      {!sending && (
        <>
          <Button variant="ghost" className="px-2.5 py-1" onClick={() => void drop(promise, email)} title="Take this off Home">
            Drop
          </Button>
          <Button variant={step === "shipped" ? "secondary" : "ghost"} className="px-2.5 py-1" onClick={() => (onShipped(!promise.shipped_at), void markShipped(promise, !promise.shipped_at))}>
            {promise.shipped_at ? "Not shipped yet" : "Shipped?"}
          </Button>
        </>
      )}
    </div>
  );
}
