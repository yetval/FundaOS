import { useNavigate } from "react-router-dom";
import { ErrorNote } from "../../components/ui";
import { plainError, relinkPart } from "../../lib/relink";
import { settingsLink } from "../../lib/settings";
import { cn } from "../../lib/utils";

/** What went wrong in a card, with the way out: linking the account again, or trying again. */
export default function CardError({ error, retry, className }: { error: Error | string | null | undefined; retry?: () => void; className?: string }) {
  const navigate = useNavigate();
  if (!error) return null;
  const message = plainError(typeof error === "string" ? error : error.message);
  const part = relinkPart(message);
  const action = part ? { label: part === "ai" ? "Open AI models" : "Link again", run: () => navigate(settingsLink(part)) } : retry && { label: "Try again", run: retry };
  return <ErrorNote error={message} action={action} className={cn("mx-6 mb-4", className)} />;
}
