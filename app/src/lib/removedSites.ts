import { api } from "./api";
import { signedInAs } from "./auth";
import { createLeftovers } from "./leftovers";
import { serverName } from "./server";

/** Websites the founder stopped watching, until the server has deleted them. */
export const removedSites = createLeftovers("removed-sites", localStorage, () => `${serverName()}:${signedInAs()}`, (id) => api.deleteMonitor(id));
