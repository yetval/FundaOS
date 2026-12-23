import { api } from "./api";
import { signedInAs } from "./auth";
import type { Plan } from "./runway";
import { EMPTY_PLAN } from "./runway";
import { serverName } from "./server";

/* The plan on its way to the server. It lives outside the page, so leaving it while the server is away loses nothing. */

const place = () => `${serverName()}:${signedInAs()}`;

let unsaved: { plan: Plan; place: string } | null = null;
let queue: Promise<unknown> = Promise.resolve();

const waiting = () => (unsaved?.place === place() ? unsaved : null);

export function keepPlan(plan: Plan) {
  unsaved = { plan, place: place() };
}

/** Saves what is waiting. One at a time, so an older version never lands on top of a newer one. True when something was saved. */
export function savePlan(): Promise<boolean> {
  const saving = queue.then(async () => {
    const sending = waiting();
    if (!sending) return false;
    await api.saveRunwayPlan(sending.plan);
    if (unsaved === sending) unsaved = null;
    return true;
  });
  queue = saving.catch(() => undefined);
  return saving;
}

export async function loadPlan(): Promise<Plan> {
  await queue;
  return waiting()?.plan ?? (await api.runwayPlan()).plan ?? EMPTY_PLAN;
}
