import { useSyncExternalStore } from "react";
import { api, ApiError, type EmailFull } from "./api";
import { sendProblem } from "./drafts";
import { dropDraft, keepEmail, peekEmail, refreshMail, replaced, setAway, takeOut } from "./inbox";
import { dismiss, notify } from "./notices";
import { onBack } from "./online";
import { createOutbox, type Going, type News, type Outgoing } from "./outbox";
import { loadPromises } from "./promiseStore";
import { place } from "./place";
import { beforeQuitting } from "./quit";

/* Sending a reply: held for a few seconds, then sent, and said wherever the founder is by then. */

/** Another reply went out first, from another window or in Gmail. */
class EarlierReply extends Error {}

/** The answer got lost, and the email doesn't have the reply. `sure`: the server says so, and nothing is on its way. */
class NoAnswer extends Error {
  sure: boolean;
  constructor(cause: Error, sure: boolean) {
    super(cause.message, { cause });
    this.sure = sure;
  }
}

const textsOf = (e: EmailFull) => [e.status === "sent" ? e.draft : null, ...(e.follow_ups ?? []).map((f) => f.body)];

async function deliver(o: Outgoing): Promise<void> {
  let out: EmailFull;
  try {
    out = o.promiseId === null ? await api.send(o.email.id, o.text, o.bug) : await api.tell(o.promiseId, o.email.id, o.text);
  } catch (err) {
    // No answer, or "already sent". The email itself says whether a reply went out.
    const lost = err instanceof ApiError && (err.code === "timeout" || err.code === "offline");
    const unsure = lost || (err instanceof ApiError && err.status === 409);
    const now = unsure ? await look(o) : null;
    if (!now) throw lost ? new NoAnswer(err as Error, false) : err;
    const mine = textsOf(now).includes(o.text);
    const other = o.promiseId === null ? now.status === "sent" : now.promise?.id !== o.promiseId;
    if (!mine && !other) throw lost ? new NoAnswer(err as Error, true) : err;
    out = now;
    if (!mine) {
      settle(o, out);
      throw new EarlierReply(`An earlier reply to ${o.name} had already gone out, so this one wasn't sent.`);
    }
  }
  settle(o, out);
  // Before the reply leaves the outbox, so the customer never drops off Home in between.
  await loadPromises(true).catch(() => undefined);
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The email as the server has it, once no reply to it is on its way any more. Null when the server can't say. */
async function look(o: Outgoing): Promise<EmailFull | null> {
  for (let tries = 0; tries < 20; tries++) {
    const now = await api.email(o.email.id).catch(() => null);
    if (!now?.sending) return now;
    await pause(3000);
  }
  return null;
}

/** Replies nobody could say about whether they went out. Asked again once the server is back. */
const unsure = new Map<string, Outgoing>();
onBack(() => {
  for (const [key, o] of unsure) {
    unsure.delete(key);
    void look(o).then((now) => {
      if (!now) return void unsure.set(key, o);
      const went = textsOf(now).includes(o.text);
      if (went) settle(o, now);
      tell(o, went ? { kind: "sent" } : { kind: "failed", error: new NoAnswer(new Error(), true) });
      void loadPromises(true).catch(() => undefined);
    });
  }
});

function settle(o: Outgoing, out: EmailFull) {
  replaced.set(o.key, null);
  dropDraft(o.key);
  dropDraft(o.email.id);
  keepEmail(out);
}

const putBack = new Map<string, () => void>();

function tell(o: Outgoing, news: News) {
  const key = `reply:${o.key}`;
  const link = `/inbox?id=${encodeURIComponent(o.email.id)}`;
  const open = { label: "Open reply", to: `${link}&reply=1` };
  const text = `Sending to ${o.name}`;
  if (news.kind === "held") {
    unsure.delete(o.key);
    if (peekEmail(o.email.id)?.status !== "sent") {
      setAway(o.email.id, true);
      putBack.set(o.key, takeOut(o.email.id));
    }
    return notify({ key, text, tone: "wait", undo: { run: () => void outbox.undo(o.key), to: open.to } });
  }
  if (news.kind === "sending") return notify({ key, text, tone: "wait" });

  setAway(o.email.id, false);
  if (news.kind !== "sent") putBack.get(o.key)?.();
  putBack.delete(o.key);
  refreshMail();
  if (news.kind === "sent") notify({ key, text: o.demo ? "This is the sample company, so nothing was sent." : `Reply sent to ${o.name}`, tone: "good", action: { label: "View", to: link } });
  else if (news.kind === "late") notify({ key, text: `Your reply to ${o.name} didn't go out in time. It's still a draft.`, tone: "bad", action: open });
  else if (news.kind === "lost") notify({ key, text: sendProblem(new ApiError(0, "", "timeout"), o.name), tone: "bad", action: open });
  else if (news.kind === "failed") {
    const { error } = news;
    if (error instanceof EarlierReply) return notify({ key, text: error.message, tone: "bad", action: { label: "View", to: link } });
    if (error instanceof NoAnswer && error.sure) return notify({ key, text: `Your reply to ${o.name} wasn't sent. It's still a draft.`, tone: "bad", action: { label: "Send now", run: () => void outbox.send(o) } });
    if (error instanceof NoAnswer) unsure.set(o.key, o);
    const cause = error instanceof NoAnswer ? (error.cause as Error) : error;
    notify({ key, text: sendProblem(cause, o.name), tone: "bad", action: open });
  } else dismiss(key);
}

/* Each window holds a lock for as long as it is open, so the others can tell when it is gone. */
const me = Math.random().toString(36).slice(2);
const lock = (owner: string) => `fundaos.window.${owner}`;
const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
void locks?.request(lock(me), () => new Promise(() => undefined)).catch(() => undefined);

const outbox = createOutbox({
  deliver,
  wentOut: async (o) => textsOf(await api.email(o.email.id)).includes(o.text),
  tell,
  place,
  storage: localStorage,
  ifGone: locks ? (owner, take) => locks.request(lock(owner), { ifAvailable: true }, (free) => (free ? take() : undefined)).catch(take) : null,
  me,
});

// Quitting would leave these behind until the app is opened again.
const names = (going: Going) => outbox.all().filter((o) => o.going === going).map((o) => o.name);
beforeQuitting(
  { held: () => names("held"), going: () => names("sending"), send: () => outbox.sendNow(), drop: () => outbox.takeBack(), pause: outbox.pause, resume: outbox.resume },
  outbox.subscribe,
);

/** Sends a reply once the time to undo it has passed. False when it is on its way already. */
export const sendReply = outbox.send;

/** Replies the app closed on. */
export const restoreSends = () => outbox.restore();

/** Replies that haven't gone out yet. */
export const useOutgoing = () => useSyncExternalStore(outbox.subscribe, outbox.all);
