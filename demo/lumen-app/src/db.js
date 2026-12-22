import { setTimeout as sleep } from "node:timers/promises";

// In-memory stand-in for the production database. Every query costs a round trip.
const ROUND_TRIP_MS = 2;

const WORKSPACES = {
  "studio-nine": { name: "Studio Nine", rows: 40, members: 4 },
  brightpath: { name: "Brightpath", rows: 6000, members: 85 },
};

const STATUSES = ["open", "in review", "done"];

export class Database {
  queries = 0;

  async #query(run) {
    this.queries += 1;
    await sleep(ROUND_TRIP_MS);
    return run();
  }

  workspace(id) {
    return this.#query(() => (WORKSPACES[id] ? { id, ...WORKSPACES[id] } : null));
  }

  /** One page of a workspace's items, oldest first. */
  items(workspaceId, { offset, limit }) {
    return this.#query(() => {
      const { rows, members } = WORKSPACES[workspaceId];
      const count = Math.max(0, Math.min(limit, rows - offset));
      return Array.from({ length: count }, (_, i) => {
        const n = offset + i + 1;
        return { id: n, title: `Item ${n}`, status: STATUSES[n % 3], ownerId: `${workspaceId}-${(n % members) + 1}` };
      });
    });
  }

  user(id) {
    return this.#query(() => toUser(id));
  }

  usersByIds(ids) {
    return this.#query(() => ids.map(toUser));
  }
}

function toUser(id) {
  const n = id.slice(id.lastIndexOf("-") + 1);
  return { id, name: `Member ${n}` };
}
