import type { FixClaim } from "../../lib/api";
import { clock, timeAgo } from "../../lib/utils";
import { Button } from "../ui";

/** Who has this fix, in words. */
export function heldWords(c: FixClaim): string {
  if (c.mine) return c.state === "changed" ? `You already changed files for this, for ${c.name}.` : `You're already fixing this for ${c.name}.`;
  if (c.fixed) return `${c.who} has a fix ready for this.`;
  if (c.state === "changed") return `${c.who} changed files for this, and hasn't said yet if it's fixed.`;
  if (c.lapsed) return `${c.who} started this at ${clock(c.started_at)}. Not seen since ${clock(c.seen_at)}.`;
  return `${c.who} is fixing this. Started ${timeAgo(c.started_at)}.`;
}

/** Instead of the start of a fix, when someone has it: what to do about that, the likeliest first. */
export default function FixHeld({ claim, onOpen, onJoin, onTakeOver, onClose }: { claim: FixClaim; onOpen: () => void; onJoin: () => void; onTakeOver: () => void; onClose: () => void }) {
  return (
    <>
      <p role="status" className="text-sm text-fg">
        {heldWords(claim)}
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {claim.mine ? (
          <>
            <Button type="button" variant="ghost" onClick={onJoin} title="They wait for the same fix, and stay on Home until they were told too">
              Add this customer to it
            </Button>
            <Button type="button" variant="primary" autoFocus onClick={onOpen}>
              Open that fix
            </Button>
          </>
        ) : claim.lapsed ? (
          <>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" variant="primary" autoFocus onClick={onTakeOver}>
              Take over
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="ghost" onClick={onTakeOver}>
              Take over
            </Button>
            <Button type="button" variant="primary" autoFocus onClick={onClose}>
              Close
            </Button>
          </>
        )}
      </div>
    </>
  );
}
