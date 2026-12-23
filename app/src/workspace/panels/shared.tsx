import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Bone, Button } from "../../components/ui";

/** Lines where text will be, for a card that is still loading. */
export function Loading() {
  return (
    <div className="appear-late space-y-4 px-6 pt-1" aria-busy="true" aria-label="Loading">
      {[78, 62, 70].map((w) => (
        <div key={w} className="space-y-2">
          <Bone style={{ width: `${w}%` }} />
          <Bone className="h-2.5" style={{ width: `${w - 25}%` }} />
        </div>
      ))}
    </div>
  );
}

/** Nothing set up yet: what would show here, and the way to it. */
export function SetUp({ to, action, children }: { to: string; action: string; children: ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className="flex h-full flex-col items-start gap-3 overflow-y-auto px-6 pb-4 *:shrink-0">
      <p className="max-w-sm text-sm leading-relaxed text-subtle">{children}</p>
      <Button onClick={() => navigate(to)}>{action}</Button>
    </div>
  );
}
