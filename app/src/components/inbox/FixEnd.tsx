import { changedWords, useFixesSeen, useFixRunning, startAgain } from "../../workspace/fixes";
import { TextButton } from "../ui";

/** The agent is gone and its shell is still there, which looks the same as an agent that waits. */
export default function FixEnd({ emailId }: { emailId: string }) {
  const running = useFixRunning(emailId);
  const seen = useFixesSeen().get(emailId);
  if (running || !seen || seen === "running") return null;
  return (
    <p role="status" className="px-6 pb-3 text-sm text-muted">
      The agent stopped. {changedWords(seen)}{" "}
      <TextButton onClick={() => void startAgain(emailId)}>Start again</TextButton>
    </p>
  );
}
