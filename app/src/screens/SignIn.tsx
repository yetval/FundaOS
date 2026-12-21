import { useState } from "react";
import { Button, ErrorNote } from "../components/ui";
import { useAuth } from "../lib/auth";

const input = "w-full rounded-xl border border-base bg-base px-4 py-2.5 text-sm text-base focus:border-accent focus:outline-none";

export default function SignIn() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password, create);
    } catch (err) {
      setError(err as Error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center bg-base px-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4">
        <div className="mb-6 flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-accent text-xs font-black text-on-accent">F</div>
          <span className="font-bold text-base">FundaOS</span>
        </div>
        <h1 className="text-2xl font-semibold text-base">{create ? "Create your account" : "Sign in"}</h1>
        <input className={input} type="email" placeholder="you@startup.com" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        <input className={input} type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
        <ErrorNote error={error} />
        <Button variant="primary" type="submit" loading={busy} className="w-full">
          {create ? "Create account" : "Sign in"}
        </Button>
        <button type="button" onClick={() => setCreate((c) => !c)} className="w-full text-center text-sm text-subtle hover:text-base">
          {create ? "Have an account? Sign in" : "New here? Create an account"}
        </button>
      </form>
    </div>
  );
}
