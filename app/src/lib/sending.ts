import { useSyncExternalStore } from "react";
import { api, ApiError, type EmailFull } from "./api";
import { sendProblem } from "./drafts";
import { dropDraft, keepEmail, peekEmail, place, refreshMail, setAway, takeOut } from "./inbox";
import { dismiss, notify } from "./notices";
import { createOutbox, type News, type Outgoing } from "./outbox";
import { loadPromises } from "./promiseStore";

/* Sending a reply: held for a few seconds, then sent, and said wherever the founder is by then. */

/** Another reply went out first, from another window or in Gmail. */
class EarlierReply extends Error {}

const textsOf = (e: EmailFull) => [e.status === "sent" ? e.draft : null, ...(e.follow_ups ?? []).map((f) => f.body)];

async function deliver(o: Outgoing): Promise<void> {
  let out: EmailFull;
  try {
    out = o.promiseId === null ? await api.send(o.email.id, o.text, o.bug) : await api.tell(o.promiseId, o.email.id, o.text);
  } catch (err) {
    // No answer, or "already sent". The email itself says whether a reply went out.
    const unsure = err instanceof ApiError && (err.code === "timeout" || err.status === 409);
    const now = unsure ? await api.email(o.email.id).catch(() => null) : null;
    if (!now) throw err;
    const mine = textsOf(now).includes(o.text);
    const other = o.promiseId === null ? now.status === "sent" : now.promise?.id !== o.promiseId;
    if (!mine && !other) throw err;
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

function settle(o: Outgoing, out: EmailFull) {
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
    const earlier = news.error instanceof EarlierReply;
    notify({ key, text: earlier ? news.error.message : sendProblem(news.error, o.name), tone: "bad", action: earlier ? { label: "View", to: link } : open });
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

/** Sends a reply once the time to undo it has passed. False when it is on its way already. */
export const sendReply = outbox.send;

/** Replies the app closed on. */
export const restoreSends = () => outbox.restore();

/** Replies that haven't gone out yet. */
export const useOutgoing = () => useSyncExternalStore(outbox.subscribe, outbox.all);
