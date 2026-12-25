import { useSyncExternalStore } from "react";
import { api } from "./api";
import { signedInAs } from "./auth";
import * as cache from "./cache";
import { createRaiseEdits } from "./raiseEdits";
import { serverName } from "./server";

/** The page, the card on Home and the update all show what is kept as "raise". */
export const raiseEdits = createRaiseEdits({
  send: (edit) => ("raise" in edit ? api.changeRaise(edit.raise) : api.changeInvestor(edit.investor)),
  onSaved: (raise) => cache.put("raise", raise),
  place: () => `${serverName()}:${signedInAs()}`,
});

export const useRaiseEdits = () => useSyncExternalStore(raiseEdits.subscribe, raiseEdits.get);
