import { useState } from "react";
import { Brand, Button, ErrorNote, fieldClass } from "../components/ui";
import { useAuth } from "../lib/auth";

const input = fieldClass;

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
        <Brand className="mb-10" />
        <h1 className="text-2xl font-medium tracking-[-0.02em] text-fg">{create ? "Create your account" : "Sign in"}</h1>
        <label className="block text-xs font-medium text-subtle">
          Email
          <input className={`${input} mt-1.5`} type="email" placeholder="you@startup.com" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </label>
        <label className="block text-xs font-medium text-subtle">
          Password
          <input className={`${input} mt-1.5`} type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
        </label>
        <ErrorNote error={error} />
        <Button variant="primary" type="submit" loading={busy} className="w-full">
          {create ? "Create account" : "Sign in"}
        </Button>
        <button type="button" onClick={() => setCreate((c) => !c)} className="w-full text-center text-sm text-subtle hover:text-fg">
          {create ? "Have an account? Sign in" : "New here? Create an account"}
        </button>
      </form>
    </div>
  );
}
