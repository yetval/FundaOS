import { Check, Copy, ExternalLink, ImagePlus, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import AiKeyNote from "../components/AiKeyNote";
import { AppMark } from "../components/AppPicker";
import { Columns, Page } from "../components/page";
import { EntityRow, Skeleton } from "../components/rows";
import { areaClass, Button, Card, ErrorNote, fieldClass, IconButton, pickClass, RefreshIcon, Tab, TextButton, Working } from "../components/ui";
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
    const wait = (row: "entity" | "mail", count: number) => !page.error && <Skeleton row={row} count={count} mark label="Loading" />;
    return (
      <Page title="Media">
        <Columns side={<Card title="Your accounts">{wait("mail", 2)}</Card>}>
          <Card title="New post">
            {page.error ? (
              <ErrorNote error={isOffline(page.error) ? "Your accounts show up here when the server is back." : page.error} action={{ label: "Try again", run: () => void page.reload() }} />
            ) : (
              wait("entity", 3)
            )}
          </Card>
        </Columns>
      </Page>
    );
  }

  return (
    <Page
      title="Media"
      actions={
        linked && (
          <Button size="sm" variant="ghost" onClick={() => void openExternal("https://publish.buffer.com/channels")}>
            <Plus className="h-4 w-4" /> Add an account
          </Button>
        )
      }
    >
      <Columns
        side={
          <>
            <AccountsCard page={m} accounts={accounts.data ?? null} error={accounts.error} reload={page.reload} />
            <Mentions page={m} />
          </>
        }
        extra={<Press page={m} />}
      >
        <Composer page={m} accounts={accounts.data ?? null} onPosted={() => void reload()} />
        {linked && <Posts page={m} accounts={accounts.data ?? null} error={accounts.error} onReload={() => void reload()} reading={reading} />}
      </Columns>
    </Page>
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
    <Card title="New post">
      <textarea
        value={note}
        onChange={(e) => change({ note: e.target.value })}
        rows={3}
        maxLength={6000}
        aria-label="What happened"
        placeholder="What happened? A launch, a customer, a lesson."
        className={cn(areaClass, "block resize-y leading-relaxed")}
      />
      <div data-tiles="" className="mt-3 grid grid-cols-4 gap-2" role="group" aria-label="Networks">
        {writes.map((n) => (
          <button
            key={n.id}
            type="button"
            aria-pressed={picked.includes(n.id)}
            onClick={() => toggle(n.id)}
            className={cn("press-fill flex h-7 items-center gap-2 rounded-lg pl-1 pr-2 text-sm transition-colors", pickClass(picked.includes(n.id)), !picked.includes(n.id) && "bg-base-3")}
          >
            <AppMark app={n} className="h-5 w-5 rounded-[5px]" /> <span className="min-w-0 flex-1 truncate text-left">{n.name}</span>
            {picked.includes(n.id) && <Check className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />}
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
            <TextButton onClick={desk.bringBack}>Undo</TextButton>
          </span>
        )}
      </div>

      {gone && goneFrom && (
        <p role="status" className="mt-3 text-xs text-subtle">
          The {goneFrom} post was removed.{" "}
          <TextButton onClick={() => (change({ drafts: [...drafts.slice(0, gone.at), gone.draft, ...drafts.slice(gone.at)] }), setGone(null))}>Undo</TextButton>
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
                  <IconButton label="Remove the picture" onClick={() => desk.setPicture(null)}>
                    <X className="h-3.5 w-3.5" />
                  </IconButton>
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
            <Working>On its way</Working>
          ) : (
            <>
              <span className={cn("tabular text-xs", length > network.limit ? "text-bad" : "text-subtle")}>
                {length.toLocaleString("en-US")} of {network.limit.toLocaleString("en-US")}
              </span>
              <IconButton label={`Remove the ${network.name} post`} onClick={onRemove} className="-my-1.5">
                <X className="h-3.5 w-3.5" />
              </IconButton>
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
          <TextButton quiet onClick={() => void copy()} className="flex items-center gap-1 text-xs">
            <Copy className="h-3 w-3" /> {copied ? "Copied" : "Copy"}
          </TextButton>
          <TextButton
            quiet
            onClick={() => {
              if (!network.share) void copy(); // the page can't be opened with the text in it
              void openExternal(network.share ? network.share + encodeURIComponent(draft.text) : network.open!);
            }}
            className="flex items-center gap-1 text-xs"
          >
            <ExternalLink className="h-3 w-3" /> {network.share ? `Open in ${network.name}` : `Copy and open ${network.name}`}
          </TextButton>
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
    <Card
      title="Posts"
      tabs={(["sent", "planned"] as const).map((t) => (
        <Tab key={t} on={tab === t} count={accounts ? accounts[t].length : null} onClick={() => setTab(t)}>
          {t === "sent" ? "Posted" : "Planned"}
        </Tab>
      ))}
      action={
        <IconButton label="Load the posts again" title="Load again" onClick={onReload} disabled={reading}>
          <RefreshIcon busy={reading} />
        </IconButton>
      }
    >
      {error ? (
        <ErrorNote error={error} action={{ label: "Try again", run: onReload }} />
      ) : !accounts ? (
        <Skeleton row="entity" count={4} mark label="Loading your posts" />
      ) : list.length === 0 ? (
        <p className="text-sm text-muted">{tab === "sent" ? "Nothing posted through Buffer yet." : "Nothing planned."}</p>
      ) : (
        <ul>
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
    <EntityRow
      mark={<AppMark app={network ?? { name: post.network, logo: "" }} />}
      nameWidth="fill"
      name={post.text || "A picture, without text"}
      sub={
        <span className={cn("tabular", post.error && "text-bad")}>
          {post.error ?? (planned ? (post.status === "needs_approval" ? "Waiting for approval in Buffer" : goesOut(post.at)) : timeAgo(post.at))}
          {said && ` · ${said}`}
        </span>
      }
      shy={
        post.link && (
          <IconButton label={`Open the post on ${network?.name ?? post.network}`} onClick={() => void openExternal(post.link!)}>
            <ExternalLink className="h-3.5 w-3.5" />
          </IconButton>
        )
      }
    />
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
      <Card title="Your accounts">
        <div className="mb-4 flex flex-wrap gap-1.5">
          {page.networks.map((n) => (
            <AppMark key={n.id} app={n} className="h-7 w-7" />
          ))}
        </div>
        <p className="mb-4 text-sm leading-relaxed text-muted">
          {page.buffer.state === "expired" ? "Your Buffer sign-in has ended." : "One Buffer sign-in links all your accounts. It has a free plan."}
        </p>
        {waiting ? (
          <div className="flex min-h-8 items-center gap-3">
            <Working>Finish in your browser…</Working>
            <TextButton quiet onClick={() => setWaiting(null)} className="text-xs">
              Cancel
            </TextButton>
          </div>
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
    <Card
      title="Your accounts"
      action={
        !page.demo && (
          <Button size="sm" variant="ghost" onClick={() => void unlink()}>
            Unlink
          </Button>
        )
      }
    >
      {error ? (
        <p className="text-sm text-muted">They didn't load.</p>
      ) : !accounts ? (
        <Skeleton row="entity" count={4} mark label="Loading your accounts" />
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
    <Card
      title="Mentions"
      action={
        watch &&
        !editing && (
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            Change
          </Button>
        )
      }
    >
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
        <Skeleton row="mail" count={2} label="Looking for mentions" />
      ) : (
        <>
          {found.data.items.length === 0 ? (
            <p className="text-sm text-muted">Nobody on Hacker News named “{watch}” in the last year.</p>
          ) : (
            <ul className="grid gap-1">
              {found.data.items.slice(0, 6).map((i) => (
                <li key={i.url + i.title}>
                  <button type="button" onClick={() => void openExternal(i.url)} className="press-fill row-hover -mx-3 block w-[calc(100%+1.5rem)] rounded-[10px] px-3 py-1.5 text-left transition-colors">
                    <span title={i.title} className="line-clamp-2 text-sm text-fg">{i.title}</span>
                    {i.text && <span title={i.text} className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted">{i.text}</span>}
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
            <TextButton onClick={() => void openExternal(found.data!.more!)} className="mt-3 text-xs">
              Search Google News
            </TextButton>
          )}
        </>
      )}
    </Card>
  );
}

function Press({ page }: { page: MediaPage }) {
  const navigate = useNavigate();
  return (
    <Card title="Press in your inbox">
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
        <ul className="grid gap-1">
          {page.press.map((p) => (
            <li key={p.email_id}>
              <button type="button" onClick={() => navigate(`/inbox?id=${encodeURIComponent(p.email_id)}`)} className="press-fill row-hover -mx-3 block w-[calc(100%+1.5rem)] rounded-[10px] px-3 py-1.5 text-left transition-colors">
                <span className="block truncate text-sm font-medium text-fg">{p.name}</span>
                <span title={p.subject ?? undefined} className="block truncate text-xs text-muted">
                  {p.subject}
                </span>
                <span className={cn("text-xs", p.answered ? "text-subtle" : "text-accent")}>{p.answered ? "Answered" : "Waiting for you"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
