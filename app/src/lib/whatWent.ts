/*
 * What may be said about an email that was on its way to Gmail. The server's side, with the same table, is
 * api/app/services/sending.py.
 *
 *   the server's answer to Send       what the server says now     what the app says
 *   it is sent                                                     "Reply sent"
 *   Gmail turned it down                                           "wasn't sent", and why
 *   it went out, saving it failed     "went_out"                   "went out, but FundaOS couldn't write that down", with "Write it down"
 *   Gmail never answered              "unknown"                    "may have been sent. Look in Sent", with "It went out" or "Send again"
 *   none, or an error of its own      "sending"                    still "Sending", and asked again
 *                                     sent, with this text         "Reply sent"
 *                                     sent, with another text      "An earlier reply had already gone out"
 *                                     "unknown" or "went_out"      as above
 *                                     nothing is on its way        "wasn't sent", with "Send now"
 *                                     no answer                    "may have been sent", and asked again later
 *
 * "Nothing is on its way" is only a no from a server that writes down what it is about to send. An older one forgets that
 * when it stops, so there it means that nobody knows. Kept free of the app, so tests can run it.
 */

import type { EmailFull, HomePromise, SendMark } from "./api";
import type { Outgoing } from "./outbox";

export type Went = "sent" | "other" | "going" | "not_saved" | "unknown" | "no";

/** What an error in answer to Send leaves open. "none": it says for sure that this wasn't sent, and why. */
export type Doubt = "none" | "not_saved" | "unknown" | "refused" | "lost";

type Failure = Error & { status?: number; code?: string };

/** The server says that Gmail's answer never came. */
const noAnswer = (error: Failure) => /may or may not have gone out/i.test(error.message);

export function doubtOf(error: Failure): Doubt {
  const { status, code } = error;
  if (code === "sent_not_saved") return "not_saved";
  if (noAnswer(error)) return "unknown";
  if (code === "not_connected" || code === "provider_error") return "none";
  if (status === 409) return "refused"; // another try was first
  // Without a status it isn't about a request.
  return code === "timeout" || code === "offline" || status === 0 || (status ?? 0) >= 500 ? "lost" : "none";
}

/** What the server's mark leaves open. Undefined comes from a server that keeps none. */
export function stateOf(mark: SendMark | null | undefined, going = false): Exclude<Went, "sent" | "other"> {
  if (mark === undefined) return going ? "going" : "unknown";
  if (!mark) return "no";
  return mark.state === "sending" ? "going" : mark.state === "went_out" ? "not_saved" : "unknown";
}

/**
 * What became of a reply, from the email as the server has it now and, for a follow-up, from the list of promises. That
 * list is null when it can't be had.
 */
export function whatWent(now: Pick<EmailFull, "status" | "draft" | "sending" | "send" | "follow_ups">, promises: readonly Pick<HomePromise, "id" | "told_at" | "send">[] | null, o: Pick<Outgoing, "promiseId" | "text">): Went {
  const first = now.status === "sent" ? now.draft : null;
  if (o.promiseId === null) {
    if (first !== null) return first === o.text ? "sent" : "other";
    return stateOf(now.send, now.sending);
  }
  const p = promises?.find((p) => p.id === o.promiseId);
  // Not told, whatever else was sent in this email. The first reply can even say the same.
  if (p && !p.told_at) return stateOf(p.send, now.sending);
  if ([first, ...(now.follow_ups ?? []).map((f) => f.body)].includes(o.text)) return "sent";
  return p ? "other" : now.sending ? "going" : "unknown";
}
