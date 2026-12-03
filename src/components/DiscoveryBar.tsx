import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Dices, Flame, History, Music2 } from "lucide-react";
import { api } from "../api/client";
import type { PlayHistoryEntry, Singer, Song } from "../api/types";
import type { DiscoveryMode } from "../utils/queueDiscovery";

export function useSingerHistorySongs(
  singerName: string,
  singers: Singer[],
  songs: Song[],
  refreshTrigger?: number | string | null
): { historySongs: Song[]; loadingHistory: boolean; hasMatchedSinger: boolean } {
  const [entries, setEntries] = useState<PlayHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const matchedSinger = useMemo(() => {
    const trimmed = singerName.trim().toLowerCase();
    if (!trimmed) return null;
    return singers.find((s) => s.name.trim().toLowerCase() === trimmed) ?? null;
  }, [singerName, singers]);

  useEffect(() => {
    if (!matchedSinger) {
      setEntries([]);
      setLoadingHistory(false);
      return;
    }

    let cancelled = false;
    setLoadingHistory(true);
    api
      .getSingerHistory(matchedSinger.id)
      .then((data) => {
        if (!cancelled) setEntries(data);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });

    return () => {
      cancelled = true;
    };
  }, [matchedSinger, refreshTrigger]);

  const historySongs = useMemo(() => {
    if (entries.length === 0) return [];
    const songById = new Map(songs.map((s) => [s.id, s]));
    const seen = new Set<number>();
    const result: Song[] = [];
    for (const entry of entries) {
      if (seen.has(entry.song_id)) continue;
      const song = songById.get(entry.song_id);
      if (song) {
        seen.add(entry.song_id);
        result.push(song);
      }
    }
    return result;
  }, [entries, songs]);

  return {
    historySongs,
    loadingHistory,
    hasMatchedSinger: matchedSinger !== null,
  };
}

export function applyDiscoveryMode(
  filteredSongs: Song[],
  mode: DiscoveryMode,
  historySongs: Song[]
): Song[] {
  if (mode === "all") return filteredSongs;
  if (mode === "hot") {
    const played = filteredSongs.filter((s) => s.play_count > 0);
    const list = played.length > 0 ? [...played] : [...filteredSongs];
    return list.sort((a, b) => {
      if (b.play_count !== a.play_count) return b.play_count - a.play_count;
      return a.title.localeCompare(b.title);
    });
  }
  const allowedIds = new Set(filteredSongs.map((s) => s.id));
  return historySongs.filter((s) => allowedIds.has(s.id));
}

interface DiscoveryBarProps {
  mode: DiscoveryMode;
  onModeChange: (mode: DiscoveryMode) => void;
  onSurpriseMe: () => void;
  canSurprise: boolean;
  size?: "sm" | "md" | "lg";
}

export function DiscoveryBar({
  mode,
  onModeChange,
  onSurpriseMe,
  canSurprise,
  size = "sm",
}: DiscoveryBarProps) {
  const { t } = useTranslation();
  const isLarge = size === "lg";
  const pillBase = isLarge
    ? "inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold transition-colors"
    : size === "md"
    ? "inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-colors"
    : "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors";

  const activeCls = "bg-indigo-600 text-white";
  const inactiveCls =
    "border border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white";

  return (
    <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
      <button
        type="button"
        onClick={() => onModeChange("all")}
        className={`${pillBase} ${mode === "all" ? activeCls : inactiveCls}`}
      >
        <Music2 className={isLarge ? "h-4 w-4" : "h-3.5 w-3.5"} />
        <span>{t("discovery.all")}</span>
      </button>
      <button
        type="button"
        onClick={() => onModeChange("hot")}
        className={`${pillBase} ${mode === "hot" ? activeCls : inactiveCls}`}
      >
        <Flame className={isLarge ? "h-4 w-4" : "h-3.5 w-3.5"} />
        <span>{t("discovery.hot")}</span>
      </button>
      <button
        type="button"
        onClick={() => onModeChange("history")}
        className={`${pillBase} ${mode === "history" ? activeCls : inactiveCls}`}
      >
        <History className={isLarge ? "h-4 w-4" : "h-3.5 w-3.5"} />
        <span>{t("discovery.history")}</span>
      </button>
      <button
        type="button"
        onClick={onSurpriseMe}
        disabled={!canSurprise}
        className={`${pillBase} border border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40`}
      >
        <Dices className={isLarge ? "h-4 w-4" : "h-3.5 w-3.5"} />
        <span>{t("discovery.surpriseMe")}</span>
      </button>
    </div>
  );
}
