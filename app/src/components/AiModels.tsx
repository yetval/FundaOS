import { useCallback, useEffect, useState } from "react";
import { api, type AiProvider, type AiState, type Tier } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { localServer, saveKeys, usingLocal } from "../lib/server";
import { cn, openExternal } from "../lib/utils";
import { AppMark } from "./AppPicker";
import { Button, ErrorNote, Spinner, fieldClass } from "./ui";

const input = fieldClass;

export const TIERS: { id: Tier; name: string; job: string }[] = [
  { id: "orchestrator", name: "Orchestrator", job: "Answers your questions, and decides what to hand to agents." },
  { id: "agent", name: "Agents", job: "Write drafts, the brief and updates, and work through what the orchestrator gives them." },
  { id: "subagent", name: "Subagents", job: "Small, frequent work: sorting mail, rewording, and looking things up for agents." },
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
  useEffect(() => {
    api.ai().then(keep, setError);
  }, [keep]);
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
  return { state, error, change };
}

type Change = ReturnType<typeof useAi>["change"];

/** Which model does which job. Any mix of companies works. */
export function ModelPicker({ state, change }: { state: AiState; change: Change }) {
  const [models, setModels] = useState<Models>({});
  const [failed, setFailed] = useState<string[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const withKey = state.providers.filter((p) => p.key);
  const keyed = withKey.map((p) => p.id).join();

  useEffect(() => {
    let current = true;
    setFailed([]);
    for (const id of keyed.split(",").filter(Boolean) as AiProvider[]) {
      api.aiModels(id).then(
        (r) => current && setModels((m) => ({ ...m, [id]: r.models })),
        () => current && setFailed((f) => [...f, id]),
      );
    }
    return () => {
      current = false;
    };
  }, [keyed]);

  if (withKey.length === 0) return <p className="text-sm text-muted">Add a key from one or more companies below. Then you can pick a model for each job.</p>;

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
      <div className="divide-y divide-[rgb(var(--border))]">
        {TIERS.map((t) => {
          const now = state.tiers[t.id];
          const company = state.providers.find((p) => p.id === now.provider);
          const value = now.picked ? `${now.provider}|${now.model}` : "";
          return (
            <div key={t.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3 first:pt-0">
              <div className="min-w-52 flex-1">
                <label htmlFor={`tier-${t.id}`} className="text-sm font-medium text-fg">
                  {t.name}
                </label>
                <p className="mt-0.5 text-xs leading-relaxed text-subtle">{t.job}</p>
                {now.missing_key && <p className="mt-1 text-xs text-bad">The model you picked needs a key for {now.missing_key}. Until then, another one does this.</p>}
              </div>
              {company && <AppMark app={company} className="-mr-3" />}
              <select id={`tier-${t.id}`} value={value} onChange={(e) => void pick(t.id, e.target.value)} className={cn(input, "w-72")}>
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
            </div>
          );
        })}
      </div>
      {failed.length > 0 && <p className="mt-2 text-xs text-subtle">The list of models didn't load from {state.providers.filter((p) => failed.includes(p.id)).map((p) => p.name).join(" and ")}.</p>}
      <ErrorNote error={error} className="mt-3" />
    </div>
  );
}

/** One key per company. Each is tried before it is saved, and never shown again. */
export function AiKeys({ state, change, onTyped }: { state: AiState; change: Change; onTyped?: (typed: boolean) => void }) {
  const [values, setValues] = useState<Partial<Record<AiProvider, string>>>({});
  const [busy, setBusy] = useState<AiProvider | null>(null);
  const [note, setNote] = useState<{ id: AiProvider; text: string } | null>(null);
  const [error, setError] = useState<{ id: AiProvider; error: Error } | null>(null);
  const typed = Object.values(values).some((v) => v?.trim());
  useEffect(() => onTyped?.(typed), [typed, onTyped]);

  async function run(id: AiProvider, work: () => Promise<string>) {
    setBusy(id);
    setError(null);
    setNote(null);
    try {
      setNote({ id, text: await work() });
      setValues((v) => ({ ...v, [id]: "" }));
    } catch (e) {
      setError({ id, error: e as Error });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-4">
      {state.providers.map((p) => {
        // A key from before this page existed is in the keys file on this computer, and can be removed there.
        const inFile = p.key === "server" && usingLocal() && p.id === "anthropic" && localServer().keys.includes("ANTHROPIC_API_KEY");
        const removable = p.key === "app" || inFile;
        return (
          <form
            key={p.id}
            className="text-xs text-subtle"
            onSubmit={(e) => {
              e.preventDefault();
              void run(p.id, async () => {
                const { checked } = await change(() => api.saveAiKey(p.id, (values[p.id] ?? "").trim()));
                return checked ? "Saved." : `Saved, but not checked. ${p.name} didn't answer.`;
              });
            }}
          >
            <div className="flex items-center gap-2">
              <AppMark app={p} className="h-5 w-5 rounded-[5px]" />
              <label htmlFor={`ai-key-${p.id}`} className="flex-1">
                {p.name}
              </label>
              {removable && (
                <button
                  type="button"
                  disabled={busy !== null}
                  className="hover:text-fg"
                  aria-label={`Remove the ${p.name} key`}
                  onClick={() =>
                    void run(p.id, async () => {
                      if (inFile) await saveKeys({ ANTHROPIC_API_KEY: "" });
                      await change(() => (inFile ? api.ai() : api.removeAiKey(p.id)));
                      return "Removed.";
                    })
                  }
                >
                  Remove
                </button>
              )}
            </div>
            <div className="mt-1 flex gap-2">
              <input
                id={`ai-key-${p.id}`}
                type="password"
                autoComplete="off"
                spellCheck={false}
                className={input}
                placeholder={p.key === "app" || inFile ? "Saved" : p.key === "server" ? "Set on your server" : "Not set"}
                value={values[p.id] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [p.id]: e.target.value }))}
              />
              <Button type="submit" loading={busy === p.id} disabled={(values[p.id] ?? "").trim().length < 8 || busy !== null}>
                Save
              </Button>
            </div>
            <div className="mt-1 flex gap-2">
              <button type="button" onClick={() => void openExternal(p.keys_url)} className="text-muted underline underline-offset-2 hover:text-fg" aria-label={`Get a key from ${p.name}`}>
                Get one
              </button>
              {p.id === "openrouter" && <span>One key for models from many companies.</span>}
              <span role="status">{note?.id === p.id && note.text}</span>
            </div>
            <ErrorNote error={error?.id === p.id ? error.error : null} className="mt-2" />
          </form>
        );
      })}
    </div>
  );
}

export function AiLoading({ error }: { error: Error | null }) {
  return error ? <ErrorNote error={error} /> : <Spinner />;
}
