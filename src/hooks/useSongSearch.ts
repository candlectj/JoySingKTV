import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { Song } from "../api/types";

/**
 * Returns songs matching `query` via the backend FTS5 + OpenCC `tw2s` search endpoint.
 * When `query` is blank, returns `allSongs` directly without an extra network request.
 */
export function useSongSearch(allSongs: Song[], query: string): Song[] {
  const trimmed = query.trim();
  const [matchedSongs, setMatchedSongs] = useState<Song[] | null>(null);

  useEffect(() => {
    if (!trimmed) {
      setMatchedSongs(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .listSongs(trimmed)
        .then((rows) => {
          if (!cancelled) setMatchedSongs(rows);
        })
        .catch(() => {
          if (!cancelled) setMatchedSongs([]);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, allSongs]);

  return trimmed && matchedSongs !== null ? matchedSongs : allSongs;
}
