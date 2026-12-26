import { type CustomerPromise, type EmailSummary } from "../../lib/api";
import { drop, markShipped } from "../../lib/promiseStore";
import { stageOf } from "../../lib/promises";
import { cn, openExternal } from "../../lib/utils";
import { askFixed } from "../../workspace/askFixed";
import { useFixesSeen } from "../../workspace/fixes";
import { Button, endClass } from "../ui";
import { sayItIsFixed } from "./FixedCheck";

/** Where the problem in this email stands. Home has the same words, with only the next step. */
export default function PromiseLine({ promise, email, sending, asking, onShipped, className }: { promise: CustomerPromise; email: EmailSummary; sending: boolean; /** "Is it fixed?" is asked under this already. */ asking: boolean; onShipped: (shipped: boolean) => void; className?: string }) {
  const seen = useFixesSeen().get(promise.fix_email_id ?? email.id) ?? (promise.fix_started_at ? "unknown" : null);
  const { words, step } = stageOf(promise, email, seen);
  // Whether it is live is only asked once it is fixed. A bug that was fixed without FundaOS can go straight there.
  const asksFixed = Boolean(promise.fix_started_at) && !promise.fixed_at && !promise.pr && !promise.shipped_at;
  const fixed = () => {
    const from = promise.fix_email_id ?? email.id;
    void sayItIsFixed(from, promise).then((done) => !done && askFixed({ emailId: from, then: "stay" }));
  };
  return (
    <div role="group" aria-label="Where this stands" className={cn("flex min-h-8 items-center gap-1 text-sm", endClass, className)}>
      <span title={words} className="mr-auto min-w-0 truncate font-medium text-muted">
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
          <Button variant="ghost" size="sm" onClick={() => void drop(promise, email)} title="Take this off Home">
            Drop
          </Button>
          {asking && asksFixed ? null : asksFixed ? (
            <Button variant={step === "fixed" ? "secondary" : "ghost"} size="sm" onClick={fixed} title="Say that it is fixed">
              Is it fixed?
            </Button>
          ) : (
            <Button variant={step === "shipped" ? "secondary" : "ghost"} size="sm" title={promise.shipped_at ? undefined : "Say that it is live"} onClick={() => (onShipped(!promise.shipped_at), void markShipped(promise, !promise.shipped_at))}>
              {promise.shipped_at ? "Not shipped yet" : "Shipped?"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
