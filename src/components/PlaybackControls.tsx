import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Disc3,
  Mic2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import type { PlaybackSnapshot } from "../api/types";

interface Props {
  playback: PlaybackSnapshot;
  hasQueuedSongs?: boolean;
  enableKeyboardShortcuts?: boolean;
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

export function PlaybackControls({
  playback,
  hasQueuedSongs = false,
  enableKeyboardShortcuts = false,
}: Props) {
  const { t } = useTranslation();
  const [scrubSec, setScrubSec] = useState<number | null>(null);

  useEffect(() => {
    setScrubSec(null);
  }, [playback.current_item?.id]);

  const duration = Math.max(0, playback.duration_sec);
  const currentPos =
    scrubSec !== null
      ? scrubSec
      : Math.min(
          Math.max(0, playback.position_sec),
          duration || playback.position_sec
        );
  const canSeek = playback.is_playing && duration > 0;
  const progressPct =
    duration > 0 ? Math.min(100, (currentPos / duration) * 100) : 0;

  const isIntermission = playback.phase === "intermission";
  const canPlayOrPause =
    playback.is_playing || hasQueuedSongs || isIntermission;
  const canNext = playback.is_playing || isIntermission;

  const commitSeek = (target: number) => {
    setScrubSec(null);
    const clamped =
      duration > 0
        ? Math.min(Math.max(0, target), duration)
        : Math.max(0, target);
    void api.seek(clamped);
  };

  useEffect(() => {
    if (!enableKeyboardShortcuts) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === "Space" && canPlayOrPause) {
        e.preventDefault();
        void api.togglePause();
      } else if (e.code === "ArrowLeft" && canSeek) {
        e.preventDefault();
        void api.seek(Math.max(0, currentPos - 10));
      } else if (e.code === "ArrowRight" && canSeek) {
        e.preventDefault();
        void api.seek(Math.min(duration, currentPos + 10));
      } else if (
        e.code === "ArrowUp" &&
        playback.is_playing &&
        playback.key_shift < 6
      ) {
        e.preventDefault();
        void api.setKeyShift({ delta: 1 });
      } else if (
        e.code === "ArrowDown" &&
        playback.is_playing &&
        playback.key_shift > -6
      ) {
        e.preventDefault();
        void api.setKeyShift({ delta: -1 });
      } else if ((e.key === "n" || e.key === "N") && canNext) {
        e.preventDefault();
        void api.nextSong();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    enableKeyboardShortcuts,
    canPlayOrPause,
    canSeek,
    canNext,
    currentPos,
    duration,
    playback.is_playing,
    playback.key_shift,
  ]);

  return (
    <div className="space-y-5">
      {/* Now Playing / Intermission Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-widest text-indigo-400">
              {isIntermission
                ? t("player.intermissionTitle")
                : t("player.nowPlaying")}
            </span>
            {playback.phase === "playing" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                {t("player.statusPlaying")}
              </span>
            )}
            {playback.phase === "paused" && (
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300 ring-1 ring-amber-500/30">
                {t("player.statusPaused")}
              </span>
            )}
            {playback.phase === "loading" && (
              <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-semibold text-indigo-300 ring-1 ring-indigo-500/30">
                {t("player.statusLoading")}
              </span>
            )}
          </div>

          {isIntermission && playback.next_item ? (
            <div className="rounded-2xl border border-indigo-500/40 bg-indigo-950/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 space-y-1.5">
                  <p className="truncate text-2xl font-extrabold text-white">
                    {playback.next_item.song_title}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/20 px-2.5 py-1 font-semibold text-indigo-200">
                      <Mic2 className="h-3.5 w-3.5 text-indigo-300" />
                      {t("player.singer")}: {playback.next_item.singer_name}
                    </span>
                    {playback.next_item.song_artist && (
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800/80 px-2.5 py-1 text-slate-300">
                        <Disc3 className="h-3.5 w-3.5 text-slate-400" />
                        {t("player.originalArtist")}:{" "}
                        {playback.next_item.song_artist}
                      </span>
                    )}
                    <span className="font-semibold text-amber-300">
                      {t("player.startingIn", {
                        seconds: playback.intermission_remaining_sec ?? 0,
                      })}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void api.startNow()}
                  className="inline-flex min-h-[52px] items-center gap-2 rounded-2xl bg-indigo-600 px-6 py-3 text-base font-bold text-white shadow-lg shadow-indigo-600/30 transition-all hover:bg-indigo-500 active:scale-[0.98]"
                >
                  <Zap className="h-5 w-5" />
                  {t("player.startNow")}
                </button>
              </div>
            </div>
          ) : playback.current_item ? (
            <div className="space-y-2">
              <p className="truncate text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                {playback.current_item.song_title}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/15 px-3 py-1 font-semibold text-indigo-200">
                  <Mic2 className="h-4 w-4 text-indigo-300" />
                  <span>
                    {t("player.singer")}:{" "}
                    <strong className="text-white">
                      {playback.current_item.singer_name}
                    </strong>
                  </span>
                </span>
                {playback.current_item.song_artist && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800/70 px-3 py-1 text-slate-300">
                    <Disc3 className="h-4 w-4 text-slate-400" />
                    <span>
                      {t("player.originalArtist")}:{" "}
                      {playback.current_item.song_artist}
                    </span>
                  </span>
                )}
              </div>
            </div>
          ) : (
            <p className="text-base font-medium text-slate-400">
              {t("player.idle")}
            </p>
          )}
        </div>
      </div>

      {/* Seekable Progress Bar */}
      <div className="space-y-1.5">
        <div className="relative flex items-center">
          <div className="pointer-events-none absolute inset-x-0 h-2.5 overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-400 transition-[width] duration-150"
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
            className="relative z-10 h-5 w-full cursor-pointer appearance-none bg-transparent accent-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
          />
        </div>
        <div className="flex items-center justify-between font-mono text-xs font-medium text-slate-400">
          <span>{formatTime(currentPos)}</span>
          <span>{formatTime(duration)}</span>
        </div>
      </div>

      {/* Large-Button Transport & Key Shift Deck */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        {/* Transport Actions */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void api.togglePause()}
            disabled={!canPlayOrPause}
            className="inline-flex min-h-[58px] min-w-[144px] items-center justify-center gap-2.5 rounded-2xl bg-indigo-600 px-6 py-3 text-lg font-bold text-white shadow-lg shadow-indigo-600/30 transition-all hover:bg-indigo-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
          >
            {playback.is_paused || !playback.is_playing ? (
              <>
                <Play className="h-6 w-6 fill-current" />
                <span>{t("player.play")}</span>
              </>
            ) : (
              <>
                <Pause className="h-6 w-6 fill-current" />
                <span>{t("player.pause")}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void api.nextSong()}
            disabled={!canNext}
            className="inline-flex min-h-[58px] min-w-[136px] items-center justify-center gap-2.5 rounded-2xl border border-slate-700 bg-slate-800 px-5 py-3 text-lg font-bold text-slate-100 transition-all hover:bg-slate-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SkipForward className="h-6 w-6" />
            <span>{t("player.next")}</span>
          </button>

          <button
            type="button"
            onClick={() => commitSeek(0)}
            disabled={!canSeek}
            title={t("player.replay")}
            className="inline-flex min-h-[58px] items-center justify-center gap-2 rounded-2xl border border-slate-700/80 bg-slate-800/80 px-4 py-3 text-sm font-semibold text-slate-200 transition-all hover:bg-slate-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SkipBack className="h-5 w-5" />
            <span>{t("player.replay")}</span>
          </button>

          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => commitSeek(currentPos - 10)}
              disabled={!canSeek}
              className="inline-flex min-h-[58px] items-center justify-center gap-1 rounded-2xl border border-slate-700/80 bg-slate-900 px-4 py-3 text-sm font-bold text-slate-200 transition-all hover:bg-slate-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RotateCcw className="h-4 w-4" />
              <span>{t("player.seekBack10")}</span>
            </button>
            <button
              type="button"
              onClick={() => commitSeek(currentPos + 10)}
              disabled={!canSeek}
              className="inline-flex min-h-[58px] items-center justify-center gap-1 rounded-2xl border border-slate-700/80 bg-slate-900 px-4 py-3 text-sm font-bold text-slate-200 transition-all hover:bg-slate-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span>{t("player.seekForward10")}</span>
              <RotateCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Key Shift Console */}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-2">
          <div className="px-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              {t("player.keyShift")}
            </p>
            <p className="text-base font-extrabold text-indigo-300">
              {formatKeyDisplay(playback.key_shift, t("player.originalKey"))}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void api.setKeyShift({ delta: -1 })}
            disabled={!playback.is_playing || playback.key_shift <= -6}
            className="min-h-[50px] min-w-[64px] rounded-xl border border-slate-700 bg-slate-800 px-4 text-lg font-extrabold text-white transition-all hover:bg-slate-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("player.keyDown")}
          </button>
          <button
            type="button"
            onClick={() => void api.setKeyShift({ key_shift: 0 })}
            disabled={!playback.is_playing || playback.key_shift === 0}
            title={t("player.keyReset")}
            className="inline-flex min-h-[50px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 text-sm font-semibold text-slate-200 transition-all hover:bg-slate-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw className="h-4 w-4" />
            <span>{t("player.keyReset")}</span>
          </button>
          <button
            type="button"
            onClick={() => void api.setKeyShift({ delta: 1 })}
            disabled={!playback.is_playing || playback.key_shift >= 6}
            className="min-h-[50px] min-w-[64px] rounded-xl border border-slate-700 bg-slate-800 px-4 text-lg font-extrabold text-white transition-all hover:bg-slate-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("player.keyUp")}
          </button>
        </div>
      </div>

      {enableKeyboardShortcuts && (
        <p className="text-xs text-slate-500">{t("player.shortcutsHint")}</p>
      )}
    </div>
  );
}
