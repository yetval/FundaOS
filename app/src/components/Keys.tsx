import { useEffect, useState } from "react";
import { api, type AppInfo, type KeyResult } from "../lib/api";
import * as cache from "../lib/cache";
import { afterCheck } from "../lib/keyCheck";
import { recall, useKeptState } from "../lib/kept";
import { saveKeys, type ServerKey } from "../lib/server";
import { cn, openExternal } from "../lib/utils";
import { AppMark } from "./AppPicker";
import { Button, ErrorNote, fieldClass } from "./ui";
import UnlinkMail from "./UnlinkMail";
import { exact } from "../lib/fields";

const input = fieldClass;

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
  { name: "GMAIL_ADDRESS", label: "Gmail address", hint: "" },
  {
    name: "GMAIL_APP_PASSWORD",
    label: "Gmail app password",
    hint: "16 letters, not your Google password.",
    link: { text: "Get one", url: "https://myaccount.google.com/apppasswords" },
    note: "Needs 2-Step Verification. An app password can read and send your mail until you remove it.",
  },
  {
    name: "CALENDAR_ICS_URL",
    label: "Google Calendar secret address",
    hint: "Pick your calendar, then Integrate calendar, then Secret address in iCal format. Read-only.",
    link: { text: "Open settings", url: "https://calendar.google.com/calendar/r/settings" },
    wide: true,
  },
  { name: "STRIPE_API_KEY", label: "Stripe key", hint: "Use a restricted, read-only key. A full key can move money.", link: { text: "Get one", url: "https://dashboard.stripe.com/apikeys" } },
  { name: "MERCURY_API_TOKEN", label: "Mercury token", hint: "Use a read-only token. Others can send money, and FundaOS can't tell which this is.", link: { text: "Get one", url: "https://app.mercury.com/settings/tokens" } },
  { name: "GITHUB_TOKEN", label: "GitHub token", hint: "Read access is enough.", link: { text: "Get one", url: "https://github.com/settings/personal-access-tokens" } },
];
const GMAIL: ServerKey[] = ["GMAIL_ADDRESS", "GMAIL_APP_PASSWORD"];

/** The apps FundaOS reads itself, and the keys each one takes. */
export const KEY_APPS: Record<string, ServerKey[]> = {
  gmail: GMAIL,
  calendar: ["CALENDAR_ICS_URL"],
  stripe: ["STRIPE_API_KEY"],
  mercury: ["MERCURY_API_TOKEN"],
  github: ["GITHUB_TOKEN"],
};

const KEYS_TYPED = "settings:keys";
/** Whether a key for this app was typed and not saved yet, also before the founder looked at another screen. */
export const keyTyped = (id: string) => (KEY_APPS[id] ?? []).some((name) => recall<Values>(KEYS_TYPED, {})[name]?.trim());

/** Keys for the server on this computer, for the apps given. `keys` are the names of those already saved. */
export default function Keys({ apps, saved: keys, onSaved, onTyped }: { apps: AppInfo[]; saved: ServerKey[]; onSaved: () => Promise<unknown>; onTyped?: (typed: boolean) => void }) {
  const [values, setValues] = useKeptState<Values>(KEYS_TYPED, {});
  const [results, setResults] = useState<Partial<Record<ServerKey, KeyResult>>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const [sure, setSure] = useState(false); // the warnings below were seen
  const [mail, setMail] = useState<number | null>(null); // stored emails, while asking what to do with them
  const appOf = (name: ServerKey) => apps.find((a) => KEY_APPS[a.id]?.includes(name));
  const fields = FIELDS.filter((f) => appOf(f.name));

  const typed: Values = Object.fromEntries(Object.entries(values).filter(([k, v]) => v?.trim() && fields.some((f) => f.name === k)));
  const any = Object.keys(typed).length > 0;
  useEffect(() => {
    onTyped?.(any);
    return () => onTyped?.(false); // in setup its app can be unpicked
  }, [any, onTyped]);

  async function save(change: Values, check: boolean, deleteCopy = false) {
    setBusy(true);
    setError(null);
    setNote("");
    setResults({});
    try {
      const checked = check ? await api.checkKeys(change) : {};
      setResults(checked);
      const next = afterCheck(checked, sure);
      if (next !== "save") {
        const marked = fields.find((f) => (next === "fix" ? checked[f.name]?.status === "rejected" : checked[f.name]?.warning));
        setSure(next === "ask");
        setNote(next === "fix" ? "Nothing was saved. Fix the field marked above." : "Not saved yet. Paste a read-only key, or save this one anyway.");
        if (marked) document.getElementById(marked.name)?.focus();
        return;
      }
      setSure(false);
      await saveKeys(change);
      if (deleteCopy) await api.deleteMyMail(); // after the restart, so no sync brings the mail back
      cache.clear();
      const unchecked = [...new Set(Object.values(checked).flatMap((r) => (r.status === "unchecked" ? [r.detail] : [])))];
      setMail(null);
      setNote(!check ? ("GMAIL_APP_PASSWORD" in change ? `Removed here${deleteCopy ? ", with the stored copy of your mail" : ""}. Delete the app password at Google too, or it keeps working.` : "Removed here. Revoke the key where you made it, or it keeps working.") : unchecked.length ? `Saved, but not checked. ${unchecked.join(" ")}` : "Saved.");
      setValues({});
      setResults({});
      await onSaved();
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  const drop = (names: ServerKey[], deleteCopy = false) => void save(Object.fromEntries(names.map((n) => [n, ""])), false, deleteCopy);

  async function remove(name: ServerKey) {
    if (!GMAIL.includes(name)) return drop([name]);
    setBusy(true);
    setError(null);
    try {
      const { emails } = await api.myData();
      if (emails) return setMail(emails);
      drop(GMAIL); // half of a Gmail sign-in is no use
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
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
              <div className="flex items-center gap-2">
                <AppMark app={appOf(name)!} className="h-5 w-5 rounded-[5px]" />
                <label htmlFor={name} className="flex-1">
                  {label}
                </label>
                {set && (
                  <button type="button" disabled={busy} onClick={() => void remove(name)} className="hit hover:text-fg" aria-label={`Remove ${GMAIL.includes(name) ? "Gmail" : label}`}>
                    Remove
                  </button>
                )}
              </div>
              <input
                id={name}
                className={cn(input, "mt-1", wrong && "border-[rgb(var(--bad))]")}
                type={name === "GMAIL_ADDRESS" ? "text" : "password"}
                inputMode={name === "GMAIL_ADDRESS" ? "email" : undefined}
                {...exact}
                value={values[name] ?? ""}
                onChange={(e) => {
                  setValues((v) => ({ ...v, [name]: e.target.value }));
                  setResults((r) => ({ ...r, [name]: undefined }));
                  setNote("");
                  setSure(false);
                }}
                placeholder={set ? "Saved" : "Not set"}
                aria-invalid={Boolean(wrong)}
                aria-describedby={`${name}-hint`}
              />
              <span id={`${name}-hint`} className="mt-1 block">
                {wrong && <span className="mb-0.5 block text-bad">{wrong}</span>}
                {results[name]?.warning && (
                  <span role="alert" className="mb-0.5 block text-accent">
                    {results[name].warning}
                  </span>
                )}
                {!results[name]?.warning && hint}{" "}
                {link && (
                  <button
                    type="button"
                    onClick={() => void openExternal(link.url)}
                    className="hit text-muted underline underline-offset-2 hover:text-fg"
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
      {mail !== null && <UnlinkMail emails={mail} busy={busy} onUnlink={(copy) => drop(GMAIL, copy)} onCancel={() => setMail(null)} />}
      <div className="mt-3 flex items-center gap-3">
        <Button type="submit" loading={busy} disabled={!any} className="shrink-0">
          {sure ? "Save anyway" : "Save keys"}
        </Button>
        <span role="status" className="text-xs text-muted">
          {note}
        </span>
      </div>
      <ErrorNote error={error} className="mt-3" />
    </form>
  );
}
