import { api } from "../lib/api";
import { signedInAs } from "../lib/auth";
import { serverName } from "../lib/server";
import { mended } from "./mend";
import { createSaver } from "./save";

/** The one saver for the whole app. Home, the inbox and the command bar all read the boards from it. */
export const saver = createSaver((ws, known) => api.saveWorkspace(ws, known), localStorage, () => `${serverName()}:${signedInAs()}`, mended);
