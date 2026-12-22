import { useState } from "react";
import * as cache from "../lib/cache";
import { localServer, saveKeys, type ServerKey } from "../lib/server";
import { Button, ErrorNote } from "./ui";

const input = "w-full rounded-lg border border-base bg-base px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none";

const FIELDS: { name: ServerKey; label: string; hint: string }[] = [
  { name: "ANTHROPIC_API_KEY", label: "Anthropic API key", hint: "Writes replies, the brief and answers. Billed by Anthropic." },
  { name: "STRIPE_API_KEY", label: "Stripe key", hint: "Use a restricted, read-only key." },
  { name: "MERCURY_API_TOKEN", label: "Mercury token", hint: "Use a read-only token." },
  { name: "GITHUB_TOKEN", label: "GitHub token", hint: "Read access to the repos you want to watch." },
];

/** Keys for the server on this computer. The sample company only uses the AI key. */
export default function Keys({ onSaved }: { onSaved: () => Promise<unknown> }) {
  const { mode, keys } = localServer();
  const [values, setValues] = useState<Partial<Record<ServerKey, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const fields = mode === "demo" ? FIELDS.slice(0, 1) : FIELDS;

  async function save(change: Partial<Record<ServerKey, string>>) {
    setBusy(true);
    setError(null);
    try {
      await saveKeys(change);
      cache.clear();
      await onSaved();
      setValues({});
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  const typed = Object.fromEntries(Object.entries(values).filter(([, v]) => v?.trim()));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save(typed);
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        {fields.map(({ name, label, hint }) => {
          const set = keys.includes(name);
          return (
            <div key={name} className="text-xs text-subtle">
              <div className="flex justify-between">
                <label htmlFor={name}>{label}</label>
                {set && (
                  <button type="button" disabled={busy} onClick={() => void save({ [name]: "" })} className="hover:text-fg" aria-label={`Remove ${label}`}>
                    Remove
                  </button>
                )}
              </div>
              <input
                id={name}
                className={`${input} mt-1`}
                type="password"
                autoComplete="off"
                value={values[name] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
                placeholder={set ? "Saved" : "Not set"}
              />
              <span className="mt-1 block">{hint}</span>
            </div>
          );
        })}
      </div>
      <div className="mt-3">
        <Button type="submit" loading={busy} disabled={Object.keys(typed).length === 0}>
          Save keys
        </Button>
      </div>
      <ErrorNote error={error} className="mt-3" />
    </form>
  );
}
