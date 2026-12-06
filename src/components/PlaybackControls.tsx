import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Disc3,
  Mic2,
  Pause,
  Play,
  Radio,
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
  autoDjEnabled?: boolean;
  onToggleAutoDj?: () => void;
  placement?: "top" | "bottom";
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
  autoDjEnabled,
  onToggleAutoDj,
  placement = "top",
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
    <div
      className={`${
        placement === "top"
          ? "border-b border-slate-800/90"
          : "border-t border-slate-800/90"
      } bg-slate-900/95 px-3 py-2 backdrop-blur-md xl:px-6 xl:py-2.5`}
    >
      <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-center md:gap-x-3 md:gap-y-1.5 xl:grid-cols-[minmax(0,30%)_minmax(0,1fr)_auto] xl:gap-x-6">
        {/* Left: Now Playing / Intermission / Idle Info */}
        <div className="min-w-0 md:col-start-1 md:row-start-1 xl:row-span-2 xl:self-center">
          {isIntermission && playback.next_item ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-indigo-500/40 bg-indigo-950/40 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-400">
                    {t("player.intermissionTitle")}
                  </span>
                  <span className="text-[11px] font-semibold text-amber-300">
                    {t("player.startingIn", {
                      seconds: playback.intermission_remaining_sec ?? 0,
                    })}
                  </span>
                </div>
                <p className="truncate text-sm font-bold text-white">
                  {playback.next_item.song_title}
                </p>
                <p className="truncate text-xs text-indigo-200">
                  <Mic2 className="mr-1 inline h-3 w-3 text-indigo-300" />
                  {playback.next_item.singer_name}
                  {playback.next_item.song_artist &&
                    ` · ${playback.next_item.song_artist}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void api.startNow()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-md shadow-indigo-600/30 transition-all hover:bg-indigo-500 active:scale-[0.98]"
              >
                <Zap className="h-4 w-4" />
                {t("player.startNow")}
              </button>
            </div>
          ) : playback.current_item ? (
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-400">
                  {t("player.nowPlaying")}
                </span>
                {playback.phase === "playing" && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    {t("player.statusPlaying")}
                  </span>
                )}
                {playback.phase === "paused" && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                    {t("player.statusPaused")}
                  </span>
                )}
                {playback.phase === "loading" && (
                  <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-300 ring-1 ring-indigo-500/30">
                    {t("player.statusLoading")}
                  </span>
                )}
              </div>
              <p className="truncate text-base font-extrabold tracking-tight text-white">
                {playback.current_item.song_title}
              </p>
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-indigo-200">
                  <Mic2 className="h-3.5 w-3.5 text-indigo-300" />
                  {playback.current_item.singer_name}
                </span>
                {playback.current_item.song_artist && (
                  <span className="inline-flex min-w-0 items-center gap-1 truncate text-slate-400">
                    <Disc3 className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    <span className="truncate">
                      {playback.current_item.song_artist}
                    </span>
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-0.5">
              <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                {t("player.nowPlaying")}
              </span>
              <p className="truncate text-sm font-medium text-slate-400">
                {t("player.idle")}
              </p>
            </div>
          )}
        </div>

        {/* Center Row 1: Transport */}
        <div className="flex items-center justify-center gap-1 md:col-start-2 md:row-start-1 xl:gap-2 xl:self-end">
          <button
            type="button"
            onClick={() => commitSeek(0)}
            disabled={!canSeek}
            title={t("player.replay")}
            aria-label={t("player.replay")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/80 text-slate-200 transition-all hover:bg-slate-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 xl:h-9 xl:w-9"
          >
            <SkipBack className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => commitSeek(currentPos - 10)}
            disabled={!canSeek}
            title={t("player.seekBack10")}
            aria-label={t("player.seekBack10")}
            className="inline-flex h-8 w-8 items-center justify-center gap-1 rounded-xl border border-slate-700/80 bg-slate-900 text-xs font-bold text-slate-200 transition-all hover:bg-slate-800 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 xl:h-9 xl:w-auto xl:px-2.5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">{t("player.seekBack10")}</span>
          </button>

          <button
            type="button"
            onClick={() => void api.togglePause()}
            disabled={!canPlayOrPause}
            className="inline-flex h-9 min-w-[84px] items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white shadow-md shadow-indigo-600/30 transition-all hover:bg-indigo-500 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none xl:h-10 xl:min-w-[112px] xl:gap-2 xl:px-4 xl:text-sm"
          >
            {playback.is_paused || !playback.is_playing ? (
              <>
                <Play className="h-4 w-4 fill-current" />
                <span>{t("player.play")}</span>
              </>
            ) : (
              <>
                <Pause className="h-4 w-4 fill-current" />
                <span>{t("player.pause")}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => commitSeek(currentPos + 10)}
            disabled={!canSeek}
            title={t("player.seekForward10")}
            aria-label={t("player.seekForward10")}
            className="inline-flex h-8 w-8 items-center justify-center gap-1 rounded-xl border border-slate-700/80 bg-slate-900 text-xs font-bold text-slate-200 transition-all hover:bg-slate-800 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 xl:h-9 xl:w-auto xl:px-2.5"
          >
            <span className="hidden xl:inline">{t("player.seekForward10")}</span>
            <RotateCw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void api.nextSong()}
            disabled={!canNext}
            title={t("player.next")}
            aria-label={t("player.next")}
            className="inline-flex h-8 w-8 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 text-xs font-bold text-slate-100 transition-all hover:bg-slate-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 xl:h-9 xl:w-auto xl:px-3"
          >
            <SkipForward className="h-4 w-4" />
            <span className="hidden xl:inline">{t("player.next")}</span>
          </button>
        </div>

        {/* Center Row 2 (Full-width below xl): Slim Seek Bar */}
        <div className="flex w-full items-center gap-2.5 md:col-span-3 md:row-start-2 xl:col-span-1 xl:col-start-2 xl:row-start-2 xl:max-w-xl xl:justify-self-center xl:self-start">
          <span className="w-10 shrink-0 text-right font-mono text-[11px] font-medium text-slate-400">
            {formatTime(currentPos)}
          </span>
          <div className="relative flex flex-1 items-center">
            <div className="pointer-events-none absolute inset-x-0 h-1.5 overflow-hidden rounded-full bg-slate-800">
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
              className="relative z-10 h-4 w-full cursor-pointer appearance-none bg-transparent accent-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
            />
          </div>
          <span className="w-10 shrink-0 font-mono text-[11px] font-medium text-slate-400">
            {formatTime(duration)}
          </span>
        </div>

        {/* Right: Key Shift + Auto DJ + Keyboard Shortcuts Hint */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 md:col-start-3 md:row-start-1 md:justify-end xl:row-span-2 xl:gap-2 xl:self-center">
          {enableKeyboardShortcuts && (
            <span
              className="hidden text-[11px] text-slate-500 2xl:inline"
              title={t("player.shortcutsHint")}
            >
              {t("player.shortcutsHint")}
            </span>
          )}
          {onToggleAutoDj !== undefined && (
            <button
              type="button"
              onClick={onToggleAutoDj}
              aria-pressed={autoDjEnabled}
              aria-label={t("player.autoDj")}
              title={t("admin.autoPlayRandomDesc")}
              className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-bold transition-colors xl:h-[46px] xl:px-3 ${
                autoDjEnabled
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                  : "border-slate-700 bg-slate-950/80 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              }`}
            >
              <Radio className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden xl:inline">{t("player.autoDj")}</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold uppercase ${
                  autoDjEnabled
                    ? "bg-emerald-500/25 text-emerald-200"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {autoDjEnabled ? t("player.autoDjOn") : t("player.autoDjOff")}
              </span>
            </button>
          )}
          <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-950/80 p-1 xl:gap-1.5 xl:p-1.5">
            <div className="px-1.5 xl:px-2">
              <p className="hidden text-[10px] font-bold uppercase tracking-wider text-slate-400 xl:block">
                {t("player.keyShift")}
              </p>
              <p className="text-xs font-extrabold leading-tight text-indigo-300 xl:text-sm">
                {formatKeyDisplay(playback.key_shift, t("player.originalKey"))}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void api.setKeyShift({ delta: -1 })}
              disabled={!playback.is_playing || playback.key_shift <= -6}
              className="h-8 min-w-[36px] rounded-lg border border-slate-700 bg-slate-800 px-2 text-xs font-extrabold text-white transition-all hover:bg-slate-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 xl:h-9 xl:min-w-[44px] xl:px-2.5 xl:text-sm"
            >
              {t("player.keyDown")}
            </button>
            <button
              type="button"
              onClick={() => void api.setKeyShift({ key_shift: 0 })}
              disabled={!playback.is_playing || playback.key_shift === 0}
              title={t("player.keyReset")}
              aria-label={t("player.keyReset")}
              className="inline-flex h-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 px-2 text-xs font-semibold text-slate-200 transition-all hover:bg-slate-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 xl:h-9 xl:px-2.5"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void api.setKeyShift({ delta: 1 })}
              disabled={!playback.is_playing || playback.key_shift >= 6}
              className="h-8 min-w-[36px] rounded-lg border border-slate-700 bg-slate-800 px-2 text-xs font-extrabold text-white transition-all hover:bg-slate-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 xl:h-9 xl:min-w-[44px] xl:px-2.5 xl:text-sm"
            >
              {t("player.keyUp")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
