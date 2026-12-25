import { useCallback, useEffect, useRef, useState } from "react";
import { api, type AiCompany, type AiProvider, type AiState, type Tier } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { useDialogFocus } from "../lib/dialog";
import { localServer, saveKeys, usingLocal } from "../lib/server";
import { useSignInWait } from "../lib/signin";
import { cn, openExternal } from "../lib/utils";
import { AppMark } from "./AppPicker";
import ClaudeSignIn from "./ClaudeSignIn";
import { EntityRow, Skeleton } from "./rows";
import { Button, ErrorNote, fieldClass, pickFieldClass, TextButton, Working } from "./ui";

/** What each one does, in the founder's words. `short` is for where there is only room for a word. */
export const TIERS: { id: Tier; name: string; short: string; job: string }[] = [
  { id: "orchestrator", name: "Answers your questions", short: "Questions", job: "It can hand parts of a question to the next two." },
  { id: "agent", name: "Writes replies, the brief and updates", short: "Writing", job: "Also looks into money, engineering and growth." },
  { id: "subagent", name: "Sorts mail and looks things up", short: "Sorting", job: "Also rewords drafts and reads investor mail." },
];

type Models = Partial<Record<AiProvider, { id: string; name: string }[]>>;

export function useAi() {
  const { refreshMe } = useApp();
  const [state, setState] = useState<AiState | null>(() => cache.peek<AiState>("ai"));
  const [error, setError] = useState<Error | null>(null);
  const keep = useCallback((next: AiState) => {
    cache.put("ai", next);
    setState(next);
  }, []);
  const load = useCallback(() => {
    setError(null);
    api.ai().then(keep, setError);
  }, [keep]);
  useEffect(load, [load]);
  /** Runs a change, shows what came back, and tells the rest of the app whether there is AI now. */
  const change = useCallback(
    async <T extends AiState>(work: () => Promise<T>): Promise<T> => {
      const next = await work();
      keep(next);
      await refreshMe().catch(() => undefined);
      return next;
    },
    [keep, refreshMe],
  );
  return { state, error, load, change };
}

type Change = ReturnType<typeof useAi>["change"];

/** Which model does which job. Any mix of companies works. */
export function ModelPicker({ state, change }: { state: AiState; change: Change }) {
  const [models, setModels] = useState<Models>({});
  const [failed, setFailed] = useState<string[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const withKey = state.providers.filter((p) => p.key);
  const keyed = withKey.map((p) => `${p.id}:${p.key}`).join(); // a plan has other models than a key

  useEffect(() => {
    let current = true;
    setFailed([]);
    for (const id of keyed.split(",").filter(Boolean).map((k) => k.split(":")[0] as AiProvider)) {
      api.aiModels(id).then(
        (r) => current && setModels((m) => ({ ...m, [id]: r.models })),
        () => current && setFailed((f) => [...f, id]),
      );
    }
    return () => {
      current = false;
    };
  }, [keyed]);

  if (withKey.length === 0) return <p className="text-sm text-muted">Sign in or add a key below first.</p>;

  async function pick(tier: Tier, value: string) {
    setError(null);
    const [provider, ...model] = value.split("|");
    try {
      await change(() => api.changeAi({ [tier]: value ? { provider: provider as AiProvider, model: model.join("|") } : null }));
    } catch (e) {
      setError(e as Error);
    }
  }

  return (
    <div>
      <ul>
        {TIERS.map((t) => {
          const now = state.tiers[t.id];
          const company = state.providers.find((p) => p.id === now.provider);
          const value = now.picked ? `${now.provider}|${now.model}` : "";
          return (
            <EntityRow
              key={t.id}
              nameWidth="fill"
              name={
                <label htmlFor={`tier-${t.id}`} className="font-medium">
                  {t.name}
                </label>
              }
              sub={t.job}
              controlWidth={300}
              below={now.missing_key && <p className="pb-2 text-xs text-bad">Needs {now.missing_key}, which isn't linked. Another model does this for now.</p>}
              control={
                <>
              {company && <AppMark app={company} className="h-7 w-7" />}
              <select id={`tier-${t.id}`} value={value} onChange={(e) => void pick(t.id, e.target.value)} className={cn(pickFieldClass, "min-w-0 flex-1")}>
                <option value="">Default{!now.picked && now.model ? `: ${now.model}` : ""}</option>
                {withKey.map((p) => {
                  const listed = models[p.id] ?? [];
                  const first = p.suggested[t.id];
                  const chosen = now.provider === p.id && now.picked ? now.model : null;
                  // What is suggested or picked is there even when the company's list didn't load.
                  const extra = [first, chosen].filter((m, i, all): m is string => Boolean(m) && all.indexOf(m) === i && (!models[p.id] || m === chosen) && !listed.some((l) => l.id === m));
                  const sorted = [...listed.filter((m) => m.id === first), ...listed.filter((m) => m.id !== first)];
                  return (
                    <optgroup key={p.id} label={p.name}>
                      {extra.map((m) => (
                        <option key={m} value={`${p.id}|${m}`}>
                          {m}
                        </option>
                      ))}
                      {sorted.map((m) => (
                        <option key={m.id} value={`${p.id}|${m.id}`}>
                          {m.name}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
                </>
              }
            />
          );
        })}
      </ul>
      {failed.length > 0 && <p className="mt-2 text-xs text-subtle">The list of models didn't load from {state.providers.filter((p) => failed.includes(p.id)).map((p) => p.name).join(" and ")}.</p>}
      <ErrorNote error={error} className="mt-3" />
    </div>
  );
}

const SIGN_IN: Partial<Record<AiProvider, string>> = { openai: "Continue with ChatGPT", anthropic: "Sign in with Claude", openrouter: "Sign in" };
const USAGE = "https://chatgpt.com/settings/usage";
const WELCOMED = "fundaos.chatgpt-welcomed";
const onWindows = /win/i.test(navigator.platform);
/** What signing in means for the bill, before anyone does. */
const BILLED: Partial<Record<AiProvider, string>> = { openai: "Counts toward your ChatGPT plan", anthropic: "Billed to your Claude Console", openrouter: "Models from many companies" };

/** How FundaOS gets into each company: by signing in where that is possible, or with a key. Neither is ever shown again. */
export function AiAccess({ state, change, onTyped }: { state: AiState; change: Change; onTyped?: (typed: boolean) => void }) {
  const [values, setValues] = useState<Partial<Record<AiProvider, string>>>({});
  const [busy, setBusy] = useState<AiProvider | null>(null);
  const [note, setNote] = useState<{ id: AiProvider; text: string } | null>(null);
  const [error, setError] = useState<{ id: AiProvider; error: Error } | null>(null);
  const [claude, setClaude] = useState(false);
  const [keyFor, setKeyFor] = useState<AiProvider | null>(null);
  const [welcome, setWelcome] = useState(false);
  const typed = Object.values(values).some((v) => v?.trim());
  useEffect(() => onTyped?.(typed), [typed, onTyped]);

  const [waiting, setWaiting] = useSignInWait(async (id) => {
    const next = await api.ai();
    const now = next.providers.find((p) => p.id === id);
    if (now?.key !== (id === "openrouter" ? "app" : "signin")) return false;
    await change(async () => next);
    if (id === "openai" && !localStorage.getItem(WELCOMED)) setWelcome(true);
    return true;
  });

  async function run(id: AiProvider, work: () => Promise<string>) {
    setBusy(id);
    setError(null);
    setNote(null);
    try {
      setNote({ id, text: await work() });
      setValues((v) => ({ ...v, [id]: "" }));
      setKeyFor(null);
    } catch (e) {
      setError({ id, error: e as Error });
    } finally {
      setBusy(null);
    }
  }

  function signIn(p: AiCompany, another = false) {
    if (p.signin?.in === "terminal") return setClaude(true);
    void run(p.id, async () => {
      await openExternal((await api.aiSignInLink(p.id, another)).url);
      setWaiting(p.id);
      return "";
    });
  }

  const signOut = (p: AiCompany) =>
    void run(p.id, async () => {
      const { told } = await change(() => api.aiSignOut(p.id));
      return told ? "Signed out." : "Signed out here. ChatGPT couldn't be told, so also remove FundaOS in its settings.";
    });

  const openKey = (p: AiCompany) => {
    setKeyFor(keyFor === p.id ? null : p.id);
    setValues((v) => ({ ...v, [p.id]: "" }));
  };

  const chatgpt = state.providers.find((p) => p.id === "openai")!;
  const anthropic = state.providers.find((p) => p.id === "anthropic")!;

  return (
    <ul>
      {state.providers.map((p) => {
        // A key from before this page existed is in the keys file on this computer, and can be removed there.
        const inFile = p.key === "server" && usingLocal() && p.id === "anthropic" && localServer().keys.includes("ANTHROPIC_API_KEY");
        const removable = p.key === "app" || inFile;
        const how = p.signin && !(p.signin.in === "terminal" && onWindows) ? p.signin : null;
        const signs = how && !(p.id === "openrouter" && p.key === "app");
        return (
          <EntityRow
            key={p.id}
            mark={<AppMark app={p} />}
            name={p.name}
            nameWidth={128}
            about={
              waiting === p.id ? (
                <Working>Finish in your browser…</Working>
              ) : (
                <>
                  {how?.on ? (
                    <>
                      {p.id === "openai" ? "Using your ChatGPT plan" : "Signed in, billed to your Claude Console"}
                      {how.account && `, ${how.account}`}
                    </>
                  ) : how?.ended ? (
                    <span className="text-accent">Your sign-in has ended</span>
                  ) : how?.declined ? (
                    "Signed in, but FundaOS may not use your plan"
                  ) : p.key === "app" || inFile ? (
                    "Key saved"
                  ) : p.key === "server" ? (
                    "Key set on your server"
                  ) : (
                    (how && BILLED[p.id]) || "Takes a key"
                  )}
                  {how?.on && p.id === "openai" && (
                    <>
                      . <TextButton onClick={() => void openExternal(USAGE)}>Manage usage</TextButton>
                    </>
                  )}
                  {!how?.on && signs && (
                    <>
                      , or{" "}
                      <TextButton aria-expanded={keyFor === p.id} aria-label={`${p.key ? "Change the" : "Use a"} key for ${p.name}`} onClick={() => openKey(p)}>
                        {p.key ? "change it" : "use a key"}
                      </TextButton>
                    </>
                  )}
                </>
              )
            }
            controlWidth={200}
            control={
              how?.on ? (
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => signOut(p)} aria-label={`Sign out of ${p.id === "openai" ? "ChatGPT" : "Claude"}`}>
                  Sign out
                </Button>
              ) : waiting === p.id ? (
                <Button size="sm" variant="ghost" onClick={() => setWaiting(null)}>
                  Cancel
                </Button>
              ) : signs ? (
                <Button size="sm" className="w-full" onClick={() => signIn(p)} disabled={waiting !== null || busy !== null}>
                  {p.id === "openai" && <AppMark app={p} className="h-4 w-4 rounded-[4px]" />}
                  {SIGN_IN[p.id]}
                </Button>
              ) : (
                <Button size="sm" className="w-full" aria-expanded={keyFor === p.id} aria-label={`${p.key ? "Change the" : "Use a"} key for ${p.name}`} onClick={() => openKey(p)}>
                  {p.key ? "Change the key" : "Use a key"}
                </Button>
              )
            }
            below={
              <>
            {!how?.on && keyFor === p.id && (
              <form
                className="appear pb-3 pl-11 text-xs"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(p.id, async () => {
                    const { checked } = await change(() => api.saveAiKey(p.id, (values[p.id] ?? "").trim()));
                    return checked ? "Saved." : `Saved, but not checked. ${p.name} didn't answer.`;
                  });
                }}
              >
                <div className="flex gap-2">
                  <input
                    id={`ai-key-${p.id}`}
                    aria-label={`${p.name} key`}
                    type="password"
                    autoFocus
                    autoComplete="off"
                    spellCheck={false}
                    className={fieldClass}
                    placeholder={p.key ? "Paste a new key" : "Paste a key"}
                    value={values[p.id] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [p.id]: e.target.value }))}
                  />
                  <Button type="submit" loading={busy === p.id && Boolean(values[p.id])} disabled={(values[p.id] ?? "").trim().length < 8 || busy !== null}>
                    Save
                  </Button>
                </div>
                <div className="mt-1.5 flex gap-3">
                  <TextButton onClick={() => void openExternal(p.keys_url)} aria-label={`Get a key from ${p.name}`}>
                    Get a key
                  </TextButton>
                  {how?.account && !how.on && (
                    <TextButton disabled={waiting !== null || busy !== null} onClick={() => signIn(p, true)}>
                      Use another account
                    </TextButton>
                  )}
                  {removable && (
                    <TextButton
                      disabled={busy !== null}
                      aria-label={`Remove the ${p.name} key`}
                      onClick={() =>
                        void run(p.id, async () => {
                          if (inFile) await saveKeys({ ANTHROPIC_API_KEY: "" });
                          await change(() => (inFile ? api.ai() : api.removeAiKey(p.id)));
                          return "Removed.";
                        })
                      }
                    >
                      Remove the key
                    </TextButton>
                  )}
                </div>
              </form>
            )}
                <p role="status" className="pl-11 text-xs text-subtle [&:not(:empty)]:pb-2">{note?.id === p.id && note.text}</p>
                <ErrorNote error={error?.id === p.id ? error.error : null} className="mb-2 ml-11" />
              </>
            }
          />
        );
      })}
      {claude && anthropic.signin?.command && (
        <ClaudeSignIn logo={anthropic.logo} command={anthropic.signin.command} check={() => change(() => api.checkClaudeSignIn())} onClose={() => setClaude(false)} />
      )}
      {welcome && (
        <PlanWelcome
          logo={chatgpt.logo}
          onClose={() => {
            localStorage.setItem(WELCOMED, "1");
            setWelcome(false);
          }}
        />
      )}
    </ul>
  );
}

/** Shown once, after the first ChatGPT sign-in, as OpenAI asks of apps that use a plan. */
function PlanWelcome({ logo, onClose }: { logo: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, true);
  useEffect(() => box.current?.querySelector("button")?.focus(), []);
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/45" onClick={onClose} />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="plan-title"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        className="fixed left-1/2 top-24 z-50 flex w-[400px] max-w-[92vw] -translate-x-1/2 flex-col items-start gap-4 rounded-2xl bg-base-2 p-6 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]"
      >
        <AppMark app={{ name: "ChatGPT", logo }} className="h-12 w-12 rounded-xl" />
        <h2 id="plan-title" className="text-lg font-medium text-fg">
          You're using your ChatGPT plan
        </h2>
        <p className="text-sm leading-relaxed text-muted">What FundaOS uses counts toward it. You can see and limit that in ChatGPT's settings.</p>
        <div className="flex gap-2">
          <Button variant="primary" onClick={onClose}>
            Got it
          </Button>
          <Button variant="ghost" onClick={() => void openExternal(USAGE)}>
            Manage usage
          </Button>
        </div>
      </div>
    </>
  );
}

export function AiLoading({ error, retry }: { error: Error | null; retry: () => void }) {
  return error ? <ErrorNote error={error} action={{ label: "Try again", run: retry }} /> : <Skeleton row="entity" count={5} mark label="Loading the AI companies" />;
}
