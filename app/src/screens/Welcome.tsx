import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Brand, Button, ErrorNote, Spinner, fieldClass } from "../components/ui";
import { setDevToken } from "../lib/auth";
import { type LocalMode, openLocal, openRemote } from "../lib/server";
import { cn } from "../lib/utils";

const input = fieldClass;

const CHOICES: { mode: LocalMode; title: string; detail: string }[] = [
  { mode: "demo", title: "Look around with a sample company", detail: "Made-up email, revenue and customers. Nothing to connect, and nothing is sent." },
  { mode: "company", title: "Set up my company", detail: "Starts empty. Your data is stored on this computer. If you turn on AI, what it reads goes to the AI company you pick." },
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
        <Brand className="mb-10" />
        <h1 className="text-2xl font-medium tracking-[-0.02em] text-fg">What do you want to open?</h1>
        <p className="mt-2 text-sm text-muted">You can switch any time in Settings.</p>
        <div className="mt-7 grid gap-3">
          {CHOICES.map(({ mode, title, detail }) => (
            <button
              key={mode}
              onClick={() => void choose(mode)}
              disabled={starting !== null}
              className={cn(
                "flex w-full items-center gap-4 rounded-2xl bg-base-2 px-6 py-5 text-left transition-colors hover:bg-base-3",
                starting && starting !== mode && "opacity-50",
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-medium tracking-[-0.01em] text-fg">{title}</span>
                <span className="mt-0.5 block text-sm text-muted">{starting === mode ? "Starting. The first time can take a little longer." : detail}</span>
              </span>
              {starting === mode ? <Spinner /> : <ArrowRight className="h-4 w-4 text-subtle" />}
            </button>
          ))}
        </div>
        {own ? (
          <form onSubmit={connect} className="mt-6 grid gap-2">
            <input className={input} type="url" value={address} onChange={(e) => setAddress(e.target.value)} aria-label="Server address" placeholder="https://fundaos.yourstartup.com" required autoFocus />
            <input className={input} type="password" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Access token" placeholder="Access token (DEV_TOKEN on the server)" />
            <Button type="submit" variant="primary" className="justify-self-start px-4 py-2">
              Connect
            </Button>
          </form>
        ) : (
          <button onClick={() => setOwn(true)} disabled={starting !== null} className="hit mt-6 text-sm text-subtle hover:text-fg">
            I run my own FundaOS server
          </button>
        )}
        <ErrorNote error={error} className="mt-4" />
      </div>
    </div>
  );
}
