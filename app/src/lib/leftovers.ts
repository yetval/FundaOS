/*
 * Something taken off the screen that is only deleted once the time to undo it is up. It's written down first, so a
 * window that closes before that doesn't bring it back. Kept free of the app, so tests can run it.
 */

type Disk = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createLeftovers(name: string, disk: Disk, place: () => string, remove: (id: number) => Promise<unknown>) {
  const key = () => `fundaos.${name}|${place()}`;
  const read = (): number[] => {
    try {
      const kept: unknown = JSON.parse(disk.getItem(key()) ?? "[]");
      return Array.isArray(kept) ? kept.filter((n): n is number => Number.isInteger(n)) : [];
    } catch {
      return [];
    }
  };
  const write = (ids: number[]) => {
    try {
      if (ids.length) disk.setItem(key(), JSON.stringify(ids));
      else disk.removeItem(key());
    } catch {
      // Full, or turned off. It's still deleted in time when the window stays open.
    }
  };
  const drop = (id: number) => write(read().filter((n) => n !== id));
  return {
    ids: read,
    /** Off the screen now, and deleted later. */
    add: (id: number) => write([...new Set([...read(), id])]),
    /** Undone. */
    keep: drop,
    /** Deletes it for good. One that is gone already counts as deleted. */
    async finish(id: number) {
      try {
        await remove(id);
      } catch (e) {
        if ((e as { status?: number }).status !== 404) throw e;
      }
      drop(id);
    },
  };
}
