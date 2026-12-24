import { useNavigate } from "react-router-dom";
import { settingsLink } from "../lib/settings";

/** Says what needs an AI key, and where to add one. */
export default function AiKeyNote({ what, onLeave }: { what: string; onLeave?: () => void }) {
  const navigate = useNavigate();
  return (
    <>
      {what} need an AI model.{" "}
      <button
        type="button"
        onClick={() => {
          onLeave?.();
          navigate(settingsLink("ai"));
        }}
        className="hit text-muted underline underline-offset-2 hover:text-fg"
      >
        Set one up
      </button>
    </>
  );
}
