import { useSyncExternalStore } from "react";
import { api, type InvestorUpdate } from "./api";
import { signedInAs } from "./auth";
import * as cache from "./cache";
import { dismiss, notify } from "./notices";
import { serverName } from "./server";
import { createDrafts } from "./updateDrafts";
import { parseEmails } from "./utils";

type Saved = { updates: InvestorUpdate[] };

/** Puts a row in the list the page and the card on Home share. A new one goes first. */
export function putUpdate(row: InvestorUpdate) {
  const list = cache.peek<Saved>("updates")?.updates;
  if (!list) return; // not loaded yet, so it comes with the rest
  cache.put<Saved>("updates", { updates: list.some((u) => u.id === row.id) ? list.map((u) => (u.id === row.id ? row : u)) : [row, ...list] });
}

export const drafts = createDrafts({
  patch: (id, { subject, body, to }) => api.patchUpdate(id, { subject, body, recipients: parseEmails(to).valid }),
  send: (id) => api.sendUpdate(id),
  onRow: putUpdate,
  refresh: () => void cache.load("updates", () => api.updates(), true).catch(() => undefined),
  place: () => `${serverName()}:${signedInAs()}`,
  tell: (key, notice) => (notice ? notify({ key, ...notice, action: { label: "Open it", to: "/updates" } }) : dismiss(key)),
});

export const useUpdateDraft = (id: number) => useSyncExternalStore(drafts.subscribe, () => drafts.get(id));
