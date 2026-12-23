import { useCallback, useEffect, useRef, useState } from "react";
import { api, type EmailSummary } from "../../lib/api";

interface Results {
  query: string;
  emails: EmailSummary[];
  more: boolean;
}

/** Searches while the founder types. The last results stay up until the next ones arrive, and only the newest search counts. */
export function useSearch(text: string) {
  const query = text.trim();
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const newest = useRef(0);

  const run = useCallback(async () => {
    const mine = ++newest.current;
    try {
      const found = await api.searchInbox(query);
      if (mine === newest.current) {
        setResults({ query, ...found });
        setError(null);
      }
    } catch (e) {
      if (mine === newest.current) setError(e as Error);
    }
  }, [query]);

  useEffect(() => {
    if (!query) {
      newest.current++;
      setResults(null);
      setError(null);
      return;
    }
    const t = window.setTimeout(() => void run(), 120);
    return () => window.clearTimeout(t);
  }, [query, run]);

  return { searching: Boolean(query), results: query ? results : null, error, again: run };
}
