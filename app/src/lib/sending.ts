import { useSyncExternalStore } from "react";
import { api, ApiError, type EmailFull } from "./api";
import { NOT_SAVED, sendProblem } from "./drafts";
import { dropDraft, fetchEmail, keepEmail, keepTyped, markOf, peekEmail, refreshMail, replaced, replyIn, replyKey, setAway, takeOut } from "./inbox";
import { dismiss, notify } from "./notices";
import { onBack } from "./online";
import { createOutbox, type Going, type News, type Outgoing } from "./outbox";
import { loadPromises } from "./promiseStore";
import { place } from "./place";
import { beforeQuitting } from "./quit";
import { doubtOf, whatWent, type Doubt, type Went } from "./whatWent";

/* Sending a reply: held for a few seconds, then sent, and said wherever the founder is by then. */

/** How a reply ended that neither went out nor was turned down. The words are in `tell`. */
class Ended extends Error {
  how: Exclude<Went, "sent" | "going"> | "unreachable";
  /** For the outbox, which keeps it until the server can be asked. */
  unsettled: boolean;
  constructor(how: Ended["how"], cause?: unknown) {
    super(how, { cause });
    this.how = how;
    this.unsettled = how === "unreachable";
  }
}

async function deliver(o: Outgoing): Promise<void> {
  let out: EmailFull;
  try {
    out = o.promiseId === null ? await api.send(o.email.id, o.text, o.bug, Boolean(o.again)) : await api.tell(o.promiseId, o.email.id, o.text, Boolean(o.again));
  } catch (err) {
    const doubt = doubtOf(err as Error);
    if (doubt === "none") throw err;
    const now = await look(o, doubt);
    if (!now) throw new Ended(doubt === "not_saved" || doubt === "unknown" ? doubt : "unreachable", err);
    if (now.went === "other") settle(o, now.email);
    if (now.went !== "sent") {
      // Only the server can say no. When it told us more a moment ago, that still holds, and so does its reason.
      if (doubt === "not_saved" || doubt === "unknown") throw new Ended(doubt);
      throw doubt === "refused" && now.went === "no" ? err : new Ended(now.went);
    }
    out = now.email;
  }
  settle(o, out);
  // Before the reply leaves the outbox, so the customer never drops off Home in between.
  await loadPromises(true).catch(() => undefined);
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Looked {
  email: EmailFull;
  went: Exclude<Went, "going">;
}

/** What became of a reply, once none to this email is on its way any more. Null when the server can't say. */
async function look(o: Outgoing, doubt: Doubt = "lost"): Promise<Looked | null> {
  let no = 0;
  for (let tries = 0; tries < 20; tries++) {
    const email = await api.email(o.email.id).catch(() => null);
    if (!email) return null;
    const promises = o.promiseId === null ? null : await api.promises().then((r) => r.promises, () => null);
    const went = whatWent(email, promises, o);
    // A request that got lost can still arrive a moment later, so one look isn't a no.
    if (went !== "going" && (went !== "no" || doubt !== "lost" || ++no > 1)) {
      keepMark(email);
      return { email, went };
    }
    await pause(3000);
  }
  return null;
}

/** An email that is open shows what is known about its reply. */
function keepMark({ id, send, promise }: EmailFull) {
  const kept = peekEmail(id);
  if (!kept) return;
  const same = kept.promise && promise && kept.promise.id === promise.id;
  keepEmail({ ...kept, send, ...(same && { promise: { ...kept.promise!, send: promise.send } }) });
}

/** Replies that the server couldn't be asked about. It is asked again once it is back, and now and then until it answers. */
const unsure = new Map<string, Outgoing>();
const ASK_AGAIN_MS = 20_000;
let asking: ReturnType<typeof setTimeout> | undefined;
function askAgain() {
  clearTimeout(asking);
  for (const [key, o] of unsure) {
    unsure.delete(key);
    void look(o).then((now) => {
      if (outbox.all().some((e) => e.key === key)) return; // sent again meanwhile
      if (!now) return askLater(o);
      outbox.settled(key);
      if (now.went === "sent" || now.went === "other") settle(o, now.email);
      tell(o, now.went === "sent" ? { kind: "sent" } : { kind: "failed", error: new Ended(now.went) });
      void loadPromises(true).catch(() => undefined);
    });
  }
}
function askLater(o: Outgoing) {
  unsure.set(o.key, o);
  clearTimeout(asking);
  asking = setTimeout(askAgain, ASK_AGAIN_MS);
}
onBack(askAgain);

function settle(o: Outgoing, out: EmailFull) {
  replaced.set(o.key, null);
  dropDraft(o.key);
  dropDraft(o.email.id);
  keepEmail(out);
}

/** The founder found it in Sent, or knows from us that it went out. The server writes down what Gmail was given. */
export async function wentOut({ key, email, promiseId }: Pick<Outgoing, "key" | "email" | "promiseId">): Promise<void> {
  await (promiseId === null ? api.wentOut(email.id) : api.toldThem(promiseId));
  replaced.set(key, null);
  dropDraft(key);
  dropDraft(email.id);
  await loadPromises(true).catch(() => undefined); // a customer who reported a bug is on Home from here on
  keepEmail(await fetchEmail(email.id));
  dismiss(`reply:${key}`);
  refreshMail();
}

/** Sends a reply that didn't go out once more, unless the founder changed it since. Then they read it first. */
async function sendAgain(o: Outgoing) {
  const key = `reply:${o.key}`;
  notify({ key, text: `Sending to ${o.name}`, tone: "wait" });
  keepTyped();
  const now = await fetchEmail(o.email.id).catch(() => null);
  if (outbox.all().some((e) => e.key === o.key)) return;
  const answered = now && o.promiseId === null && now.status === "sent";
  if (now && !answered && !markOf(now) && replyKey(now) === o.key && replyIn(now).text === o.text) return void outbox.send(o);
  const link = `/inbox?id=${encodeURIComponent(o.email.id)}`;
  if (answered) return notify({ key, text: `${o.name} has a reply already, so this one wasn't sent.`, tone: "bad", action: { label: "View", to: link } });
  notify({ key, text: now ? `Your reply to ${o.name} was changed since, so it wasn't sent. Read it, then press Send.` : `Your reply to ${o.name} wasn't sent. It's still a draft.`, tone: "bad", action: { label: "Open reply", to: `${link}&reply=1` } });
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
  const sent = () => notify({ key, text: o.demo ? "This is the sample company, so nothing was sent." : `Reply sent to ${o.name}`, tone: "good", action: { label: "View", to: link } });
  if (news.kind === "sent") sent();
  else if (news.kind === "late") notify({ key, text: `Your reply to ${o.name} didn't go out in time. It's still a draft.`, tone: "bad", action: open });
  else if (news.kind === "lost") notify({ key, text: sendProblem(new ApiError(0, "", "timeout"), o.name), tone: "bad", action: open });
  else if (news.kind === "failed") {
    const { error } = news;
    if (!(error instanceof Ended)) return notify({ key, text: sendProblem(error, o.name), tone: "bad", action: open });
    if (error.how === "other") return notify({ key, text: `An earlier reply to ${o.name} had already gone out, so this one wasn't sent.`, tone: "bad", action: { label: "View", to: link } });
    if (error.how === "no") return notify({ key, text: `Your reply to ${o.name} wasn't sent. It's still a draft.`, tone: "bad", action: { label: "Send now", run: () => void sendAgain(o) } });
    if (error.how === "not_saved") {
      const write = () => void wentOut(o).then(sent, () => tell(o, news));
      return notify({ key, text: `Your reply to ${o.name} ${NOT_SAVED}`, tone: "bad", action: { label: "Write it down", run: write } });
    }
    if (error.how === "unreachable") askLater(o);
    const offline = error.cause instanceof ApiError && error.cause.code === "offline";
    notify({ key, text: sendProblem(new ApiError(0, "", offline ? "offline" : "timeout"), o.name), tone: "bad", action: open });
  } else dismiss(key);
}

/* Each window holds a lock for as long as it is open, so the others can tell when it is gone. */
const me = Math.random().toString(36).slice(2);
const lock = (owner: string) => `fundaos.window.${owner}`;
const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
void locks?.request(lock(me), () => new Promise(() => undefined)).catch(() => undefined);

const outbox = createOutbox({
  deliver,
  wentOut: async (o) => {
    const now = await look(o);
    if (!now) {
      setTimeout(() => void outbox.restore(), ASK_AGAIN_MS);
      throw new Error("Nobody can say now");
    }
    if (now.went === "sent" || now.went === "other") settle(o, now.email);
    return now.went === "sent" || { kind: "failed", error: new Ended(now.went) };
  },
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
