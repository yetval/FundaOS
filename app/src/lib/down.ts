import { useSyncExternalStore } from "react";
import type { Incident, Issues, Monitor } from "./api";
import * as cache from "./cache.ts";

type Systems = { monitors: Monitor[]; incidents: Incident[] };

/** What is down, from the one answer the top bar, the Systems card and the brief use too. */
export const downFrom = (systems: Pick<Systems, "incidents"> | null): Issues["down"] | null =>
  systems && systems.incidents.filter((i) => !i.resolved_at).map((i) => ({ id: i.id, name: i.monitor ?? "A site", since: i.started_at, cause: i.cause ?? null }));

const onSystems = (fn: () => void) => cache.subscribe("systems", fn);
export const useSystemsNow = () => useSyncExternalStore(onSystems, () => cache.peek<Systems>("systems"));
