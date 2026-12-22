import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { ErrorNote, Spinner } from "../components/ui";
import { setDevToken } from "../lib/auth";
import { type LocalMode, openLocal, openRemote } from "../lib/server";
import { cn } from "../lib/utils";

const input = "w-full rounded-xl border border-base bg-base px-4 py-2.5 text-sm text-fg focus:border-accent focus:outline-none";

const CHOICES: { mode: LocalMode; title: string; detail: string }[] = [
  { mode: "demo", title: "Look around with a sample company", detail: "Made-up email, revenue and customers. Nothing to connect, and nothing is sent." },
  { mode: "company", title: "Set up my company", detail: "Starts empty and keeps your data on this computer. Add your accounts as you go." },
];

/** The first screen in a new copy of the app: what to open, with no server to set up. */
export default function Welcome({ onReady }: { onReady: () => void }) {
  const [starting, setStarting] = useState<LocalMode | null>(null);
  const [own, setOwn] = useState(false);
  const [address, setAddress] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<Error | null>(null);

  async function choose(mode: LocalMode) {
    if (starting) return;
    setStarting(mode);
    setError(null);
    try {
      await openLocal(mode);
      onReady();
    } catch (e) {
      setError(e as Error);
      setStarting(null);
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
    <div className="flex h-full items-center justify-center bg-base px-6">
      <div className="w-full max-w-lg">
        <div className="mb-8 flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-fg text-xs font-black text-bg">F</div>
          <span className="font-bold text-fg">FundaOS</span>
        </div>
        <h1 className="text-2xl font-semibold text-fg">What do you want to open?</h1>
        <p className="mt-2 text-sm text-muted">You can switch any time in Settings.</p>
        <div className="mt-6 grid gap-2">
          {CHOICES.map(({ mode, title, detail }) => (
            <button
              key={mode}
              onClick={() => void choose(mode)}
              disabled={starting !== null}
              className={cn(
                "flex items-center gap-4 rounded-xl bg-base-2 px-4 py-4 text-left transition-colors hover:bg-base-3",
                starting && starting !== mode && "opacity-50",
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-fg">{title}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted">{starting === mode ? "Starting. The first time can take a little longer." : detail}</span>
              </span>
              {starting === mode ? <Spinner /> : <ArrowRight className="h-4 w-4 text-subtle" />}
            </button>
          ))}
        </div>
        {own ? (
          <form onSubmit={connect} className="mt-6 grid gap-2">
            <input className={input} type="url" value={address} onChange={(e) => setAddress(e.target.value)} aria-label="Server address" placeholder="https://fundaos.yourstartup.com" required autoFocus />
            <input className={input} type="password" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Access token" placeholder="Access token (DEV_TOKEN on the server)" />
            <button type="submit" className="rounded-xl bg-base-2 px-4 py-2.5 text-sm text-fg hover:bg-base-3">
              Connect
            </button>
          </form>
        ) : (
          <button onClick={() => setOwn(true)} disabled={starting !== null} className="mt-6 text-sm text-subtle hover:text-fg">
            I run my own FundaOS server
          </button>
        )}
        <ErrorNote error={error} className="mt-4" />
      </div>
    </div>
  );
}
