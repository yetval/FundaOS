import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isOffline } from "./api";
import * as cache from "./cache";
import { useReconnect } from "./online";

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
  const setData = useCallback(
    (value: T) => {
      setError(null);
      cache.put(key, value);
    },
    [key],
  );

  useEffect(() => {
    void run(false);
  }, [run]);

  useReconnect(() => void run(true));

  // With the server away, the last numbers are worth more than an error in their place.
  return { data, setData, error: data !== null && isOffline(error) ? null : error, loading, reload };
}
