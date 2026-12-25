import { useEffect, useState } from "react";
import * as cache from "./cache";
import { syncInbox } from "./inbox";

/** Whether new mail has been fetched since the app opened, or could not be. Until then, "nobody wrote" isn't known. */
export function useMailRead(): boolean {
  const [read, setRead] = useState(() => cache.peek("inbox-sync") !== null);
  useEffect(() => {
    if (read) return;
    let here = true;
    const done = () => here && setRead(true);
    // Shared with the Inbox card, when that asks at the same time.
    void syncInbox().then(done, done);
    return () => {
      here = false;
    };
  }, [read]);
  return read;
}
