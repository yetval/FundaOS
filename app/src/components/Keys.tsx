import { useEffect, useState } from "react";
import { api, type KeyResult } from "../lib/api";
import * as cache from "../lib/cache";
import { localServer, saveKeys, type ServerKey } from "../lib/server";
import { cn, openExternal } from "../lib/utils";
import { Button, ErrorNote } from "./ui";

const input = "w-full rounded-lg border bg-base px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none";

type Values = Partial<Record<ServerKey, string>>;
interface Field {
  name: ServerKey;
  label: string;
  hint: string;
  link?: { text: string; url: string };
  wide?: boolean;
  note?: string;
}

const FIELDS: Field[] = [
  { name: "GMAIL_ADDRESS", label: "Gmail address", hint: "The account you read company mail with." },
  {
    name: "GMAIL_APP_PASSWORD",
    label: "Gmail app password",
    hint: "16 letters from Google, not your own password.",
    link: { text: "Get one", url: "https://myaccount.google.com/apppasswords" },
    note: "Needs 2-Step Verification, and some work accounts don't allow it. Google recommends its own sign-in where an app has it, and FundaOS doesn't yet. An app password can read and send your mail until you remove it.",
  },
  {
    name: "CALENDAR_ICS_URL",
    label: "Google Calendar secret address",
    hint: "Pick your calendar, then Integrate calendar, then Secret address in iCal format. Read-only.",
    link: { text: "Open settings", url: "https://calendar.google.com/calendar/r/settings" },
    wide: true,
  },
  { name: "STRIPE_API_KEY", label: "Stripe key", hint: "Use a restricted, read-only key.", link: { text: "Get one", url: "https://dashboard.stripe.com/apikeys" } },
  { name: "MERCURY_API_TOKEN", label: "Mercury token", hint: "Use a read-only token.", link: { text: "Get one", url: "https://app.mercury.com/settings/tokens" } },
  { name: "GITHUB_TOKEN", label: "GitHub token", hint: "Read access to the repos you want to watch.", link: { text: "Get one", url: "https://github.com/settings/personal-access-tokens" } },
  { name: "ANTHROPIC_API_KEY", label: "Anthropic API key", hint: "Writes replies, the brief and answers. Billed by Anthropic.", link: { text: "Get one", url: "https://platform.claude.com/settings/keys" } },
];
const GMAIL: ServerKey[] = ["GMAIL_ADDRESS", "GMAIL_APP_PASSWORD"];

/** Keys for the server on this computer. The sample company only uses the AI key. */
export default function Keys({ onSaved, onTyped }: { onSaved: () => Promise<unknown>; onTyped?: (typed: boolean) => void }) {
  const { mode, keys } = localServer();
  const [values, setValues] = useState<Values>({});
  const [results, setResults] = useState<Partial<Record<ServerKey, KeyResult>>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const fields = mode === "demo" ? FIELDS.filter((f) => f.name === "ANTHROPIC_API_KEY") : FIELDS;

  const typed: Values = Object.fromEntries(Object.entries(values).filter(([, v]) => v?.trim()));
  const any = Object.keys(typed).length > 0;
  useEffect(() => onTyped?.(any), [any, onTyped]);

  async function save(change: Values, check: boolean) {
    setBusy(true);
    setError(null);
    setNote("");
    setResults({});
    try {
      const checked = check ? await api.checkKeys(change) : {};
      setResults(checked);
      const wrong = fields.find((f) => checked[f.name]?.status === "rejected");
      if (wrong) {
        setNote("Nothing was saved. Fix the field marked above.");
        document.getElementById(wrong.name)?.focus();
        return;
      }
      await saveKeys(change);
      cache.clear();
      const unchecked = [...new Set(Object.values(checked).flatMap((r) => (r.status === "unchecked" ? [r.detail] : [])))];
      setNote(!check ? "Removed." : unchecked.length && mode !== "demo" ? `Saved, but not checked. ${unchecked.join(" ")}` : "Saved.");
      setValues({});
      setResults({});
      await onSaved();
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  function remove(name: ServerKey) {
    const names = GMAIL.includes(name) ? GMAIL : [name]; // half of a Gmail sign-in is no use
    void save(Object.fromEntries(names.map((n) => [n, ""])), false);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save(typed, true);
      }}
    >
      <div className="grid grid-cols-2 gap-x-3 gap-y-4">
        {fields.map(({ name, label, hint, link, wide, note: more }) => {
          const set = keys.includes(name);
          const wrong = results[name]?.status === "rejected" ? results[name]?.detail : "";
          return [
            <div key={name} className={cn("text-xs text-subtle", wide && "col-span-2")}>
              <div className="flex justify-between">
                <label htmlFor={name}>{label}</label>
                {set && (
                  <button type="button" disabled={busy} onClick={() => remove(name)} className="hover:text-fg" aria-label={`Remove ${GMAIL.includes(name) ? "Gmail" : label}`}>
                    Remove
                  </button>
                )}
              </div>
              <input
                id={name}
                className={cn(input, "mt-1", wrong ? "border-[rgb(var(--bad))]" : "border-base")}
                type={name === "GMAIL_ADDRESS" ? "text" : "password"}
                inputMode={name === "GMAIL_ADDRESS" ? "email" : undefined}
                autoComplete="off"
                spellCheck={false}
                value={values[name] ?? ""}
                onChange={(e) => {
                  setValues((v) => ({ ...v, [name]: e.target.value }));
                  setResults((r) => ({ ...r, [name]: undefined }));
                  setNote("");
                }}
                placeholder={set ? "Saved" : "Not set"}
                aria-invalid={Boolean(wrong)}
                aria-describedby={`${name}-hint`}
              />
              <span id={`${name}-hint`} className="mt-1 block">
                {wrong && <span className="mb-0.5 block text-bad">{wrong}</span>}
                {hint}{" "}
                {link && (
                  <button
                    type="button"
                    onClick={() => void openExternal(link.url)}
                    className="text-muted underline underline-offset-2 hover:text-fg"
                    aria-label={`${link.text}: ${label}`}
                  >
                    {link.text}
                  </button>
                )}
              </span>
            </div>,
            more && (
              <p key={`${name}-note`} className="col-span-2 -mt-2 text-xs text-subtle">
                {more}
              </p>
            ),
          ];
        })}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button type="submit" loading={busy} disabled={!any} className="shrink-0">
          Save keys
        </Button>
        <span role="status" className="text-xs text-muted">
          {note}
        </span>
      </div>
      <ErrorNote error={error} className="mt-3" />
    </form>
  );
}
