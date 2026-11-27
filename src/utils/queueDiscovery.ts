import type { PlaybackSnapshot, QueueItemView, Song } from "../api/types";

export type DiscoveryMode = "all" | "hot" | "history";

export interface SongQueueStatus {
  isPlaying: boolean;
  queuePositions: number[];
}

/**
 * Maps song_id -> whether it is currently playing and its 1-based positions in the upcoming queue.
 */
export function buildSongQueueStatusMap(
  playback: PlaybackSnapshot,
  queue: QueueItemView[]
): Map<number, SongQueueStatus> {
  const map = new Map<number, SongQueueStatus>();
  const ensure = (songId: number): SongQueueStatus => {
    let entry = map.get(songId);
    if (!entry) {
      entry = { isPlaying: false, queuePositions: [] };
      map.set(songId, entry);
    }
    return entry;
  };

  if (playback.current_item) {
    ensure(playback.current_item.song_id).isPlaying = true;
  }

  const upcoming = queue.filter((item) => item.status === "queued");
  upcoming.forEach((item, idx) => {
    ensure(item.song_id).queuePositions.push(idx + 1);
  });

  return map;
}

/**
 * Estimates wait time in seconds before each queued item starts playing.
 */
export function computeQueueWaitEstimates(
  playback: PlaybackSnapshot,
  queue: QueueItemView[],
  songs: Song[]
): Map<number, number> {
  const songDurationById = new Map<number, number>();
  for (const s of songs) {
    if (s.duration_sec > 0) {
      songDurationById.set(s.id, s.duration_sec);
    }
  }

  let accumulatedSec = 0;
  if (playback.phase === "intermission") {
    accumulatedSec = Math.max(0, playback.intermission_remaining_sec ?? 0);
  } else if (playback.current_item && playback.duration_sec > 0) {
    accumulatedSec = Math.max(0, playback.duration_sec - playback.position_sec);
  }

  const estimates = new Map<number, number>();
  const upcoming = queue.filter((item) => item.status === "queued");
  for (const item of upcoming) {
    estimates.set(item.id, Math.round(accumulatedSec));
    const itemDuration = songDurationById.get(item.song_id) ?? 240;
    accumulatedSec += itemDuration;
  }

  return estimates;
}

export function formatWaitEstimate(
  seconds: number,
  t: (key: string, opts?: Record<string, unknown>) => string
): string {
  if (seconds < 60) {
    return t("queue.waitSoon");
  }
  const mins = Math.max(1, Math.round(seconds / 60));
  return t("queue.waitMins", { mins });
}

export function pickRandomSong(
  pool: Song[],
  excludeSongId?: number | null
): Song | null {
  if (pool.length === 0) return null;
  if (pool.length === 1) return pool[0];
  const candidates =
    excludeSongId != null
      ? pool.filter((s) => s.id !== excludeSongId)
      : pool;
  const list = candidates.length > 0 ? candidates : pool;
  return list[Math.floor(Math.random() * list.length)] ?? null;
}
