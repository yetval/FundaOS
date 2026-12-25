import { Check, Copy, ExternalLink, ImagePlus, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import AiKeyNote from "../components/AiKeyNote";
import { AppMark } from "../components/AppPicker";
import { Bone, Button, Card, CardTitle, ErrorNote, fieldClass, PageHeader, Spinner } from "../components/ui";
import { api, isOffline, type Accounts, type MediaPage, type Network, type SocialPost } from "../lib/api";
import { useApp } from "../lib/app";
import * as cache from "../lib/cache";
import { useGrow } from "../lib/grow";
import { forInput, goesOut, isPicture, numbers, postLength } from "../lib/media";
import { dismiss, notify } from "../lib/notices";
import { createDesk, heldBack, type Desk, type Draft, type When } from "../lib/posts";
import { deskKey } from "../lib/server";
import { useSignInWait } from "../lib/signin";
import { settingsLink } from "../lib/settings";
import { useAsync } from "../lib/useAsync";
import { cn, openExternal, timeAgo } from "../lib/utils";

const quiet = "text-xs text-subtle hover:text-fg";

/** Everything the company says in public, and what others say about it. */
export default function Media() {
  const page = useAsync("media", () => api.media());
  const m = page.data;
  const linked = m?.buffer.state === "linked";
  const accounts = useAsync(linked ? "media-accounts" : "media-none", () => (linked ? api.mediaAccounts() : Promise.resolve(null)));
  const [reading, setReading] = useState(false);

  async function reload() {
    setReading(true);
    try {
      accounts.setData(await api.mediaAccounts(true));
    } catch {
      await accounts.reload(); // shows what went wrong
    } finally {
      setReading(false);
    }
  }

  if (!m) {
    return (
      <div>
        <PageHeader title="Media" />
        <div className="mx-8">
          {page.error ? (
            <ErrorNote error={isOffline(page.error) ? "Your accounts show up here when the server is back." : page.error} action={{ label: "Try again", run: () => void page.reload() }} className="max-w-xl" />
          ) : (
            <div className="appear-late grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]" aria-busy="true" aria-label="Loading">
              <Bone className="h-64 rounded-2xl" />
              <Bone className="h-64 rounded-2xl" />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="pb-16">
      <PageHeader title="Media" />
      <div className="mx-8 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid gap-4">
          <Composer page={m} accounts={accounts.data ?? null} onPosted={() => void reload()} />
          {linked && <Posts page={m} accounts={accounts.data ?? null} error={accounts.error} onReload={() => void reload()} reading={reading} />}
        </div>
        <div className="grid gap-4">
          <AccountsCard page={m} accounts={accounts.data ?? null} error={accounts.error} reload={page.reload} />
          <Mentions page={m} />
          <Press page={m} />
        </div>
      </div>
    </div>
  );
}

function Heading({ children, side }: { children: React.ReactNode; side?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <CardTitle>{children}</CardTitle>
      {side}
    </div>
  );
}

// ---- Writing and posting ----

const desks = new Map<string, ReturnType<typeof createDesk>>();

/** What this founder is writing. Kept outside the page, so posts on their way are known when it opens again. */
function useDesk(id: string) {
  const key = deskKey(id);
  let desk = desks.get(key);
  if (!desk) desks.set(key, (desk = createDesk(key, localStorage)));
  return [useSyncExternalStore(desk.subscribe, desk.get), desk] as const;
}

/** How many times this page is on screen, to know whether the founder saw what happened. */
let onScreen = 0;

const inAccounts = (n: number) => `${n} ${n === 1 ? "account" : "accounts"}`;

function Composer({ page, accounts, onPosted }: { page: MediaPage; accounts: Accounts | null; onPosted: () => void }) {
  const { me } = useApp();
  const aiOff = me?.server?.ai_enabled === false;
  const [now, desk] = useDesk(me?.id ?? "");
  const { note, picked, drafts, when, at, picture, lostPicture } = now;
  const [writing, setWriting] = useState(false);
  const posting = drafts.some((d) => d.posting);
  useEffect(() => {
    onScreen++;
    dismiss("media-post"); // the page says it itself
    return () => void onScreen--;
  }, []);
  const [error, setError] = useState<Error | null>(null);
  const [, look] = useState(0); // a time that was still to come passes while the page is open
  useEffect(() => {
    if (when !== "at") return;
    const t = window.setInterval(() => look((n) => n + 1), 15_000);
    return () => window.clearInterval(t);
  }, [when]);
  const file = useRef<HTMLInputElement>(null);
  const writes = page.networks.filter((n) => n.writes);
  const byId = useMemo(() => new Map(page.networks.map((n) => [n.id, n])), [page.networks]);
  const channelsOf = (network: string) => (accounts?.channels ?? []).filter((c) => c.network === network && c.ok);

  const change = (patch: Partial<Desk>) => desk.change(patch);
  // The post that was taken away last, with what was typed in it.
  const [gone, setGone] = useState<{ draft: Draft; at: number } | null>(null);
  const goneFrom = gone && !drafts.some((d) => d.network === gone.draft.network) ? byId.get(gone.draft.network)?.name : null;

  async function write(byHand: boolean) {
    setWriting(true);
    setError(null);
    try {
      const posts = byHand ? picked.map((network) => ({ network, text: note, added: [] })) : (await api.writePosts(note, picked)).posts;
      desk.write(posts);
      setGone(null);
    } catch (e) {
      setError(e as Error);
    } finally {
      setWriting(false);
    }
  }

  const ready = drafts.flatMap((d) => {
    const channel = channelsOf(d.network).find((c) => c.id === d.channel) ?? channelsOf(d.network)[0];
    return channel && !d.done ? [{ draft: d, channel: channel.id, why: wrong(byId.get(d.network), d, Boolean(picture)) }] : [];
  });
  // One post that can't go yet doesn't hold up the others. It says itself what it waits for.
  const going = ready.filter((r) => !r.why);
  const waitsFor = new Map(ready.map((r) => [r.draft.network, r.why]));

  const held = heldBack(now);

  async function post() {
    if (heldBack(desk.get())) return look((n) => n + 1);
    const later = when !== "now";
    const done = await desk.post(
      going.map(({ draft, channel }) => ({ network: draft.network, channel })),
      later,
      () =>
        api.publishPosts({
          posts: going.map(({ draft, channel }) => ({ channel, text: draft.text })),
          when,
          ...(when === "at" ? { at: new Date(at).toISOString() } : {}),
          ...(picture ? { picture: { name: picture.name, data: picture.url.slice(picture.url.indexOf(",") + 1) } } : {}),
        }),
    );
    if (!done) return;
    if (done.ok && !page.demo) onPosted();
    if (onScreen) return;
    if (done.failed) notify({ key: "media-post", tone: "bad", text: `${done.failed} of ${done.ok + done.failed} posts may not have gone out`, action: { label: "Look", to: "/media" } });
    else notify({ key: "media-post", tone: "good", text: page.demo ? "This is the sample company, so nothing was posted." : `${later ? "Scheduled" : "Posted"} to ${inAccounts(done.ok)}` });
  }

  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    setError(null);
    if (chosen.size > 10_000_000) return setError(new Error("That picture is over 10 MB. Use a smaller one."));
    if (!isPicture(new Uint8Array(await chosen.slice(0, 12).arrayBuffer().catch(() => new ArrayBuffer(0))))) return setError(new Error("Use a JPG, PNG or WebP picture."));
    const reader = new FileReader();
    reader.onload = () => desk.setPicture({ name: chosen.name, url: String(reader.result) });
    reader.onerror = () => setError(new Error("That picture couldn't be read."));
    reader.readAsDataURL(chosen);
  }

  const toggle = (id: string) => change({ picked: picked.includes(id) ? picked.filter((n) => n !== id) : [...picked, id] });
  const canWrite = note.trim().length >= 3 && picked.length > 0 && !writing && !posting;
  // A post for a network without an account is copied by hand, so it never gets done here.
  const allDone = drafts.some((d) => d.done) && drafts.every((d) => d.done || !channelsOf(d.network).length);

  return (
    <Card className="p-6">
      <Heading>New post</Heading>
      <textarea
        value={note}
        onChange={(e) => change({ note: e.target.value })}
        rows={3}
        maxLength={6000}
        aria-label="What happened"
        placeholder="What happened? A launch, a customer, a lesson."
        className={cn(fieldClass, "resize-y leading-relaxed")}
      />
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Networks">
        {writes.map((n) => (
          <button
            key={n.id}
            type="button"
            aria-pressed={picked.includes(n.id)}
            onClick={() => toggle(n.id)}
            className={cn("flex items-center gap-2 rounded-lg py-1.5 pl-1.5 pr-3 text-sm transition-colors", picked.includes(n.id) ? "bg-base-4 text-fg" : "bg-base-3 text-subtle hover:text-fg")}
          >
            <AppMark app={n} className="h-6 w-6 rounded-md" /> {n.name}
            {picked.includes(n.id) && <Check className="h-3.5 w-3.5 text-muted" aria-hidden />}
          </button>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant={drafts.length ? "secondary" : "primary"} onClick={() => void write(false)} loading={writing} disabled={!canWrite || aiOff}>
          {drafts.length ? "Write again" : "Write the posts"}
        </Button>
        <Button variant="ghost" onClick={() => void write(true)} disabled={!canWrite}>
          Use my words
        </Button>
        {aiOff && (
          <span className="text-xs text-subtle">
            <AiKeyNote what="Written posts" />
          </span>
        )}
        {desk.replaced() && (
          <span role="status" className="text-xs text-subtle">
            Your earlier posts were replaced.{" "}
            <button type="button" onClick={desk.bringBack} className="text-muted underline underline-offset-4 hover:text-fg">
              Undo
            </button>
          </span>
        )}
      </div>

      {gone && goneFrom && (
        <p role="status" className="mt-3 text-xs text-subtle">
          The {goneFrom} post was removed.{" "}
          <button type="button" onClick={() => (change({ drafts: [...drafts.slice(0, gone.at), gone.draft, ...drafts.slice(gone.at)] }), setGone(null))} className="text-muted underline underline-offset-4 hover:text-fg">
            Undo
          </button>
        </p>
      )}

      {drafts.length > 0 && (
        <div className="mt-6 grid gap-3">
          {drafts.map((d) => {
            const network = byId.get(d.network);
            if (!network) return null;
            return <DraftBox key={d.network} network={network} draft={d} channels={channelsOf(d.network)} waitsFor={waitsFor.get(d.network) ?? null} onChange={(patch) => desk.edit(d.network, patch)} onRemove={() => (setGone({ draft: d, at: drafts.indexOf(d) }), change({ drafts: drafts.filter((x) => x.network !== d.network) }))} />;
          })}
          {ready.length > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => (void choose(e.target.files?.[0]), (e.target.value = ""))} />
              {picture ? (
                <span className="flex items-center gap-2 rounded-lg bg-base-3 p-1.5 pr-2">
                  <img src={picture.url} alt="The picture for these posts" className="h-9 w-9 rounded-md object-cover" />
                  <button type="button" onClick={() => desk.setPicture(null)} aria-label="Remove the picture" className="rounded p-1 text-subtle hover:text-fg">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ) : (
                <Button onClick={() => file.current?.click()}>
                  <ImagePlus className="h-4 w-4" /> Add a picture
                </Button>
              )}
              <select value={when} onChange={(e) => change({ when: e.target.value as When, ...(e.target.value === "at" && !at && { at: forInput(new Date(Date.now() + 3_600_000)) }) })} aria-label="When to post" className={cn(fieldClass, "ml-auto w-44")}>
                <option value="now">Right away</option>
                <option value="queue">Next free slot</option>
                <option value="at">At a time</option>
              </select>
              {when === "at" && <input type="datetime-local" value={at} min={forInput(new Date())} onChange={(e) => change({ at: e.target.value })} aria-label="Date and time" className={cn(fieldClass, "w-52")} />}
              <Button variant="primary" onClick={() => void post()} loading={posting} disabled={!going.length || writing || (held !== null && !posting)}>
                {when === "now" ? "Post" : "Schedule"}
                {(posting || going.length > 0) && ` to ${inAccounts(posting ? drafts.filter((d) => d.posting).length : going.length)}`}
              </Button>
              {held && going.length > 0 && !posting && (
                <p role="status" className="basis-full text-right text-xs text-muted">
                  {held}{" "}
                  {lostPicture && (
                    <button type="button" onClick={() => desk.setPicture(null)} className="hit text-fg underline underline-offset-4">
                      Post without it
                    </button>
                  )}
                </p>
              )}
            </div>
          )}
          {!posting && drafts.some((d) => d.done) && (
            <div className="flex items-center gap-3 text-sm text-muted" role="status">
              {page.demo ? "This is the sample company, so nothing was posted." : drafts.some((d) => d.later) ? "Scheduled." : "Posted."}
              {allDone && <Button onClick={desk.clear}>Write another</Button>}
            </div>
          )}
        </div>
      )}
      <ErrorNote error={error} className="mt-3" />
    </Card>
  );
}

/** Why this post can't go out yet, or null. */
function wrong(network: Network | undefined, draft: Draft, hasPicture: boolean): string | null {
  if (!network) return "This network isn't here any more.";
  if (network.picture && !hasPicture) return "Waiting for a picture.";
  if (!draft.text.trim() && !hasPicture) return "Waiting for some words.";
  const over = postLength(network.id, draft.text) - network.limit;
  return over > 0 ? `Waiting to be ${over.toLocaleString("en-US")} ${over === 1 ? "character" : "characters"} shorter.` : null;
}

function DraftBox({ network, draft, channels, waitsFor, onChange, onRemove }: { network: Network; draft: Draft; channels: Accounts["channels"]; waitsFor: string | null; onChange: (patch: Partial<Draft>) => void; onRemove: () => void }) {
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useGrow(box, draft.text);
  const length = postLength(network.id, draft.text);
  const copy = () => navigator.clipboard.writeText(draft.text).then(() => setCopied(true));
  return (
    <div className="rounded-xl bg-base p-3 ring-[rgb(var(--ring))] has-[textarea:focus-visible]:ring-1">
      <div className="mb-2 flex items-center gap-2.5">
        <AppMark app={network} className="h-6 w-6 rounded-md" />
        <span className="text-sm font-medium text-fg">{network.name}</span>
        {channels.length > 1 && !draft.done && !draft.posting ? (
          <select value={draft.channel ?? channels[0].id} onChange={(e) => onChange({ channel: e.target.value })} aria-label={`Which ${network.name} account`} className="rounded-md bg-transparent py-0.5 text-xs text-subtle hover:text-fg">
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : (
          channels[0] && <span className="truncate text-xs text-subtle">{channels[0].name}</span>
        )}
        <span className="ml-auto flex items-center gap-3">
          {draft.done ? (
            <span className="flex items-center gap-1 text-xs text-subtle">
              <Check className="h-3.5 w-3.5" /> Done
            </span>
          ) : draft.posting ? (
            <span className="flex items-center gap-1.5 text-xs text-subtle" role="status">
              <Spinner className="h-3.5 w-3.5" /> On its way
            </span>
          ) : (
            <>
              <span className={cn("tabular text-xs", length > network.limit ? "text-bad" : "text-subtle")}>
                {length.toLocaleString("en-US")} of {network.limit.toLocaleString("en-US")}
              </span>
              <button type="button" onClick={onRemove} aria-label={`Remove the ${network.name} post`} className="text-subtle hover:text-fg">
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </span>
      </div>
      <textarea
        ref={box}
        value={draft.text}
        readOnly={draft.done || draft.posting}
        onChange={(e) => (onChange({ text: e.target.value, error: null }), setCopied(false))}
        aria-label={`${network.name} post`}
        className="block min-h-11 w-full resize-none bg-transparent text-sm leading-relaxed text-fg outline-none [field-sizing:content]"
      />
      {draft.added.length > 0 && !draft.done && <p className="mt-2 text-xs text-accent">Not in your note: {draft.added.join(", ")}. Check it before you post.</p>}
      {draft.error && <p className="mt-2 text-xs text-bad">{draft.error}</p>}
      {draft.repeated && <p className="mt-2 text-xs text-subtle">This had just gone out, so it wasn't posted again.</p>}
      {waitsFor && !draft.posting && <p className="mt-2 text-xs text-muted">{waitsFor}</p>}
      {channels.length === 0 && !draft.done && (
        <div className="mt-2 flex items-center gap-4">
          <button type="button" onClick={() => void copy()} className={cn(quiet, "flex items-center gap-1")}>
            <Copy className="h-3 w-3" /> {copied ? "Copied" : "Copy"}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!network.share) void copy(); // the page can't be opened with the text in it
              void openExternal(network.share ? network.share + encodeURIComponent(draft.text) : network.open!);
            }}
            className={cn(quiet, "flex items-center gap-1")}
          >
            <ExternalLink className="h-3 w-3" /> {network.share ? `Open in ${network.name}` : `Copy and open ${network.name}`}
          </button>
        </div>
      )}
    </div>
  );
}

// ---- What is planned and what went out ----

function Posts({ page, accounts, error, onReload, reading }: { page: MediaPage; accounts: Accounts | null; error: Error | null; onReload: () => void; reading: boolean }) {
  const [tab, setTab] = useState<"sent" | "planned">("sent");
  const byId = new Map(page.networks.map((n) => [n.id, n]));
  const list = accounts?.[tab] ?? [];
  return (
    <Card className="p-6">
      <Heading
        side={
          <button type="button" onClick={onReload} disabled={reading} aria-label="Load the posts again" title="Load again" className="rounded-lg p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
            <RefreshCw className={cn("h-3.5 w-3.5", reading && "animate-spin")} />
          </button>
        }
      >
        <span className="flex gap-1" role="tablist" aria-label="Posts">
          {(["sent", "planned"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn("rounded-lg px-3 py-1.5 font-medium transition-colors", tab === t ? "bg-base-4 text-fg" : "text-subtle hover:text-fg")}>
              {t === "sent" ? "Posted" : "Planned"} {accounts && <span className="tabular font-normal text-subtle">{accounts[t].length}</span>}
            </button>
          ))}
        </span>
      </Heading>
      {error ? (
        <ErrorNote error={error} action={{ label: "Try again", run: onReload }} />
      ) : !accounts ? (
        <Spinner />
      ) : list.length === 0 ? (
        <p className="text-sm text-muted">{tab === "sent" ? "Nothing posted through Buffer yet." : "Nothing planned."}</p>
      ) : (
        <ul className="grid gap-5">
          {list.map((p) => (
            <PostRow key={p.id} post={p} network={byId.get(p.network)} planned={tab === "planned"} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function PostRow({ post, network, planned }: { post: SocialPost; network?: Network; planned: boolean }) {
  const said = numbers(post);
  return (
    <li className="flex gap-3">
      <AppMark app={network ?? { name: post.network, logo: "" }} />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm leading-relaxed text-fg">{post.text || "A picture, without text"}</p>
        <p className={cn("tabular mt-1 text-xs", post.error ? "text-bad" : "text-subtle")}>
          {post.error ?? (planned ? (post.status === "needs_approval" ? "Waiting for approval in Buffer" : goesOut(post.at)) : timeAgo(post.at))}
          {said && ` · ${said}`}
        </p>
      </div>
      {post.link && (
        <button type="button" onClick={() => void openExternal(post.link!)} aria-label={`Open the post on ${network?.name ?? post.network}`} className="self-start rounded-lg p-1.5 text-subtle hover:bg-base-3 hover:text-fg">
          <ExternalLink className="h-3.5 w-3.5" />
        </button>
      )}
    </li>
  );
}

// ---- Accounts ----

function AccountsCard({ page, accounts, error, reload }: { page: MediaPage; accounts: Accounts | null; error: Error | null; reload: () => Promise<unknown> }) {
  const [failed, setFailed] = useState<Error | null>(null);
  const [waiting, setWaiting] = useSignInWait(async () => {
    if ((await api.media()).buffer.state !== "linked") return false;
    cache.clear();
    await reload();
    return true;
  });
  const byId = new Map(page.networks.map((n) => [n.id, n]));

  async function act(work: () => Promise<unknown>) {
    setFailed(null);
    try {
      await work();
    } catch (e) {
      setFailed(e as Error);
    }
  }
  const signIn = () =>
    act(async () => {
      await openExternal((await api.signIn("buffer")).url);
      setWaiting("buffer");
    });
  const unlink = () =>
    act(async () => {
      await api.unlinkApp("buffer");
      cache.clear();
      await reload();
    });

  if (page.buffer.state !== "linked") {
    return (
      <Card className="p-6">
        <Heading>Your accounts</Heading>
        <div className="mb-4 flex flex-wrap gap-1.5">
          {page.networks.map((n) => (
            <AppMark key={n.id} app={n} />
          ))}
        </div>
        <p className="mb-4 text-sm leading-relaxed text-muted">
          {page.buffer.state === "expired" ? "Your Buffer sign-in has ended." : "One Buffer sign-in links all your accounts. It has a free plan."}
        </p>
        {waiting ? (
          <span className="flex items-center gap-2 text-xs text-subtle" role="status">
            <Spinner /> Finish in your browser…
            <button type="button" onClick={() => setWaiting(null)} className="hover:text-fg">
              Cancel
            </button>
          </span>
        ) : (
          <Button onClick={() => void signIn()}>
            <AppMark app={{ name: "Buffer", logo: page.buffer.logo }} className="h-5 w-5 rounded-[5px]" /> Sign in to Buffer
          </Button>
        )}
        <ErrorNote error={failed} className="mt-3" />
      </Card>
    );
  }
  return (
    <Card className="p-6">
      <Heading
        side={
          <span className="flex gap-3">
            <button type="button" onClick={() => void openExternal("https://publish.buffer.com/channels")} className={quiet}>
              Add one
            </button>
            {!page.demo && (
              <button type="button" onClick={() => void unlink()} className={quiet}>
                Unlink
              </button>
            )}
          </span>
        }
      >
        Your accounts
      </Heading>
      {error ? (
        <p className="text-sm text-muted">They didn't load.</p>
      ) : !accounts ? (
        <Spinner />
      ) : accounts.channels.length === 0 ? (
        <p className="text-sm text-muted">No accounts in Buffer yet. Add one there, then reload.</p>
      ) : (
        <ul className="grid gap-3">
          {accounts.channels.map((c) => (
            <li key={c.id} className="flex items-center gap-3">
              <AppMark app={byId.get(c.network) ?? { name: c.network, logo: page.buffer.logo }} />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-fg">{c.name}</div>
                <div className={cn("text-xs", c.ok ? "text-subtle" : "text-accent")}>{c.ok ? (byId.get(c.network)?.name ?? c.network) : "Link it again in Buffer"}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {accounts && accounts.organizations > 1 && <p className="mt-3 text-xs text-subtle">Showing your first Buffer organization.</p>}
      <ErrorNote error={failed} className="mt-3" />
    </Card>
  );
}

// ---- Mentions and press ----

function Mentions({ page }: { page: MediaPage }) {
  const { me } = useApp();
  const [watch, setWatch] = useState(page.watch);
  const [words, setWords] = useState(page.watch ?? me?.company_name ?? "");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  function cancel() {
    setWords(watch ?? "");
    setError(null);
    setEditing(false);
  }
  const found = useAsync(`mentions-${watch ?? ""}`, () => api.mentions());

  async function save(next: string | null) {
    setError(null);
    try {
      setWatch((await api.watchFor(next)).watch);
      setEditing(false);
    } catch (e) {
      setError(e as Error);
    }
  }

  return (
    <Card className="p-6">
      <Heading
        side={
          watch &&
          !editing && (
            <button type="button" onClick={() => setEditing(true)} className={quiet}>
              Change
            </button>
          )
        }
      >
        Mentions
      </Heading>
      {!watch || editing ? (
        <form
          onKeyDown={(e) => e.key === "Escape" && watch && cancel()}
          onSubmit={(e) => {
            e.preventDefault();
            void save(words);
          }}
        >
          <p className="mb-3 text-sm leading-relaxed text-muted">Finds mentions on Hacker News. Only these words are sent to its search.</p>
          <input value={words} onChange={(e) => setWords(e.target.value)} maxLength={80} aria-label="Words to look for" placeholder="Your company's name" className={fieldClass} />
          <div className="mt-3 flex gap-2">
            <Button type="submit" disabled={words.trim().length < 3}>
              Look for this
            </Button>
            {watch && (
              <>
                <Button type="button" variant="ghost" onClick={cancel}>
                  Cancel
                </Button>
                <Button type="button" variant="ghost" className="ml-auto" onClick={() => void save(null)}>
                  Stop looking
                </Button>
              </>
            )}
          </div>
          <ErrorNote error={error} className="mt-3" />
        </form>
      ) : found.error ? (
        <ErrorNote error={found.error} action={{ label: "Try again", run: () => void found.reload() }} />
      ) : !found.data ? (
        <Spinner />
      ) : (
        <>
          {found.data.items.length === 0 ? (
            <p className="text-sm text-muted">Nobody on Hacker News named “{watch}” in the last year.</p>
          ) : (
            <ul className="grid gap-4">
              {found.data.items.slice(0, 6).map((i) => (
                <li key={i.url + i.title}>
                  <button type="button" onClick={() => void openExternal(i.url)} className="block w-full text-left hover:opacity-80">
                    <span className="line-clamp-2 text-sm leading-snug text-fg">{i.title}</span>
                    {i.text && <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted">{i.text}</span>}
                    <span className="mt-1 flex items-center gap-1.5 text-xs text-subtle">
                      {i.logo && <img src={i.logo} alt="" className="h-3.5 w-3.5 rounded-[3px]" />}
                      {i.source} · {timeAgo(i.at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {found.data.more && (
            <button type="button" onClick={() => void openExternal(found.data!.more!)} className={cn(quiet, "mt-4")}>
              Search Google News
            </button>
          )}
        </>
      )}
    </Card>
  );
}

function Press({ page }: { page: MediaPage }) {
  const navigate = useNavigate();
  return (
    <Card className="p-6">
      <Heading>Press in your inbox</Heading>
      {page.press.length === 0 ? (
        page.mail === false ? (
          <>
            <p className="mb-3 text-sm leading-relaxed text-muted">Journalists and podcasts who wrote to you.</p>
            <Button onClick={() => navigate(settingsLink("gmail"))}>Link Gmail</Button>
          </>
        ) : (
          <p className="text-sm leading-relaxed text-muted">No press mail yet.</p>
        )
      ) : (
        <ul className="grid gap-3">
          {page.press.map((p) => (
            <li key={p.email_id}>
              <button type="button" onClick={() => navigate(`/inbox?id=${encodeURIComponent(p.email_id)}`)} className="block w-full text-left hover:opacity-80">
                <span className="block truncate text-sm font-medium text-fg">{p.name}</span>
                <span className="block truncate text-xs text-muted">{p.subject}</span>
                <span className={cn("text-xs", p.answered ? "text-subtle" : "text-accent")}>{p.answered ? "Answered" : "Waiting for you"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
