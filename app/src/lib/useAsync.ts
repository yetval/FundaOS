import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as cache from "./cache";

/** Loads data under a cache key: what was there last time shows at once, then it refreshes. */
export function useAsync<T>(key: string, fn: () => Promise<T>) {
  const data = useSyncExternalStore(
    useCallback((notify) => cache.subscribe(key, notify), [key]),
    () => cache.peek<T>(key),
  );
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const run = useCallback(
    async (fresh: boolean) => {
      setLoading(true);
      try {
        const value = await cache.load(key, () => fnRef.current(), fresh);
        setError(null);
        return value;
      } catch (e) {
        setError(e as Error);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [key],
  );
  const reload = useCallback(() => run(true), [run]);
  const setData = useCallback((value: T) => cache.put(key, value), [key]);

  useEffect(() => {
    void run(false);
  }, [run]);

  return { data, setData, error, loading, reload };
}
