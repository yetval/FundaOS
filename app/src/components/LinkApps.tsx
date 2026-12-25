import { CheckCircle2, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { inOrder } from "../lib/appOrder";
import { api, ApiError, type AppInfo, type Apps, type Provider } from "../lib/api";
import * as cache from "../lib/cache";
import { localServer, usingLocal } from "../lib/server";
import { useSignInWait } from "../lib/signin";
import { openExternal } from "../lib/utils";
import { AppMark } from "./AppPicker";
import Keys, { KEY_APPS } from "./Keys";
import { Button, ErrorNote, Spinner, fieldClass } from "./ui";
import UnlinkMail from "./UnlinkMail";

/** Without Nango, this is what a server someone else runs has to have set. */
const SETTING: Record<string, string> = {
  gmail: "GMAIL_ADDRESS and GMAIL_APP_PASSWORD",
  calendar: "CALENDAR_ICS_URL",
  stripe: "STRIPE_API_KEY",
  mercury: "MERCURY_API_TOKEN",
  github: "GITHUB_TOKEN",
};

const input = fieldClass;

/** The list of apps and how each is linked, loaded once and shared by the picker and the links. */
export function useApps() {
  const [data, setData] = useState<Apps | null>(() => cache.peek<Apps>("apps"));
  const [error, setError] = useState<Error | null>(null);
  const load = useCallback(async () => {
    try {
      const next = await cache.load("apps", () => api.apps(), true);
      setData(next);
      setError(null);
      return next;
    } catch (e) {
      setError(e as Error);
      return null;
    }
  }, []);
  useEffect(() => void load(), [load]);
  return { data, error, load };
}

/** The demo's rows. One click links an app for show, and its line then says what came in. */
function DemoLinks({ apps, linked, onAllLinked }: { apps: AppInfo[]; linked: () => Promise<unknown>; onAllLinked?: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const off = apps.filter((a) => a.state !== "linked");
  const box = useRef<HTMLDivElement>(null);
  const goOn = (from?: string) => {
    const next = box.current?.querySelector<HTMLElement>("[data-link]");
    if (next) next.focus();
    else if (onAllLinked) onAllLinked();
    else document.getElementById(`settings-${from}`)?.focus();
  };
  useEffect(() => {
    if (onAllLinked) goOn();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(name: string, work: () => Promise<unknown>) {
    setBusy(name);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e as Error);
    } finally {
      await linked();
      setBusy(null);
      // The button that was pressed is gone, so the keyboard goes on with the next one.
      window.setTimeout(() => document.activeElement === document.body && goOn(name), 0);
    }
  }
  const linkAll = async () => {
    for (const a of off) await linkSample(a.id, !onAllLinked); // one after the other, since they are kept together
  };

  if (apps.length === 0) return <p className="text-sm text-muted">No apps picked yet.</p>;
  return (
    <div ref={box}>
      <div className="mb-5 flex min-h-8 items-center gap-4">
        <p className="flex-1 text-sm text-muted">This is the demo, so linking is pretend. No browser opens and no company is asked.</p>
        {off.length > 1 && (
          <Button data-link onClick={() => void run("all", linkAll)} loading={busy === "all"} disabled={busy !== null}>
            Link all {off.length}
          </Button>
        )}
      </div>
      <ul className="grid gap-4">
        {apps.map((a) => (
          <li key={a.id} id={`settings-${a.id}`} tabIndex={-1} className="flex min-h-8 items-center gap-3 outline-none">
            <AppMark app={a} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-fg">{a.name}</div>
              <div className="truncate text-xs text-subtle">{a.why}</div>
            </div>
            {a.state === "linked" ? (
              <span className="flex items-center gap-3 text-xs text-subtle">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 aria-hidden className="h-4 w-4" /> Linked
                </span>
                <span className="rounded-md bg-base-3 px-1.5 py-0.5 text-2xs font-medium text-muted">Demo</span>
                <button type="button" onClick={() => void run(a.id, () => unlinkSample(a.id))} disabled={busy !== null} className="hit hover:text-fg" aria-label={`Unlink ${a.name}`}>
                  Unlink
                </button>
              </span>
            ) : (
              <Button data-link onClick={() => void run(a.id, () => linkSample(a.id, !onAllLinked))} loading={busy === a.id} disabled={busy !== null} aria-label={`Link ${a.name}`}>
                Link
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ErrorNote error={error} className="mt-4" />
    </div>
  );
}

/** On the demo's server this only notes the link. The mail comes in now, or at the end of setup, when the company has its last name. */
async function linkSample(id: string, now: boolean) {
  await api.signIn(id);
  if (now && id === "gmail") await api.syncInbox();
}

/** Sample mail is made up, so it goes with the link and comes back with it. */
async function unlinkSample(id: string) {
  await api.unlinkApp(id);
  if (id === "gmail") await api.deleteMyMail();
}

/** One row per app: signs in where that works, and asks for a key where it doesn't. */
export default function LinkApps({
  data,
  ids,
  load,
  onLinked,
  onTyped,
  onAllLinked,
}: {
  data: Apps;
  ids: string[];
  load: () => Promise<Apps | null>;
  onLinked?: () => Promise<unknown>;
  /** Whether something is typed that isn't saved yet. */
  onTyped?: (typed: boolean) => void;
  /** Setup in the demo starts on its first button, and goes on from here when nothing is left to link. */
  onAllLinked?: () => void;
}) {
  const [withKey, setWithKey] = useState<string[]>([]);
  /** Making a token takes a few steps at the other company, so its form opens when it is asked for. */
  const [tokenFor, setTokenFor] = useState<string[]>([]);
  const [error, setError] = useState<{ id: string; error: Error } | null>(null);
  const [typed, setTyped] = useState<Record<string, boolean>>({});
  const local = usingLocal();
  const anyTyped = Object.values(typed).some(Boolean);
  useEffect(() => onTyped?.(anyTyped), [anyTyped, onTyped]);
  const markTyped = useCallback((id: string, now: boolean) => setTyped((t) => (Boolean(t[id]) === now ? t : { ...t, [id]: now })), []);
  const keysTyped = useCallback((now: boolean) => markTyped("keys", now), [markTyped]);

  const linked = useCallback(async () => {
    cache.clear(); // panels that said "connect" can load now
    await load();
    await onLinked?.();
  }, [load, onLinked]);

  const [waiting, setWaiting] = useSignInWait(async (id) => {
    const next = await load();
    if (next?.apps.find((a) => a.id === id)?.state !== "linked") return false;
    void linked();
    return true;
  });

  async function signIn(app: AppInfo) {
    setError(null);
    try {
      const url = app.how === "core" && data.nango_enabled ? (await api.connectSession(app.id as Provider)).connect_link : (await api.signIn(app.id)).url;
      if (!url) throw new Error("The server did not return a link");
      await openExternal(url);
      setWaiting(app.id);
    } catch (e) {
      setError({ id: app.id, error: e as Error });
    }
  }

  // One Google sign-in is Gmail and the calendar, so taking away either ends the mail too.
  const holdsMail = (app: AppInfo) => app.id === "gmail" || (app.id === "calendar" && data.apps.some((a) => a.id === "gmail" && a.via === "signin"));
  const [asking, setAsking] = useState<{ app: AppInfo; emails: number } | null>(null);
  const [unlinking, setUnlinking] = useState(false);

  async function startUnlink(app: AppInfo) {
    setError(null);
    if (!holdsMail(app)) return unlink(app, false);
    try {
      const { emails } = await api.myData();
      if (emails) return setAsking({ app, emails });
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) return setError({ id: app.id, error: e as Error }); // an older server can't say
    }
    await unlink(app, false);
  }

  async function unlink(app: AppInfo, deleteCopy: boolean) {
    setUnlinking(true);
    try {
      await api.unlinkApp(app.id);
      // After the sign-in has ended, or the next sync would bring the mail back.
      if (deleteCopy)
        await api.deleteMyMail().catch((e: Error) => {
          throw new Error(`Gmail is unlinked, but the copy is still here. Delete it under Your data. ${e.message}`);
        });
    } catch (e) {
      setError({ id: app.id, error: e as Error });
    } finally {
      setAsking(null);
      setUnlinking(false);
      await linked();
    }
  }

  const apps = inOrder(data.apps.filter((a) => ids.includes(a.id)));
  // On this computer, the apps FundaOS reads itself can take keys, saved together in one form. Signing in comes first.
  const takesKey = (a: AppInfo) => local && !data.nango_enabled && a.id in KEY_APPS;
  const pasted = apps.filter((a) => takesKey(a) && a.via !== "signin" && (!a.signin || a.state === "linked" || withKey.includes(a.id)));
  const rows = apps.filter((a) => !pasted.includes(a));

  if (data.demo) return <DemoLinks apps={apps} linked={linked} onAllLinked={onAllLinked} />;
  if (apps.length === 0) return <p className="text-sm text-muted">No apps picked yet.</p>;

  const keys = pasted.length > 0 && <Keys apps={pasted} saved={localServer().keys} onTyped={keysTyped} onSaved={linked} />;
  const keysFirst = pasted.some((a) => a.id === "gmail" && a.state !== "linked");

  return (
    <div className="grid gap-7">
      {keysFirst && keys}
      {rows.length > 0 && (
        <div className="grid gap-5">
          {rows.map((a) => (
            <div key={a.id} id={`settings-${a.id}`} tabIndex={-1} className="outline-none">
              <div className="flex items-center gap-3">
                <AppMark app={a} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-fg">{a.name}</div>
                  <div className="truncate text-xs text-subtle">{a.why}</div>
                </div>
                {a.state === "linked" ? (
                  <span className="flex items-center gap-3 text-xs text-subtle">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4" /> Linked
                    </span>
                    {(a.how !== "core" || a.via === "signin") && (
                      <button type="button" onClick={() => void startUnlink(a)} disabled={unlinking} className="hit hover:text-fg" aria-label={`Unlink ${a.name}`}>
                        Unlink
                      </button>
                    )}
                  </span>
                ) : waiting === a.id ? (
                  <span className="flex items-center gap-2 text-xs text-subtle" role="status">
                    <Spinner /> Finish in your browser…
                    <button type="button" onClick={() => setWaiting(null)} className="hit hover:text-fg">
                      Cancel
                    </button>
                  </span>
                ) : a.signin ? (
                  <span className="flex items-center gap-3">
                    {takesKey(a) && (
                      <button type="button" onClick={() => setWithKey((ids) => [...ids, a.id])} className="hit text-xs text-subtle hover:text-fg" aria-label={`Use a key for ${a.name}`}>
                        Use a key
                      </button>
                    )}
                    <Button onClick={() => void signIn(a)} disabled={waiting !== null}>
                      {a.state === "expired" ? "Sign in again" : "Sign in"} <ExternalLink className="h-3.5 w-3.5" />
                    </Button>
                  </span>
                ) : a.how === "key" && !tokenFor.includes(a.id) ? (
                  <Button onClick={() => setTokenFor((ids) => [...ids, a.id])} aria-label={`Use a token for ${a.name}`}>
                    Use a token
                  </Button>
                ) : a.how === "core" ? (
                  <span className="max-w-56 text-right text-xs text-subtle">
                    Set <code className="font-mono">{SETTING[a.id]}</code> on the server
                  </span>
                ) : null}
              </div>
              {a.how === "key" && a.state !== "linked" && tokenFor.includes(a.id) && <TokenField app={a} onTyped={markTyped} onSaved={linked} />}
              {asking?.app.id === a.id && (
                <UnlinkMail emails={asking.emails} both={a.id === "calendar" || data.apps.some((x) => x.id === "calendar" && x.via === "signin")} busy={unlinking} onUnlink={(copy) => void unlink(a, copy)} onCancel={() => setAsking(null)} />
              )}
              <ErrorNote error={error?.id === a.id ? error.error : null} className="mt-2" />
            </div>
          ))}
        </div>
      )}
      {!keysFirst && keys}
    </div>
  );
}

function TokenField({ app, onSaved, onTyped }: { app: AppInfo; onSaved: () => Promise<unknown>; onTyped: (id: string, typed: boolean) => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    onTyped(app.id, Boolean(token.trim()));
    return () => onTyped(app.id, false);
  }, [app.id, token, onTyped]);

  return (
    <form
      className="mt-2 pl-11 text-xs text-subtle"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api.saveToken(app.id, token);
          setToken("");
          await onSaved();
        } catch (err) {
          setError(err as Error);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor={`token-${app.id}`}>{app.key_label}</label>
      <div className="mt-1 flex gap-2">
        <input autoFocus id={`token-${app.id}`} type="password" autoComplete="off" spellCheck={false} className={input} value={token} onChange={(e) => setToken(e.target.value)} aria-describedby={`token-${app.id}-hint`} />
        <Button type="submit" loading={busy} disabled={token.trim().length < 8}>
          Save
        </Button>
      </div>
      <p id={`token-${app.id}-hint`} className="mt-1 leading-relaxed">
        {app.key_hint}{" "}
        <button type="button" onClick={() => void openExternal(app.key_url)} className="hit text-muted underline underline-offset-2 hover:text-fg">
          Open {app.name}
        </button>
      </p>
      <ErrorNote error={error} className="mt-2" />
    </form>
  );
}
