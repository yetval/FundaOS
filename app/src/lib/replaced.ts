/*
 * The text a new draft or a rewrite took the place of, so Undo is still there after another email was opened, or the
 * app was closed. Kept on this computer until the reply is sent. Kept free of the app, so tests can run it.
 */

export interface Replaced {
  text: string;
  /** Undo was pressed, so this is the newer text, and the button says Redo. */
  undone: boolean;
}

const MOST = 30;

export function createReplaced(storage: Pick<Storage, "getItem" | "setItem">, place: () => string) {
  const at = () => `fundaos.replaced|${place()}`;
  function all(): Record<string, Replaced> {
    try {
      return JSON.parse(storage.getItem(at()) ?? "{}") as Record<string, Replaced>;
    } catch {
      return {};
    }
  }
  function put(next: Record<string, Replaced>) {
    try {
      storage.setItem(at(), JSON.stringify(Object.fromEntries(Object.entries(next).slice(-MOST))));
    } catch {
      /* the disk is full or turned off, and then Undo only lasts while the email is open */
    }
  }
  return {
    get: (key: string): Replaced | null => all()[key] ?? null,
    set(key: string, value: Replaced | null) {
      const { [key]: _, ...rest } = all();
      put(value ? { ...rest, [key]: value } : rest);
    },
  };
}
