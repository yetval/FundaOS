import { fixes } from "../workspace/fixRecord";
import { api } from "./api";
import { ownClaims } from "./claims";
import { OUTBOX_KEY } from "./outbox";
import { place } from "./place";

/* What this computer keeps of a company besides the server, for when the founder deletes that. */

const drop = (starts: string[]) => {
  for (const key of Object.keys(localStorage)) if (starts.some((s) => key.startsWith(s))) localStorage.removeItem(key);
};

/** Replies that wait or were being written, and the texts Undo brings back. */
export const forgetRepliesHere = () => drop([`${OUTBOX_KEY}${place()}|`, `fundaos.reply|${place()}|`, `fundaos.replaced|${place()}`]);

/** Sites that were waiting to be deleted. Their numbers go to other sites once the old ones are gone. */
export const forgetSitesHere = () => drop([`fundaos.removed-sites|${place()}`]);

/**
 * Gets ready to forget where each fix of this company began and which it has a claim on. The oldest records don't say which
 * company they are of, so this asks whose mail they are about, and has to come before that mail is deleted. What it
 * returns forgets them. One that nobody can say about stays, because it can be another company's.
 */
export async function fixesHere(): Promise<() => void> {
  const old = [...new Set([...fixes.old(), ...ownClaims.old()])];
  const mine = await Promise.all(old.map((id) => api.email(id).then(() => true, () => false)));
  const ids = old.filter((_, i) => mine[i]);
  return () => {
    fixes.forget(ids);
    ownClaims.forget(ids);
  };
}

/** Everything of this company, with what `fixesHere` returned. */
export function forgetHere(forgetFixes: () => void) {
  forgetRepliesHere();
  forgetSitesHere();
  forgetFixes();
  drop(["fundaos.fixName"]);
}
