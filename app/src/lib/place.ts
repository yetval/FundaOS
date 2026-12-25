import { signedInAs } from "./auth";
import { serverName } from "./server";

/** Which server and account is open. What this computer keeps of one company is kept under this, so it never reaches another. */
export const place = () => `${serverName()}:${signedInAs()}`;
