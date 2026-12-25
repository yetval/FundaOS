import { place } from "./inbox";
import { OUTBOX_KEY } from "./outbox";

/* What this computer keeps of a company besides the server, for when the founder deletes that. */

const drop = (starts: string[]) => {
  for (const key of Object.keys(localStorage)) if (starts.some((s) => key.startsWith(s))) localStorage.removeItem(key);
};

/** Replies that wait or were being written, and the texts Undo brings back. */
export const forgetRepliesHere = () => drop([`${OUTBOX_KEY}${place()}|`, `fundaos.reply|${place()}|`, `fundaos.replaced|${place()}`]);

/** Sites that were waiting to be deleted. Their numbers go to other sites once the old ones are gone. */
export const forgetSitesHere = () => drop([`fundaos.removed-sites|${place()}`]);

/** Which computer has which fix, and where each began. */
export const forgetFixesHere = () => drop(["fundaos.fixes", "fundaos.claims"]);

/** Everything of this company. */
export function forgetHere() {
  forgetRepliesHere();
  forgetSitesHere();
  forgetFixesHere();
  drop(["fundaos.fixName"]);
}
