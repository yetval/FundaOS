/*
 * What this computer keeps about single emails, such as where a fix for one was started. Each company has its own. Kept
 * free of the app, so tests can run it.
 *
 * Before companies were told apart, all of them were in one place. Those are still read, and one that changes moves to the
 * company whose email it is about. They don't say whose they are, so before a company is forgotten its server is asked.
 */

export function createRecords<T>(name: string, disk: () => Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">, place: () => string) {
  const here = () => `${name}|${place()}`;
  function read(key: string): Record<string, T> {
    try {
      const kept: unknown = JSON.parse(disk().getItem(key) ?? "{}");
      return kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Record<string, T>) : {};
    } catch {
      return {};
    }
  }
  function drop(key: string, ids: string[]) {
    const left = read(key);
    if (!ids.some((id) => id in left)) return;
    for (const id of ids) delete left[id];
    if (Object.keys(left).length) disk().setItem(key, JSON.stringify(left));
    else disk().removeItem(key);
  }
  const all = (): Record<string, T> => ({ ...read(name), ...read(here()) });
  return {
    all,
    get: (id: string): T | null => all()[id] ?? null,
    put(id: string, value: T | null) {
      if (value === null) drop(here(), [id]);
      else disk().setItem(here(), JSON.stringify({ ...read(here()), [id]: value }));
      drop(name, [id]);
    },
    /** Those of every company, with the id of the email each is about. */
    everywhere(): [string, T][] {
      const keys = Array.from({ length: disk().length }, (_, i) => disk().key(i) ?? "");
      return keys.filter((key) => key === name || key.startsWith(`${name}|`)).flatMap((key) => Object.entries(read(key)));
    },
    /** The ones that don't say whose they are. */
    old: () => Object.keys(read(name)),
    /** Forgets this company's, and these old ones that turned out to be its own. */
    forget(old: string[]) {
      disk().removeItem(here());
      drop(name, old);
    },
  };
}
