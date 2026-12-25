import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, isOffline } from "./api";
import * as cache from "./cache";
import { useFresh } from "./fresh";
import { useReconnect } from "./online";

/** Loads data under a cache key: what was there last time shows at once, then it refreshes, unless it is younger than `freshFor`. */
export function useAsync<T>(key: string, fn: () => Promise<T>, freshFor = 0) {
  const data = useSyncExternalStore(
    useCallback((notify) => cache.subscribe(key, notify), [key]),
    () => cache.peek<T>(key),
  );
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(() => !cache.isFresh(key, freshFor));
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
    if (!cache.isFresh(key, freshFor)) void run(false);
  }, [run, key, freshFor]);

  useReconnect(() => void run(true));

  useFresh(key, run, fnRef);

  // A server that stumbled is asked again by itself, a little later each time.
  const tries = useRef(0);
  useEffect(() => {
    if (!(error instanceof ApiError) || error.status < 500) {
      if (!error) tries.current = 0;
      return;
    }
    if (tries.current >= 5) return;
    const timer = window.setTimeout(() => {
      tries.current++;
      void run(true);
    }, 3000 * 2 ** tries.current);
    return () => window.clearTimeout(timer);
  }, [error, run]);

  // With the server away, the last numbers are worth more than an error in their place.
  return { data, setData, error: data !== null && isOffline(error) ? null : error, loading, reload };
}
