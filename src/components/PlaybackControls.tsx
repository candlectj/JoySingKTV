import { useTranslation } from "react-i18next";
import { Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import { api } from "../api/client";
import type { PlaybackSnapshot } from "../api/types";

interface Props {
  playback: PlaybackSnapshot;
  hasQueuedSongs?: boolean;
}

export function formatKeyDisplay(
  keyShift: number,
  originalLabel: string
): string {
  if (keyShift === 0) return originalLabel;
  return keyShift > 0 ? `+${keyShift}` : `${keyShift}`;
}

export function PlaybackControls({ playback, hasQueuedSongs = false }: Props) {
  const { t } = useTranslation();

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
          {t("player.nowPlaying")}
        </h2>
        {playback.current_item ? (
          <div className="mt-1">
            <p className="text-xl font-bold text-white">
              {playback.current_item.song_title}
            </p>
            <p className="text-sm text-slate-400">
              {playback.current_item.song_artist} · {t("player.singer")}:{" "}
              <span className="font-medium text-indigo-300">
                {playback.current_item.singer_name}
              </span>
            </p>
          </div>
        ) : (
          <p className="mt-1 text-slate-300">{t("player.idle")}</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void api.togglePause()}
          disabled={!playback.is_playing && !hasQueuedSongs}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {playback.is_paused || !playback.is_playing ? (
            <>
              <Play className="h-4 w-4" />
              {t("player.play")}
            </>
          ) : (
            <>
              <Pause className="h-4 w-4" />
              {t("player.pause")}
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => void api.nextSong()}
          disabled={!playback.is_playing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <SkipForward className="h-4 w-4" />
          {t("player.next")}
        </button>

        <div className="ml-auto flex items-center gap-1.5">
          <span className="mr-1 text-xs text-slate-400">
            {t("player.keyShift")}:
          </span>
          <button
            type="button"
            onClick={() => void api.setKeyShift({ delta: -1 })}
            disabled={!playback.is_playing || playback.key_shift <= -6}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-semibold hover:bg-slate-700 disabled:opacity-40"
          >
            {t("player.keyDown")}
          </button>
          <span className="min-w-20 text-center text-sm font-semibold text-indigo-300">
            {formatKeyDisplay(playback.key_shift, t("player.originalKey"))}
          </span>
          <button
            type="button"
            onClick={() => void api.setKeyShift({ delta: 1 })}
            disabled={!playback.is_playing || playback.key_shift >= 6}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-semibold hover:bg-slate-700 disabled:opacity-40"
          >
            {t("player.keyUp")}
          </button>
          <button
            type="button"
            onClick={() => void api.setKeyShift({ key_shift: 0 })}
            disabled={!playback.is_playing || playback.key_shift === 0}
            title={t("player.keyReset")}
            className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 disabled:opacity-40"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
