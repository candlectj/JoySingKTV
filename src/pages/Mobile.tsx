import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsUp,
  Clock,
  Dices,
  Disc3,
  Download,
  ListMusic,
  Mic2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  SkipForward,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import type {
  DownloadJobView,
  PlaybackSnapshot,
  QueueItemView,
  Singer,
  Song,
} from "../api/types";
import {
  applyDiscoveryMode,
  DiscoveryBar,
  useSingerHistorySongs,
} from "../components/DiscoveryBar";
import { filterSongs } from "../components/LanguageFilter";
import { formatKeyDisplay } from "../components/PlaybackControls";
import { SongSearchEmptyState } from "../components/SongSearchEmptyState";
import { YoutubeDownloader } from "../components/YoutubeDownloader";
import { Assistant } from "./Assistant";
import {
  buildSongQueueStatusMap,
  computeQueueWaitEstimates,
  type DiscoveryMode,
  formatWaitEstimate,
  pickRandomSong,
} from "../utils/queueDiscovery";

interface Props {
  playback: PlaybackSnapshot;
  queue: QueueItemView[];
  songs: Song[];
  singers: Singer[];
  downloads: DownloadJobView[];
  settings: Record<string, string>;
  singerName: string;
  onSelectSinger: (name: string) => void;
}

type MobileTab = "pick" | "queue" | "youtube" | "ai";

const SONGS_PER_PAGE = 10;

export function Mobile({
  playback,
  queue,
  songs,
  singers,
  downloads,
  settings,
  singerName,
  onSelectSinger,
}: Props) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<MobileTab>("pick");
  const [youtubeLaunch, setYoutubeLaunch] = useState<{
    query: string;
    key: number;
  } | null>(null);
  const [search, setSearch] = useState("");
  const [discoveryMode, setDiscoveryMode] = useState<DiscoveryMode>("all");
  const [page, setPage] = useState(1);
  const [surpriseSong, setSurpriseSong] = useState<Song | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "next" | "error";
    text: string;
  } | null>(null);

  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const upcomingQueue = useMemo(
    () => queue.filter((item) => item.status === "queued"),
    [queue]
  );

  const displaySinger = singerName.trim() || t("mobile.guestSinger");
  const normalizedDisplaySinger = displaySinger.trim().toLowerCase();

  const deferredSearch = useDeferredValue(search);

  const filteredSongs = useMemo(
    () => filterSongs(songs, deferredSearch, ""),
    [songs, deferredSearch]
  );

  const { historySongs, loadingHistory, hasMatchedSinger } =
    useSingerHistorySongs(
      displaySinger,
      singers,
      songs,
      playback.current_item?.id ?? null
    );

  const displayedSongs = useMemo(
    () => applyDiscoveryMode(filteredSongs, discoveryMode, historySongs),
    [filteredSongs, discoveryMode, historySongs]
  );

  useEffect(() => {
    setPage(1);
  }, [deferredSearch, discoveryMode]);

  const totalPages = Math.max(
    1,
    Math.ceil(displayedSongs.length / SONGS_PER_PAGE)
  );
  const currentPage = Math.min(page, totalPages);
  const pagedSongs = useMemo(
    () =>
      displayedSongs.slice(
        (currentPage - 1) * SONGS_PER_PAGE,
        currentPage * SONGS_PER_PAGE
      ),
    [displayedSongs, currentPage]
  );

  const goToPage = (nextPage: number) => {
    setPage(Math.max(1, Math.min(totalPages, nextPage)));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const songQueueStatus = useMemo(
    () => buildSongQueueStatusMap(playback, queue),
    [playback, queue]
  );

  const waitEstimates = useMemo(
    () => computeQueueWaitEstimates(playback, queue, songs),
    [playback, queue, songs]
  );

  const showFeedback = (type: "success" | "next" | "error", text: string) => {
    setFeedback({ type, text });
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
    }, 2600);
  };

  const handleQueue = async (song: Song, insertNext: boolean) => {
    try {
      await api.enqueue({
        song_id: song.id,
        singer_name: displaySinger,
        insert_next: insertNext,
      });
      showFeedback(
        insertNext ? "next" : "success",
        t(insertNext ? "mobile.addedNext" : "mobile.added", {
          title: song.title,
        })
      );
    } catch (err) {
      showFeedback(
        "error",
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleSurpriseMe = () => {
    const pool = displayedSongs.length > 0 ? displayedSongs : filteredSongs;
    const picked = pickRandomSong(pool, surpriseSong?.id);
    if (picked) {
      setSurpriseSong(picked);
    }
  };

  const handleNextTap = () => {
    void api.nextSong();
  };

  const isIntermission = playback.phase === "intermission";
  const hasQueuedSongs = upcomingQueue.length > 0;
  const activeDownloadCount = downloads.filter(
    (d) => d.status !== "completed" && d.status !== "failed"
  ).length;

  const isAiTab = activeTab === "ai";
  const showMiniPlayer =
    activeTab !== "queue" &&
    Boolean(playback.current_item || (isIntermission && playback.next_item));

  return (
    <div
      className={
        isAiTab
          ? "relative mx-auto flex h-[calc(100dvh-53px)] max-w-2xl flex-col overflow-hidden pb-[60px]"
          : `mx-auto max-w-2xl px-3 pt-3 ${
              showMiniPlayer ? "pb-36" : "pb-20"
            }`
      }
    >
      {/* Ambient KTV Glow for AI Tab */}
      {isAiTab && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-12 h-56 bg-[radial-gradient(ellipse_at_top,_rgba(99,102,241,0.18),_rgba(139,92,246,0.06)_50%,_transparent_75%)]"
        />
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`${isAiTab ? "mx-3 mt-2" : "mb-3"} flex items-center gap-2.5 rounded-xl border-2 px-3.5 py-2.5 text-sm font-bold shadow-lg ${
            feedback.type === "error"
              ? "border-rose-400 bg-rose-950/90 text-rose-100"
              : feedback.type === "next"
              ? "border-amber-400 bg-amber-950/90 text-amber-100"
              : "border-emerald-400 bg-emerald-950/90 text-emerald-100"
          }`}
        >
          <Check className="h-4 w-4 shrink-0" />
          <span className="truncate">{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: PICK SONG */}
      {activeTab === "pick" && (
        <div className="space-y-2.5">
          {/* Single Search Box */}
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("mobile.searchPlaceholder")}
              aria-label={t("mobile.searchPlaceholder")}
              className="min-h-[42px] w-full rounded-xl border-2 border-slate-600 bg-slate-900 pr-10 pl-10 text-base font-medium text-white placeholder-slate-400 focus:border-indigo-400 focus:outline-none"
            />
            {search.length > 0 && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label={t("mobile.clearSearch")}
                className="absolute top-1/2 right-1.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 active:bg-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Discovery Mode Chips + Surprise Me */}
          <DiscoveryBar
            mode={discoveryMode}
            onModeChange={setDiscoveryMode}
            onSurpriseMe={handleSurpriseMe}
            canSurprise={filteredSongs.length > 0}
            size="md"
          />

          {/* Surprise Me Spotlight Card */}
          {surpriseSong && (
            <section className="rounded-xl border-2 border-amber-400/70 bg-amber-950/25 p-3 shadow-lg">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-amber-300">
                  <Dices className="h-4 w-4" />
                  {t("discovery.luckyPick")}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSurpriseMe}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-200 hover:bg-amber-500/25"
                  >
                    <Dices className="h-3.5 w-3.5" />
                    {t("discovery.reroll")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSurpriseSong(null)}
                    aria-label={t("mobile.close")}
                    className="rounded-lg bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <p className="mt-1.5 truncate text-base font-bold text-white">
                {surpriseSong.title}
              </p>
              <p className="truncate text-xs text-slate-300">
                {surpriseSong.artist}
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleQueue(surpriseSong, false)}
                  className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-sm font-bold text-white hover:bg-indigo-500"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t("queue.addSong")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleQueue(surpriseSong, true)}
                  className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-amber-400/70 bg-amber-500/20 px-3.5 text-sm font-bold text-amber-200 hover:bg-amber-500/30"
                >
                  <Zap className="h-4 w-4" />
                  <span>{t("queue.cutInLine")}</span>
                </button>
              </div>
            </section>
          )}

          {/* Song List (Condensed Single-Row Cards) */}
          {songs.length === 0 ||
          (discoveryMode === "history" && loadingHistory) ||
          displayedSongs.length === 0 ? (
            <SongSearchEmptyState
              totalSongs={songs.length}
              searchQuery={search}
              isHistoryMode={discoveryMode === "history"}
              loadingHistory={loadingHistory}
              hasMatchedSinger={hasMatchedSinger}
              onGoToYoutube={(query) => {
                setYoutubeLaunch({ query, key: Date.now() });
                setActiveTab("youtube");
              }}
              className="rounded-2xl border border-slate-800 bg-slate-900 p-8"
            />
          ) : (
            <>
              <ul className="space-y-1.5">
                {pagedSongs.map((song) => {
                  const status = songQueueStatus.get(song.id);
                  return (
                    <li
                      key={song.id}
                      className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-700/90 bg-slate-900 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-bold text-white">
                            {song.title}
                          </p>
                          {status?.isPlaying && (
                            <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                              {t("queue.badgePlaying")}
                            </span>
                          )}
                          {status && status.queuePositions.length > 0 && (
                            <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                              {t("queue.badgeInQueue", {
                                pos: status.queuePositions[0],
                              })}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-slate-400">
                          {song.artist}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleQueue(song, false)}
                          className="flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white hover:bg-indigo-500 active:bg-indigo-700"
                        >
                          <Plus className="h-3.5 w-3.5 shrink-0" />
                          <span>{t("queue.addSong")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleQueue(song, true)}
                          title={t("queue.cutInLine")}
                          aria-label={t("queue.cutInLine")}
                          className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-amber-400/70 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 active:bg-amber-500/35"
                        >
                          <Zap className="h-3.5 w-3.5 shrink-0" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {totalPages > 1 && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => goToPage(currentPage - 1)}
                    disabled={currentPage <= 1}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-bold text-slate-200 hover:bg-slate-800 active:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span>{t("mobile.prevPage")}</span>
                  </button>
                  <span className="text-xs font-semibold text-slate-300">
                    {t("mobile.pageOf", {
                      page: currentPage,
                      total: totalPages,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => goToPage(currentPage + 1)}
                    disabled={currentPage >= totalPages}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-bold text-slate-200 hover:bg-slate-800 active:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span>{t("mobile.nextPage")}</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: QUEUE & REMOTE (COMBINED) */}
      {activeTab === "queue" && (
        <div className="space-y-5">
          {/* Now Playing / Intermission Card */}
          <section className="rounded-2xl border-2 border-slate-700 bg-slate-900 p-5">
            <p className="text-sm font-bold uppercase tracking-wider text-indigo-300">
              {isIntermission
                ? t("player.intermissionTitle")
                : t("player.nowPlaying")}
            </p>

            {isIntermission && playback.next_item ? (
              <div className="mt-2 space-y-4">
                <div>
                  <p className="text-2xl font-bold text-white">
                    {playback.next_item.song_title}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2.5 py-0.5 font-semibold text-indigo-200">
                      <Mic2 className="h-3.5 w-3.5" />
                      {t("player.singer")}: {playback.next_item.singer_name}
                    </span>
                    {playback.next_item.song_artist && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-0.5 text-slate-300">
                        <Disc3 className="h-3.5 w-3.5" />
                        {playback.next_item.song_artist}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-lg font-semibold text-indigo-300">
                    {t("player.startingIn", {
                      seconds: playback.intermission_remaining_sec ?? 0,
                    })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void api.startNow()}
                  className="flex min-h-[58px] w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 text-xl font-bold text-white hover:bg-indigo-500 active:bg-indigo-700"
                >
                  <Zap className="h-6 w-6" />
                  <span>{t("player.startNow")}</span>
                </button>
              </div>
            ) : playback.current_item ? (
              <div className="mt-2">
                <p className="text-2xl font-bold text-white">
                  {playback.current_item.song_title}
                </p>
                {playback.current_item.song_artist && (
                  <p className="mt-1 flex items-center gap-1.5 text-base text-slate-300">
                    <Disc3 className="h-4 w-4 text-slate-400" />
                    <span>
                      {t("player.originalArtist")}:{" "}
                      {playback.current_item.song_artist}
                    </span>
                  </p>
                )}
                <p className="mt-1.5 flex flex-wrap items-center gap-2 text-base font-medium text-indigo-300">
                  <span className="inline-flex items-center gap-1.5">
                    <Mic2 className="h-4 w-4" />
                    {t("player.singer")}: {playback.current_item.singer_name}
                  </span>
                  <span>·</span>
                  <span>
                    {formatKeyDisplay(
                      playback.key_shift,
                      t("mobile.keyOriginalShort")
                    )}
                  </span>
                </p>
              </div>
            ) : (
              <p className="mt-2 text-lg text-slate-300">{t("player.idle")}</p>
            )}
          </section>

          {/* Primary Transport Buttons */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void api.togglePause()}
              disabled={!playback.is_playing && !hasQueuedSongs && !isIntermission}
              className="flex min-h-[68px] items-center justify-center gap-3 rounded-2xl bg-indigo-600 px-6 text-2xl font-bold text-white hover:bg-indigo-500 active:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {playback.is_paused || !playback.is_playing ? (
                <>
                  <Play className="h-7 w-7" />
                  <span>{t("player.play")}</span>
                </>
              ) : (
                <>
                  <Pause className="h-7 w-7" />
                  <span>{t("player.pause")}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleNextTap}
              disabled={!playback.is_playing && !isIntermission}
              className="flex min-h-[68px] items-center justify-center gap-3 rounded-2xl border-2 border-slate-600 bg-slate-800 px-6 text-2xl font-bold text-white transition-colors hover:bg-slate-700 active:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SkipForward className="h-7 w-7" />
              <span>{t("player.next")}</span>
            </button>
          </div>

          {/* Key Shift Section */}
          <section className="rounded-2xl border-2 border-slate-700 bg-slate-900 p-5">
            <div className="flex items-center justify-between">
              <span className="text-lg font-bold text-slate-200">
                {t("player.keyShift")}
              </span>
              <span className="text-2xl font-bold text-indigo-300">
                {formatKeyDisplay(
                  playback.key_shift,
                  t("mobile.keyOriginalShort")
                )}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => void api.setKeyShift({ delta: -1 })}
                disabled={!playback.is_playing || playback.key_shift <= -6}
                className="flex min-h-[60px] items-center justify-center rounded-2xl border-2 border-slate-600 bg-slate-800 text-2xl font-bold text-white hover:bg-slate-700 active:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t("player.keyDown")}
              </button>

              <button
                type="button"
                onClick={() => void api.setKeyShift({ key_shift: 0 })}
                disabled={!playback.is_playing || playback.key_shift === 0}
                className="flex min-h-[60px] items-center justify-center gap-1.5 rounded-2xl border-2 border-slate-600 bg-slate-800 px-2 text-lg font-bold text-white hover:bg-slate-700 active:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-5 w-5" />
                <span>{t("player.keyReset")}</span>
              </button>

              <button
                type="button"
                onClick={() => void api.setKeyShift({ delta: 1 })}
                disabled={!playback.is_playing || playback.key_shift >= 6}
                className="flex min-h-[60px] items-center justify-center rounded-2xl border-2 border-slate-600 bg-slate-800 text-2xl font-bold text-white hover:bg-slate-700 active:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t("player.keyUp")}
              </button>
            </div>
          </section>

          {/* Interactive Up Next Queue */}
          <section className="space-y-3">
            <h2 className="text-xl font-bold text-white">
              {t("mobile.upNextCount", { count: upcomingQueue.length })}
            </h2>
            {upcomingQueue.length === 0 ? (
              <div className="rounded-2xl border-2 border-slate-800 bg-slate-900 p-8 text-center text-lg text-slate-300">
                {t("mobile.queueEmptyHint")}
              </div>
            ) : (
              <ul className="space-y-3">
                {upcomingQueue.map((item, idx) => {
                  const isMine =
                    normalizedDisplaySinger.length > 0 &&
                    item.singer_name.trim().toLowerCase() ===
                      normalizedDisplaySinger;
                  const waitSec = waitEstimates.get(item.id) ?? 0;

                  return (
                    <li
                      key={item.id}
                      className={`rounded-2xl border-2 p-4 ${
                        isMine
                          ? "border-indigo-500/70 bg-indigo-950/30"
                          : "border-slate-700 bg-slate-900"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-base font-bold text-indigo-300">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-lg font-bold leading-snug text-white">
                              {item.song_title}
                            </p>
                            {isMine && (
                              <span className="rounded-md bg-indigo-500/30 px-2 py-0.5 text-xs font-bold text-indigo-200">
                                {t("queue.mySong")}
                              </span>
                            )}
                          </div>
                          {item.song_artist && (
                            <p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-300">
                              <Disc3 className="h-3.5 w-3.5 text-slate-400" />
                              <span>{item.song_artist}</span>
                            </p>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-indigo-300">
                            <span className="inline-flex items-center gap-1">
                              <Mic2 className="h-3.5 w-3.5" />
                              {item.singer_name} ·{" "}
                              {formatKeyDisplay(
                                item.key_shift,
                                t("mobile.keyOriginalShort")
                              )}
                            </span>
                            <span className="inline-flex items-center gap-1 text-slate-400">
                              <Clock className="h-3.5 w-3.5" />
                              {formatWaitEstimate(waitSec, t)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-800/80 pt-3">
                        <button
                          type="button"
                          onClick={() => void api.moveQueueItem(item.id, "top")}
                          disabled={idx === 0}
                          title={t("queue.cutInLine")}
                          aria-label={t("queue.cutInLine")}
                          className="flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-600 bg-slate-800 px-3 text-xs font-bold text-indigo-300 hover:bg-slate-700 disabled:opacity-35"
                        >
                          <ChevronsUp className="h-4 w-4" />
                          <span>{t("queue.cutInLine")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void api.moveQueueItem(item.id, "up")}
                          disabled={idx === 0}
                          title={t("queue.moveUp")}
                          aria-label={t("queue.moveUp")}
                          className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void api.moveQueueItem(item.id, "down")
                          }
                          disabled={idx === upcomingQueue.length - 1}
                          title={t("queue.moveDown")}
                          aria-label={t("queue.moveDown")}
                          className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void api.removeQueueItem(item.id)}
                          title={t("queue.remove")}
                          aria-label={t("queue.remove")}
                          className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/40 bg-rose-950/40 text-rose-300 hover:bg-rose-900/50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: YOUTUBE DOWNLOAD */}
      {activeTab === "youtube" && (
        <YoutubeDownloader
          songs={songs}
          downloads={downloads}
          settings={settings}
          initialQuery={youtubeLaunch?.query}
          autoSearchKey={youtubeLaunch?.key}
        />
      )}

      {/* TAB 4: AI ASSISTANT */}
      {isAiTab && (
        <div className="relative z-10 flex min-h-0 flex-1 flex-col">
          {/* Compact Top Mini-Player Pill on AI Tab */}
          {showMiniPlayer && (
            <div className="shrink-0 px-3 pt-2">
              <div className="flex items-center justify-between gap-2 rounded-full border border-indigo-400/25 bg-slate-900/75 px-3 py-1.5 shadow-lg shadow-slate-950/50 backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => setActiveTab("queue")}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/30">
                    <Disc3
                      className={`h-3.5 w-3.5 ${
                        playback.is_playing && !playback.is_paused
                          ? "animate-spin"
                          : ""
                      }`}
                    />
                  </span>
                  {isIntermission && playback.next_item ? (
                    <span className="truncate text-xs font-medium text-slate-200">
                      <span className="font-bold text-indigo-300">
                        {t("player.startingIn", {
                          seconds: playback.intermission_remaining_sec ?? 0,
                        })}
                      </span>{" "}
                      · {playback.next_item.song_title}
                    </span>
                  ) : playback.current_item ? (
                    <span className="truncate text-xs font-semibold text-white">
                      {playback.current_item.song_title}
                      <span className="font-normal text-slate-400">
                        {" "}
                        · {playback.current_item.singer_name}
                      </span>
                    </span>
                  ) : null}
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  {isIntermission ? (
                    <button
                      type="button"
                      onClick={() => void api.startNow()}
                      className="flex h-7 items-center gap-1 rounded-full bg-indigo-600 px-2.5 text-[11px] font-bold text-white hover:bg-indigo-500"
                    >
                      <Zap className="h-3 w-3" />
                      <span>{t("player.startNow")}</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void api.togglePause()}
                        aria-label={
                          playback.is_paused
                            ? t("player.play")
                            : t("player.pause")
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600/90 text-white hover:bg-indigo-500"
                      >
                        {playback.is_paused ? (
                          <Play className="h-3.5 w-3.5" />
                        ) : (
                          <Pause className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void api.nextSong()}
                        aria-label={t("player.next")}
                        className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800/90 text-slate-200 hover:bg-slate-700"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="min-h-0 flex-1">
            <Assistant
              embedded
              externalSingerName={singerName}
              onSingerNameChange={onSelectSinger}
              singers={singers}
              downloads={downloads}
              settings={settings}
            />
          </div>
        </div>
      )}

      {/* Persistent Mini-Player Bar (above bottom nav, hidden on AI tab where top pill is shown) */}
      {!isAiTab && showMiniPlayer && (
        <div className="fixed inset-x-0 bottom-[64px] z-40 px-3">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 rounded-2xl border border-indigo-500/50 bg-slate-900/95 px-3 py-2 shadow-xl backdrop-blur">
            <button
              type="button"
              onClick={() => setActiveTab("queue")}
              className="min-w-0 flex-1 text-left"
            >
              {isIntermission && playback.next_item ? (
                <>
                  <p className="truncate text-xs font-bold uppercase tracking-wider text-indigo-300">
                    {t("player.startingIn", {
                      seconds: playback.intermission_remaining_sec ?? 0,
                    })}
                  </p>
                  <p className="truncate text-sm font-bold text-white">
                    {playback.next_item.song_title} ·{" "}
                    <span className="font-normal text-slate-300">
                      {playback.next_item.singer_name}
                    </span>
                  </p>
                </>
              ) : playback.current_item ? (
                <>
                  <p className="truncate text-sm font-bold text-white">
                    {playback.current_item.song_title}
                  </p>
                  <p className="truncate text-xs text-indigo-300">
                    {playback.current_item.singer_name}
                  </p>
                </>
              ) : null}
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              {isIntermission ? (
                <button
                  type="button"
                  onClick={() => void api.startNow()}
                  className="flex h-10 items-center gap-1 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white hover:bg-indigo-500"
                >
                  <Zap className="h-4 w-4" />
                  <span>{t("player.startNow")}</span>
                </button>
              ) : (
                <>
                  <div className="flex items-center rounded-xl border border-slate-700 bg-slate-800/90">
                    <button
                      type="button"
                      onClick={() => void api.setKeyShift({ delta: -1 })}
                      disabled={!playback.is_playing || playback.key_shift <= -6}
                      aria-label={t("player.keyDown")}
                      className="flex h-9 w-8 items-center justify-center rounded-l-xl text-sm font-bold text-slate-200 hover:bg-slate-700 active:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      -
                    </button>
                    <span className="min-w-[24px] text-center font-mono text-xs font-bold text-indigo-300">
                      {playback.key_shift > 0
                        ? `+${playback.key_shift}`
                        : playback.key_shift}
                    </span>
                    <button
                      type="button"
                      onClick={() => void api.setKeyShift({ delta: 1 })}
                      disabled={!playback.is_playing || playback.key_shift >= 6}
                      aria-label={t("player.keyUp")}
                      className="flex h-9 w-8 items-center justify-center rounded-r-xl text-sm font-bold text-slate-200 hover:bg-slate-700 active:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void api.togglePause()}
                    aria-label={
                      playback.is_paused ? t("player.play") : t("player.pause")
                    }
                    className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white hover:bg-indigo-500"
                  >
                    {playback.is_paused ? (
                      <Play className="h-4 w-4" />
                    ) : (
                      <Pause className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void api.nextSong()}
                    aria-label={t("player.next")}
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-600 bg-slate-800 text-white hover:bg-slate-700"
                  >
                    <SkipForward className="h-4 w-4" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fixed Bottom Tab Bar */}
      <nav
        aria-label={t("nav.mobile")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-700 bg-slate-900/95 backdrop-blur"
      >
        <div className="mx-auto grid max-w-2xl grid-cols-4 gap-1 p-1.5">
          <button
            type="button"
            onClick={() => setActiveTab("pick")}
            className={`flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1 text-[11px] font-bold transition-colors ${
              activeTab === "pick"
                ? "bg-indigo-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Search className="h-4 w-4" />
            <span className="truncate">{t("mobile.tabPick")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("queue")}
            className={`relative flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1 text-[11px] font-bold transition-colors ${
              activeTab === "queue"
                ? "bg-indigo-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <div className="relative">
              <ListMusic className="h-4 w-4" />
              {upcomingQueue.length > 0 && (
                <span className="absolute -top-1.5 -right-3 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-extrabold text-slate-950">
                  {upcomingQueue.length}
                </span>
              )}
            </div>
            <span className="truncate">{t("mobile.tabQueueRemote")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("youtube")}
            className={`relative flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1 text-[11px] font-bold transition-colors ${
              activeTab === "youtube"
                ? "bg-indigo-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <div className="relative">
              <Download className="h-4 w-4" />
              {activeDownloadCount > 0 && (
                <span className="absolute -top-1.5 -right-3 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-indigo-400 px-1 text-[10px] font-extrabold text-slate-950">
                  {activeDownloadCount}
                </span>
              )}
            </div>
            <span className="truncate">{t("mobile.tabYoutube")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("ai")}
            className={`flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1 text-[11px] font-bold transition-colors ${
              activeTab === "ai"
                ? "bg-indigo-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Sparkles className="h-4 w-4" />
            <span className="truncate">{t("mobile.tabAi")}</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
