import { saver } from "../workspace/saver";
import { api, type Me } from "./api";
import { OUTBOX_KEY } from "./outbox";
import { deskKey, serverName } from "./server";

/** Puts the sample company back to its first day. With `setup`, it begins at the first question, for a company of your own naming. */
export async function restartDemo(me: Me, setup: boolean) {
  // A reply that was just sent must not go out in the new round.
  for (const key of Object.keys(localStorage)) if (key.startsWith(`${OUTBOX_KEY}${serverName()}`)) localStorage.removeItem(key);
  await api.restartDemo(setup);
  saver.forget(me.id); // a board still being saved would come back
  localStorage.removeItem(deskKey(me.id));
  // Replies that were still being saved belong to the emails that are gone now.
  for (const key of Object.keys(localStorage)) if (key.startsWith(`fundaos.reply|${serverName()}`)) localStorage.removeItem(key);
  window.location.hash = "#/";
  window.location.reload();
}
