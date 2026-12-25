import { useEffect, useState } from "react";
import { api, type FixClaim, type GithubIssue, type IssueNow } from "../../lib/api";
import { assigned, issueSays } from "../../lib/promises";
import { openExternal, timeAgo } from "../../lib/utils";
import { Button } from "../ui";

const small = "bg-base-3 px-2.5 py-1 text-xs hover:bg-base-2";

/** Something that sounds like the same problem. Words alone can't tell, so the founder says. */
export function SameOne({ issue, claim, you, onAnswer }: { issue?: GithubIssue; claim?: FixClaim; you: string | null; onAnswer: (yes: boolean) => void }) {
  const about = issue ? `#${issue.number} ${issue.title}` : claim!.subject || "No subject";
  return (
    <div role="group" aria-label="Is it this one?" className="mb-4 rounded-lg bg-base-4 px-3 py-2.5 text-sm">
      <p className="font-medium text-fg">Is it this one?</p>
      {issue ? (
        <button type="button" onClick={() => void openExternal(issue.url)} title={`${issue.title}\nOpens in your browser`} className="mt-1 block w-full truncate rounded text-left text-xs text-muted hover:text-fg">
          {about}
        </button>
      ) : (
        <p className="mt-1 truncate text-xs text-muted" title={about}>
          {about}
        </p>
      )}
      <div className="mt-2 flex items-center gap-1.5">
        <span className="mr-auto text-xs text-subtle first-letter:uppercase">{issue ? assigned(issue, you) : claim!.mine ? `Your fix for ${claim!.name}` : `${claim!.who} is on it, for ${claim!.name}`}</span>
        <Button type="button" className={small} onClick={() => onAnswer(true)}>
          Yes
        </Button>
        <Button type="button" className={small} onClick={() => onAnswer(false)}>
          No
        </Button>
      </div>
    </div>
  );
}

const ASK_MS = 5_000;
const FOR_MS = 60_000;
const ANSWER_MS = 5_000;

/** Null when GitHub doesn't say so in time. A fix can start without. */
export const askNow = (issue: GithubIssue): Promise<IssueNow | null> =>
  Promise.race([api.issueNow(issue.repo, issue.number).catch(() => null), new Promise<null>((done) => window.setTimeout(() => done(null), ANSWER_MS))]);

/** The issue it is, and who is on that right now. FundaOS only reads GitHub, so taking it is a click there. */
export function ThisIssue({ issue, now, onNow }: { issue: GithubIssue; now: IssueNow | null | undefined; onNow: (now: IssueNow) => void }) {
  const [asked, setAsked] = useState(0);
  const yours = Boolean(now?.you && now.assignees.includes(now.you));
  useEffect(() => {
    if (!asked || yours) return;
    const timer = window.setInterval(() => {
      if (Date.now() - asked > FOR_MS) return window.clearInterval(timer);
      void askNow(issue).then((n) => n && onNow(n));
    }, ASK_MS);
    return () => window.clearInterval(timer);
  }, [asked, yours, issue]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="mb-4 rounded-lg bg-base-4 px-3 py-2.5 text-sm">
      <button type="button" onClick={() => void openExternal(issue.url)} title={`${issue.title}\nOpens in your browser`} className="block w-full truncate rounded text-left font-medium text-fg">
        #{issue.number} {issue.title}
      </button>
      <p role="status" className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">
        {now === undefined ? "Checking GitHub…" : now === null ? "Couldn't check who is on this." : issueSays(issue.number, now, timeAgo).text}
      </p>
      {now?.state === "open" && !yours && (
        <button
          type="button"
          onClick={() => {
            void openExternal(issue.url);
            setAsked(Date.now());
          }}
          className="mt-1.5 text-xs text-fg underline underline-offset-2"
        >
          Assign to me on GitHub
        </button>
      )}
    </div>
  );
}
