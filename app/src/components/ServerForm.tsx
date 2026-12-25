import { useState } from "react";
import { devToken, firebaseEnabled, setDevToken } from "../lib/auth";
import { exact } from "../lib/fields";
import { apiUrl, openRemote } from "../lib/server";
import { cn } from "../lib/utils";
import { Button, ErrorNote, fieldClass } from "./ui";

/** Asks for this form from a screen that has no address field of its own. main.tsx shows it. */
export const changeServer = () => window.dispatchEvent(new Event("fundaos:server"));

/** The way to another server, for wherever this one doesn't work out. Nothing changes before a FundaOS server answered there. */
export default function ServerForm({ askToken, onDone }: { askToken: boolean; onDone: () => void }) {
  const [server, setServer] = useState(apiUrl());
  const [token, setToken] = useState(devToken());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  return (
    <form
      className="mt-4"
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
      <div className="flex gap-2">
        <input {...exact} value={server} onChange={(e) => setServer(e.target.value)} aria-label="API address" className={cn(fieldClass, "flex-1")} />
        {askToken && !firebaseEnabled && (
          <input {...exact} type="password" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Access token" placeholder="Access token" className={cn(fieldClass, "flex-1")} />
        )}
        <Button type="submit" loading={busy}>
          Use this server
        </Button>
      </div>
      <ErrorNote error={error} className="mt-3" />
    </form>
  );
}
