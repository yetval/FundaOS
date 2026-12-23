import { useNavigate } from "react-router-dom";
import { usingLocal } from "../lib/server";
import { settingsLink } from "../lib/settings";

/** Says what needs an AI key, and where to add one. */
export default function AiKeyNote({ what, onLeave }: { what: string; onLeave?: () => void }) {
  const navigate = useNavigate();
  if (!usingLocal()) return <>{what} need an AI key. Set ANTHROPIC_API_KEY on your server.</>;
  return (
    <>
      {what} need an AI key.{" "}
      <button
        type="button"
        onClick={() => {
          onLeave?.();
          navigate(settingsLink("ai"));
        }}
        className="text-muted underline underline-offset-2 hover:text-fg"
      >
        Add one
      </button>
    </>
  );
}
