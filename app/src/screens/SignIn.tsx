import { useEffect, useState } from "react";
import { Brand, Button, ErrorNote, fieldClass } from "../components/ui";
import { useAuth } from "../lib/auth";
import { hasLocal, openLocal } from "../lib/server";
import { exact } from "../lib/fields";

/** For a FundaOS server with accounts of its own. */
export default function SignIn({ onDemo }: { onDemo: () => void }) {
  const { signIn, withGoogle } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState<"google" | "email" | "demo" | null>(null);
  const [demo, setDemo] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => void hasLocal().then(setDemo), []);

  async function run(what: NonNullable<typeof busy>, work: () => Promise<void>) {
    setBusy(what);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err as Error);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex h-full overflow-y-auto bg-base px-6">
      <main className="m-auto w-full max-w-[22rem] py-10">
        <Brand className="mb-9 h-9" />
        <h1 className="mb-8 text-3xl font-medium tracking-[-0.03em] text-fg">{create ? "Create your account" : "Sign in"}</h1>
        {withGoogle && (
          <>
            <Button className="w-full py-2.5" loading={busy === "google"} disabled={busy !== null} onClick={() => void run("google", withGoogle)}>
              {busy !== "google" && <img src="/google-g.svg" alt="" className="h-4 w-4" />} Continue with Google
            </Button>
            <p className="my-4 text-center text-xs text-subtle">or</p>
          </>
        )}
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run("email", () => signIn(email, password, create));
          }}
        >
          <label className="block text-xs text-subtle">
            Email
            <input {...exact} className={`${fieldClass} mt-1.5`} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          <label className="block text-xs text-subtle">
            Password
            <input className={`${fieldClass} mt-1.5`} type="password" autoComplete={create ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
          </label>
          <Button variant="primary" type="submit" className="py-2.5" loading={busy === "email"} disabled={busy !== null}>
            {create ? "Create account" : "Sign in"}
          </Button>
        </form>
        <ErrorNote error={error} className="mt-4" />
        <div className="mt-5 flex justify-between text-sm text-subtle">
          <button type="button" onClick={() => setCreate((c) => !c)} className="hit hover:text-fg">
            {create ? "I have an account" : "Create an account"}
          </button>
          {demo && (
            <button type="button" disabled={busy !== null} onClick={() => void run("demo", async () => (await openLocal("demo"), onDemo()))} className="hit hover:text-fg">
              Skip, show me the demo
            </button>
          )}
        </div>
      </main>
    </div>
  );
}
