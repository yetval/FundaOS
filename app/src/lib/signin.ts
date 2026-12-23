import { useEffect, useRef, useState } from "react";

/** While someone signs in in their browser, looks every few seconds until it's done. Gives up when the link has run out. */
export function useSignInWait(look: (id: string) => Promise<boolean>) {
  const [waiting, setWaiting] = useState<string | null>(null);
  const latest = useRef(look);
  latest.current = look;
  useEffect(() => {
    if (!waiting) return;
    let current = true;
    const timer = window.setInterval(async () => {
      const done = await latest.current(waiting).catch(() => false);
      if (done && current) setWaiting(null);
    }, 2500);
    const stop = window.setTimeout(() => setWaiting(null), 10 * 60 * 1000);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [waiting]);
  return [waiting, setWaiting] as const;
}
