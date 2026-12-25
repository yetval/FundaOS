import { saver } from "../workspace/saver";
import { api, type Me } from "./api";
import { forgetRepliesHere, forgetSitesHere } from "./forgetHere";
import { OUTBOX_KEY } from "./outbox";
import { deskKey, serverName } from "./server";

/** The sample company's name, as in api/app/integrations/demo.py. */
const SAMPLE = "Lumen Labs";

/** The company the founder made up in the demo, or null for the sample one. */
export const ownName = (me: Pick<Me, "company_name"> | null) => (me?.company_name && me.company_name !== SAMPLE ? me.company_name : null);

/** Puts the sample company back to its first day. With `setup`, it begins at the first question, for a company of your own naming. */
export async function restartDemo(me: Me, setup: boolean) {
  // A reply that was just sent must not go out in the new round.
  for (const key of Object.keys(localStorage)) if (key.startsWith(`${OUTBOX_KEY}${serverName()}`)) localStorage.removeItem(key);
  await api.restartDemo(setup);
  saver.forget(me.id); // a board still being saved would come back
  localStorage.removeItem(deskKey(me.id));
  // Replies that were still being saved belong to the emails that are gone now.
  for (const key of Object.keys(localStorage)) if (key.startsWith(`fundaos.reply|${serverName()}`)) localStorage.removeItem(key);
  forgetRepliesHere();
  forgetSitesHere();
  window.location.hash = "#/";
  window.location.reload();
}
