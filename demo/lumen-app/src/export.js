import { toCsvLine } from "./csv.js";

export const EXPORT_TIMEOUT_MS = 2000;
const PAGE_SIZE = 500;

export class ExportTimeout extends Error {
  constructor(workspaceId, rows) {
    super(`Export of ${workspaceId} timed out after ${EXPORT_TIMEOUT_MS / 1000}s (${rows} rows written)`);
    this.name = "ExportTimeout";
  }
}

/** Returns a workspace's items as CSV, with the name of each item's owner. */
export async function exportWorkspace(db, workspaceId) {
  const deadline = Date.now() + EXPORT_TIMEOUT_MS;
  let csv = toCsvLine(["id", "title", "status", "owner"]);
  let rows = 0;

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const items = await db.items(workspaceId, { offset, limit: PAGE_SIZE });
    for (const item of items) {
      if (Date.now() > deadline) throw new ExportTimeout(workspaceId, rows);
      const owner = await db.user(item.ownerId);
      csv += toCsvLine([item.id, item.title, item.status, owner.name]);
      rows += 1;
    }
    if (items.length < PAGE_SIZE) return { csv, rows };
  }
}
