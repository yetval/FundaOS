import { changedWords, useFixesSeen, useFixRunning, startAgain } from "../../workspace/fixes";

/** The agent is gone and its shell is still there, which looks the same as an agent that waits. */
export default function FixEnd({ emailId }: { emailId: string }) {
  const running = useFixRunning(emailId);
  const seen = useFixesSeen().get(emailId);
  if (running || !seen || seen === "running") return null;
  return (
    <p role="status" className="px-6 pb-2 text-sm text-muted">
      The agent stopped. {changedWords(seen)}{" "}
      <button onClick={() => void startAgain(emailId)} className="text-fg underline underline-offset-2">
        Start again
      </button>
    </p>
  );
}
