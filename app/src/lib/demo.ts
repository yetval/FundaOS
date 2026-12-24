import { saver } from "../workspace/saver";
import { api, type Me } from "./api";
import { deskKey } from "./server";

/** Puts the sample company back to its first day. With `setup`, it begins at the first question, for a company of your own naming. */
export async function restartDemo(me: Me, setup: boolean) {
  await api.restartDemo(setup);
  saver.forget(me.id); // a board still being saved would come back
  localStorage.removeItem(deskKey(me.id));
  window.location.hash = "#/";
  window.location.reload();
}
