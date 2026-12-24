import { useNavigate } from "react-router-dom";
import { problemText, settingsFor } from "../../lib/mailErrors";
import { settingsLink } from "../../lib/settings";
import { ErrorNote } from "../ui";

/** An error with the way out of it: the account to fix in Settings, or another try. */
export default function Problem({ error, retry, className }: { error: Error | null; retry?: () => void; className?: string }) {
  const navigate = useNavigate();
  if (!error) return null;
  const fix = settingsFor(error);
  const action = fix ? { label: fix.label, run: () => navigate(settingsLink(fix.part)) } : retry && { label: "Retry", run: retry };
  return <ErrorNote error={problemText(error)} action={action || undefined} className={className} />;
}
