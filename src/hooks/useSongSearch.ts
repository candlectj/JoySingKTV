import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { Song } from "../api/types";

/**
 * Returns songs matching `query` via the backend FTS5 + OpenCC `tw2s` search endpoint.
 * When `query` is blank, returns `allSongs` directly without an extra network request.
 */
export function useSongSearch(allSongs: Song[], query: string): Song[] {
  const trimmed = query.trim();
  const [result, setResult] = useState<{ query: string; rows: Song[] } | null>(
    null
  );

  useEffect(() => {
    if (!trimmed) {
      setResult(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .listSongs(trimmed)
        .then((rows) => {
          if (!cancelled) setResult({ query: trimmed, rows });
        })
        .catch(() => {
          if (!cancelled) setResult({ query: trimmed, rows: [] });
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, allSongs]);

  if (!trimmed) return allSongs;
  return result?.query === trimmed ? result.rows : [];
}
