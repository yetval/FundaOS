import { useState } from "react";
import { devToken, firebaseEnabled, setDevToken } from "../lib/auth";
import { exact } from "../lib/fields";
import { apiUrl, openRemote } from "../lib/server";
import { wideClass } from "./StatusPanel";
import { Button, ErrorNote, fieldClass } from "./ui";

/** Asks for this form from a screen that has no address field of its own. main.tsx shows it. */
export const changeServer = () => window.dispatchEvent(new Event("fundaos:server"));

/** The way to another server, for wherever this one doesn't work out. Nothing changes before a FundaOS server answered there. */
export default function ServerForm({ askToken, first = false, onDone }: { askToken: boolean; /** It is what to do here, so it has the focus and the button that stands out. */ first?: boolean; onDone: () => void }) {
  const [server, setServer] = useState(apiUrl());
  const [token, setToken] = useState(devToken());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        openRemote(server)
          .then(() => {
            if (askToken && !firebaseEnabled) setDevToken(token);
            onDone();
          }, setError)
          .finally(() => setBusy(false));
      }}
    >
      <label className="block text-xs text-subtle">
        API address
        <input {...exact} value={server} onChange={(e) => setServer(e.target.value)} className={`${fieldClass} mt-1.5`} />
      </label>
      {askToken && !firebaseEnabled && (
        <label className="block text-xs text-subtle">
          Access token
          <input {...exact} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoFocus={first} onFocus={(e) => first && e.target.select()} className={`${fieldClass} mt-1.5`} />
        </label>
      )}
      <Button type="submit" variant={first ? "primary" : "secondary"} className={wideClass} loading={busy}>
        Use this server
      </Button>
      <ErrorNote error={error} />
    </form>
  );
}
