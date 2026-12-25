import { useState } from "react";
import { Brand, Button, ErrorNote, Spinner, fieldClass } from "../components/ui";
import { api } from "../lib/api";
import { setDevToken } from "../lib/auth";
import { type LocalMode, localServer, openForSignIn, openLocal, openRemote } from "../lib/server";
import { useSignInWait } from "../lib/signin";
import { cn, openExternal } from "../lib/utils";
import { exact } from "../lib/fields";

const WIDE = "w-full py-2.5";

/** The first screen in a new copy of the app: sign in, go without an account, or look at the demo. */
export default function Welcome({ onReady }: { onReady: () => void }) {
  const [starting, setStarting] = useState<LocalMode | "google" | null>(null);
  const [own, setOwn] = useState(false);
  const [address, setAddress] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const ready = localServer().google;

  function fail(e: Error) {
    setError(e);
    setStarting(null);
  }

  const [waiting, setWaiting] = useSignInWait(async () => {
    const { account, failed } = await api.googleState();
    if (failed) {
      fail(new Error(failed));
      return true;
    }
    if (!account) return false;
    await openLocal("company", { account });
    onReady();
    return true;
  });
  const busy = starting !== null || waiting !== null;

  async function google() {
    setStarting("google");
    setError(null);
    try {
      await openForSignIn();
      const { url } = await api.googleSignIn();
      await openExternal(url);
      setWaiting("google");
      setStarting(null);
    } catch (e) {
      fail(e as Error);
    }
  }

  async function choose(mode: LocalMode) {
    setStarting(mode);
    setError(null);
    try {
      await openLocal(mode);
      onReady();
    } catch (e) {
      fail(e as Error);
    }
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    try {
      await openRemote(address);
      if (token) setDevToken(token);
      onReady();
    } catch (err) {
      setError(err as Error);
    }
  }

  return (
    <div className="flex h-full overflow-y-auto bg-base px-6">
      <main className="m-auto w-full max-w-[22rem] py-10">
        <Brand className="mb-9 h-9" />
        <h1 className="text-3xl font-medium tracking-[-0.03em] text-fg">Know what needs you today.</h1>
        <p className="mt-2.5 text-base text-muted">Your mail, money and bugs in one place.</p>
        <div className="mt-8 grid gap-2.5">
          {waiting ? (
            <div role="status" className="flex items-center gap-2.5 rounded-lg bg-base-2 px-3.5 py-2.5 text-sm text-muted">
              <Spinner /> <span className="flex-1">Finish in your browser</span>
              <button type="button" onClick={() => setWaiting(null)} className="text-subtle hover:text-fg">
                Cancel
              </button>
            </div>
          ) : (
            // The one that works leads. Google needs FundaOS to be registered with it first.
            <div className={cn("grid gap-2.5", !ready && "[&>:first-child]:order-2")}>
              <Button variant={ready ? "primary" : "secondary"} className={WIDE} loading={starting === "google"} disabled={busy} onClick={() => void google()}>
                {starting !== "google" && <img src="/google-g.svg" alt="" className="h-4 w-4" />} Continue with Google
              </Button>
              <Button variant={ready ? "secondary" : "primary"} className={WIDE} loading={starting === "company"} disabled={busy} onClick={() => void choose("company")}>
                Continue without an account
              </Button>
            </div>
          )}
          <Button variant="ghost" className={WIDE} loading={starting === "demo"} disabled={busy} onClick={() => void choose("demo")}>
            Skip, show me the demo
          </Button>
        </div>
        <ErrorNote error={error} className="mt-4" />
        <p className="mt-8 text-xs leading-relaxed text-subtle">Your data stays on this computer. If you turn on AI, what it reads goes to the AI company you pick.</p>
        {own ? (
          <form onSubmit={connect} className="mt-5 grid gap-2">
            <input {...exact} className={fieldClass} type="url" value={address} onChange={(e) => setAddress(e.target.value)} aria-label="Server address" placeholder="https://fundaos.yourstartup.com" required autoFocus />
            <input {...exact} className={fieldClass} type="password" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Access token" placeholder="Access token (DEV_TOKEN)" />
            <Button type="submit">Use this server</Button>
          </form>
        ) : (
          <button onClick={() => setOwn(true)} disabled={busy} className="hit mt-3 text-xs text-subtle hover:text-fg">
            Use my own server
          </button>
        )}
      </main>
    </div>
  );
}
