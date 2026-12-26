import { useEffect, useRef, useState } from "react";
import type { CustomerPromise } from "../../lib/api";
import type { Part } from "../../lib/promises";
import { markFixed } from "../../lib/promiseStore";
import { fixFor, partsSince, sayFixed, theFix } from "../../workspace/fixRecord";
import { Button } from "../ui";
import { focusIsFree } from "./focusReply";

/** Writes down that it is fixed, with the parts of the change that are this customer's. */
async function say(emailId: string, promise: CustomerPromise | null, parts: Part[] | null) {
  if (parts) sayFixed(emailId, parts.length ? { ids: parts.flatMap((p) => p.id ?? []), open: parts.some((p) => p.id === null) } : undefined);
  else sayFixed(emailId, { all: true });
  if (!promise) return;
  const fix = await theFix(emailId).catch(() => null);
  await markFixed(promise, fix ? { commits: fix.commits, files: fix.files.length } : {}, () => sayFixed(emailId, undefined));
}

/** Answers "Is it fixed?" at once when there is one thing the fix can be. False when the founder has to pick. */
export async function sayItIsFixed(emailId: string, promise: CustomerPromise): Promise<boolean> {
  if (!fixFor(emailId)) {
    await markFixed(promise); // on another computer, or in a folder without git
    return true;
  }
  const { clear } = await partsSince(emailId).catch(() => ({ clear: true })); // the folder is gone, and their word is enough
  if (clear) await say(emailId, promise, null);
  return clear;
}

/**
 * Whether it is fixed, before a customer reads that it is. The app only sees that files changed. When more happened in
 * the repo than this one thing, the founder picks what is this customer's, and only that goes into the reply.
 */
export default function FixedCheck({ emailId, promise, name, forReply, onYes, onNo }: { emailId: string; promise: CustomerPromise | null; name: string; /** The answer goes into a reply, so something has to be there to tell. */ forReply: boolean; onYes: () => void; onNo: () => void }) {
  const [found, setFound] = useState<{ parts: Part[]; clear: boolean } | null>(null);
  const [on, setOn] = useState<ReadonlySet<string | null>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let open = true;
    partsSince(emailId).then(
      (f) => {
        if (!open) return;
        setFound(f);
        setOn(new Set(f.parts.filter((p) => p.likely).map((p) => p.id)));
      },
      (e: Error) => open && setError(e.message),
    );
    return () => {
      open = false;
    };
  }, [emailId]);
  // The button that asked is gone, so Tab goes on from here.
  const box = useRef<HTMLDivElement>(null);
  const here = Boolean(found || error);
  useEffect(() => {
    if (here && focusIsFree()) box.current?.focus({ preventScroll: true });
  }, [here]);
  if (!found && !error) return null;
  const parts = found?.parts ?? [];
  const nothing = !error && !parts.length;
  const where = `Nothing has changed in ${fixFor(emailId)?.cwd ?? "the repo"} yet.`;
  async function answer() {
    setBusy(true);
    await say(emailId, promise, found?.clear ? null : parts.filter((p) => on.has(p.id))).catch((e: Error) => setError(e.message));
    setBusy(false);
    onYes();
  }
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label="Is it fixed?" className="mb-3 text-sm outline-none">
      <p className="text-fg">{nothing ? (forReply ? `${where} Finish the fix in the terminal first.` : `${where} Is it fixed for ${name} anyway?`) : `Is it fixed for ${name}?${parts.length && !found?.clear ? " Tick what is part of it." : ""}`}</p>
      {error && <p className="mt-1 text-xs text-bad">{error}</p>}
      {!found?.clear && parts.length > 0 && (
        <ul className="mt-1 max-h-[clamp(84px,calc(100vh-500px),224px)] overflow-y-auto">
          {parts.map((p) => (
            <li key={p.id ?? "open"}>
              <label className="flex h-7 items-center gap-2.5 text-muted hover:text-fg">
                <input
                  type="checkbox"
                  checked={on.has(p.id)}
                  onChange={(e) => {
                    const next = new Set(on);
                    if (e.target.checked) next.add(p.id);
                    else next.delete(p.id);
                    setOn(next);
                  }}
                  className="h-3.5 w-3.5 shrink-0 accent-current"
                />
                <span className="min-w-0 truncate" title={p.label}>
                  {p.label}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex gap-1">
        {!(nothing && forReply) && (
          <Button size="sm" onClick={() => void answer()} loading={busy} disabled={parts.length > 0 && !found?.clear && !on.size}>
            {forReply ? "Yes, write the reply" : "Yes, it's fixed"}
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onNo}>
          {nothing && forReply ? "Close" : "Not yet"}
        </Button>
      </div>
    </div>
  );
}
