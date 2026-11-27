import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play, RotateCcw, SkipForward, Zap } from "lucide-react";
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

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function PlaybackControls({ playback, hasQueuedSongs = false }: Props) {
  const { t } = useTranslation();
  const [scrubSec, setScrubSec] = useState<number | null>(null);

  useEffect(() => {
    setScrubSec(null);
  }, [playback.current_item?.id]);

  const duration = Math.max(0, playback.duration_sec);
  const currentPos =
    scrubSec !== null
      ? scrubSec
      : Math.min(Math.max(0, playback.position_sec), duration || playback.position_sec);
  const canSeek = playback.is_playing && duration > 0;
  const progressPct = duration > 0 ? Math.min(100, (currentPos / duration) * 100) : 0;

  const isIntermission = playback.phase === "intermission";

  const commitSeek = (target: number) => {
    setScrubSec(null);
    void api.seek(target);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
              {isIntermission ? t("player.intermissionTitle") : t("player.nowPlaying")}
            </h2>
            {playback.phase === "playing" && (
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                {t("player.statusPlaying")}
              </span>
            )}
            {playback.phase === "paused" && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                {t("player.statusPaused")}
              </span>
            )}
            {playback.phase === "loading" && (
              <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                {t("player.statusLoading")}
              </span>
            )}
          </div>

          {isIntermission && playback.next_item ? (
            <div className="mt-2 rounded-lg border border-indigo-500/40 bg-indigo-950/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold text-white">
                    {playback.next_item.song_title}
                  </p>
                  <p className="truncate text-xs text-slate-300">
                    {playback.next_item.song_artist} · {t("player.singer")}:{" "}
                    <span className="font-medium text-indigo-300">
                      {playback.next_item.singer_name}
                    </span>{" "}
                    ·{" "}
                    {t("player.startingIn", {
                      seconds: playback.intermission_remaining_sec ?? 0,
                    })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void api.startNow()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  <Zap className="h-3.5 w-3.5" />
                  {t("player.startNow")}
                </button>
              </div>
            </div>
          ) : playback.current_item ? (
            <div className="mt-1">
              <p className="truncate text-xl font-bold text-white">
                {playback.current_item.song_title}
              </p>
              <p className="truncate text-sm text-slate-400">
                {playback.current_item.song_artist} · {t("player.singer")}:{" "}
                <span className="font-medium text-indigo-300">
                  {playback.current_item.singer_name}
                </span>
              </p>
            </div>
          ) : (
            <p className="mt-1 text-sm text-slate-300">{t("player.idle")}</p>
          )}
        </div>
      </div>

      {/* Seekable Progress Bar */}
      <div className="space-y-1.5">
        <div className="relative flex items-center">
          <div className="pointer-events-none absolute inset-x-0 h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-indigo-500 transition-[width] duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.5}
            value={canSeek ? currentPos : 0}
            disabled={!canSeek}
            aria-label={t("player.seek")}
            onChange={(e) => setScrubSec(Number(e.target.value))}
            onMouseUp={(e) => commitSeek(Number(e.currentTarget.value))}
            onTouchEnd={(e) => commitSeek(Number(e.currentTarget.value))}
            onKeyUp={(e) => commitSeek(Number(e.currentTarget.value))}
            className="relative z-10 h-4 w-full cursor-pointer appearance-none bg-transparent accent-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
          />
        </div>
        <div className="flex items-center justify-between font-mono text-xs text-slate-400">
          <span>{formatTime(currentPos)}</span>
          <span>{formatTime(duration)}</span>
        </div>
      </div>

      {/* Transport & Key Shift Row */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void api.togglePause()}
          disabled={!playback.is_playing && !hasQueuedSongs && !isIntermission}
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
          disabled={!playback.is_playing && !isIntermission}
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
