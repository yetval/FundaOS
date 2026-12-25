import { useEffect, useState } from "react";
import { api, type StoredData } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { allowReload, mayReload } from "../lib/quit";
import { useAsync } from "../lib/useAsync";
import { useOutgoing } from "../lib/sending";
import { apiUrl, deskKey, localServer, saveKeys, usingLocal, type ServerKey } from "../lib/server";
import { saver } from "../workspace/saver";
import { exact } from "../lib/fields";
import { fixesHere, forgetHere, forgetRepliesHere } from "../lib/forgetHere";
import { count } from "../lib/format";
import { Skeleton } from "./rows";
import { Button, ErrorNote, fieldClass } from "./ui";

const KEY_OF: Record<ServerKey, string> = {
  ANTHROPIC_API_KEY: "Anthropic",
  STRIPE_API_KEY: "Stripe",
  MERCURY_API_TOKEN: "Mercury",
  GITHUB_TOKEN: "GitHub",
  GMAIL_ADDRESS: "Gmail",
  GMAIL_APP_PASSWORD: "Gmail",
  CALENDAR_ICS_URL: "Google Calendar",
};
const WORD = "delete";

const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : (words[0] ?? ""));
const some = (n: number, one: string, many = `${one}s`) => (n ? [`${count(n)} ${n === 1 ? one : many}`] : []);
const kept = (d: StoredData) => list([...some(d.emails, "email"), ...some(d.briefs, "brief"), ...some(d.updates, "investor update"), ...some(d.sites, "watched site"), "your boards", "notes", "runway plan", "raise", "company details"]);

/** What is kept and where, and the way to delete it. */
export default function YourData() {
  const { me } = useApp();
  const stored = useAsync("my-data", () => api.myData());
  const linked = useAsync("connections", () => api.connections());
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const outgoing = useOutgoing();
  const local = usingLocal();
  const d = stored.data;

  // Linking or unlinking an app under Apps clears what was loaded.
  const lost = !d && !stored.loading && !stored.error;
  useEffect(() => {
    if (!lost) return;
    void stored.reload();
    void linked.reload();
  }, [lost]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) return stored.error ? <ErrorNote error={stored.error} action={{ label: "Try again", run: () => void stored.reload() }} /> : <Skeleton row="line" label="Loading what is stored" />;

  const keysHere = local ? localServer().keys : [];
  const access = [...new Set([...d.access, ...keysHere.map((k) => KEY_OF[k])])].sort();

  async function deleteMail() {
    // The server would lose the email it answers, and the reply with it.
    if (outgoing.length) return setError(new Error(`Your reply to ${outgoing[0].name} hasn't gone out yet. Try again in a few seconds.`));
    setBusy(true);
    setError(null);
    try {
      const forgetFixes = await fixesHere();
      const { deleted } = await api.deleteMyMail();
      setNote(`${count(deleted)} stored ${deleted === 1 ? "email" : "emails"} deleted.`);
      forgetRepliesHere();
      forgetFixes();
      cache.clear(); // the inbox and the brief on screen came from it
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  async function deleteAll() {
    if (!(await mayReload())) return;
    setBusy(true);
    setError(null);
    let keysGone = false;
    try {
      const forgetFixes = await fixesHere();
      // The keys go first. With them, the server would fetch the mail again.
      if (keysHere.length) await saveKeys(Object.fromEntries(keysHere.map((k) => [k, ""])));
      keysGone = keysHere.length > 0;
      await api.deleteMe();
      if (me) {
        saver.forget(me.id);
        localStorage.removeItem(deskKey(me.id));
      }
      forgetHere(forgetFixes);
      window.location.hash = "#/";
      window.location.reload();
    } catch (e) {
      void allowReload(false);
      setError(keysGone ? new Error(`Your keys are deleted, but the rest isn't yet. ${(e as Error).message}`) : (e as Error));
      setBusy(false);
    }
  }

  return (
    <div className="text-sm leading-relaxed text-muted">
      <p className="max-w-[65ch]">
        {local ? "On this computer" : d.file ? "On the computer your FundaOS server runs on" : `On your FundaOS server, ${apiUrl()}`}
        {d.file && (
          <>
            , in <span className="selectable font-mono text-xs text-fg [overflow-wrap:anywhere]">{d.file}</span>
          </>
        )}
        . It holds {kept(d)}.
      </p>
      {me?.server?.demo_mode ? (
        <p className="mt-2 text-subtle">All of it is made up.</p>
      ) : asking ? (
        <form
          className="mt-4"
          onKeyDown={(e) => e.key === "Escape" && !busy && setAsking(false)}
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim().toLowerCase() === WORD) void deleteAll();
          }}
        >
          <p className="text-fg">This deletes {kept(d)}, for this account only. It can't be undone.</p>
          {access.length > 0 && <p className="mt-2">Saved keys and sign-ins go too: {list(access)}. Pasted keys keep working until you revoke them where you made them.</p>}
          <p className="mt-2">The apps themselves aren't touched.</p>
          <label className="mt-4 block text-xs text-subtle">
            Type {WORD} to confirm
            <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} {...exact} className={`${fieldClass} mt-1.5 block max-w-52`} />
          </label>
          <div className="mt-3 flex gap-2">
            <Button type="submit" loading={busy} disabled={typed.trim().toLowerCase() !== WORD} className="text-bad">
              Delete everything
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          {/* While Gmail is linked, the next sync would bring it back. */}
          {d.emails > 0 && linked.data?.providers.gmail.connected === false && (
            <Button onClick={() => void deleteMail()} loading={busy}>
              Delete the stored mail
            </Button>
          )}
          <Button
            onClick={() => {
              setTyped("");
              setAsking(true);
            }}
            disabled={busy}
            className="text-bad"
          >
            Delete everything stored here
          </Button>
        </div>
      )}
      <p role="status" className="mt-2 text-xs">
        {note}
      </p>
      <ErrorNote error={error} className="mt-3" />
    </div>
  );
}
