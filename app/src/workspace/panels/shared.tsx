import { useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Bone, Button } from "../../components/ui";
import type { Brief } from "../../lib/api";
import * as cache from "../../lib/cache";
import { settingsLink, type SettingsPart } from "../../lib/settings";
import { useCardKind, useOnBoard } from "../onBoard";

const Lines = ({ first, second, aside }: { first: number; second: number; aside?: boolean }) => (
  <div className="flex items-start gap-4">
    <div className="flex-1 space-y-2">
      <Bone style={{ width: `${first}%` }} />
      <Bone className="h-2.5" style={{ width: `${second}%` }} />
    </div>
    {aside && <Bone className="h-2.5 w-12" />}
  </div>
);

/** The outline of what is coming, for a card that is still loading. */
export function Loading() {
  const kind = useCardKind();
  const rows = [
    [38, 72],
    [46, 58],
    [34, 66],
  ];
  return (
    <div className="appear-late px-6 pt-1.5" aria-busy="true" aria-label="Loading">
      {kind === "meetings" ? (
        <div className="space-y-5">
          {rows.map(([w, v]) => (
            <div key={w} className="flex gap-6">
              <Bone className="h-2.5 w-12" />
              <div className="flex-1">
                <Lines first={w + 20} second={v - 25} />
              </div>
            </div>
          ))}
        </div>
      ) : kind === "systems" ? (
        <div className="space-y-5">
          {[28, 20].map((w) => (
            <div key={w} className="flex items-center gap-2.5">
              <Bone className="h-2 w-2 rounded-full" />
              <Bone style={{ width: `${w}%` }} />
              <Bone className="ml-auto h-2.5 w-14" />
            </div>
          ))}
        </div>
      ) : kind === "investors" ? (
        <>
          <Bone className="w-3/5" />
          <Bone className="mt-5 h-8 w-44 rounded-lg" />
        </>
      ) : kind === "raise" || kind === "ai_usage" ? (
        <>
          <Bone className="h-7 w-24" />
          <Bone className="mt-3 h-2.5 w-44" />
          <Bone className="mt-4 h-1.5 rounded-full" />
        </>
      ) : (
        <div className="space-y-5">
          {rows.map(([w, v]) => (
            <Lines key={w} first={w} second={v} aside={kind === "inbox" || kind === "leads"} />
          ))}
        </div>
      )}
    </div>
  );
}

const briefChanged = (fn: () => void) => cache.subscribe("brief", fn);

/** Nothing set up yet: what would show here, and the way to it. When the brief on this board already asks, one quiet line. */
export function SetUp({ to, action, children }: { to: string; action: string; children: ReactNode }) {
  const navigate = useNavigate();
  const withBrief = useOnBoard().has("brief");
  // While the brief is on its way too, or a button would show for a moment.
  const asked = useSyncExternalStore(briefChanged, () => cache.peek<Brief>("brief")?.items.some((i) => i.kind === "connect" && settingsLink(i.ref_id as SettingsPart) === to) ?? true);
  if (withBrief && asked)
    return (
      <button type="button" onClick={() => navigate(to)} className="hit mx-6 block text-left text-sm text-subtle hover:text-fg">
        {action.startsWith("Link ") ? `Waiting for ${action.slice(5)}` : "Waiting for your cash and expenses"}
      </button>
    );
  return (
    <div className="flex h-full flex-col items-start gap-3 overflow-y-auto px-6 pb-4 *:shrink-0">
      <p className="max-w-sm text-sm leading-relaxed text-subtle">{children}</p>
      <Button onClick={() => navigate(to)}>{action}</Button>
    </div>
  );
}
