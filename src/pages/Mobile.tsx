import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  Download,
  ListMusic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  SkipForward,
  User,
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
  collectAvailableLanguages,
  filterSongs,
  getLanguageLabel,
  LanguageFilterPills,
} from "../components/LanguageFilter";
import { formatKeyDisplay } from "../components/PlaybackControls";
import { YoutubeDownloader } from "../components/YoutubeDownloader";

interface Props {
  playback: PlaybackSnapshot;
  queue: QueueItemView[];
  songs: Song[];
  singers: Singer[];
  downloads: DownloadJobView[];
  settings: Record<string, string>;
}

type MobileTab = "pick" | "queue" | "youtube";

const SINGER_STORAGE_KEY = "project-ktv-singer";

export function Mobile({
  playback,
  queue,
  songs,
  singers,
  downloads,
  settings,
}: Props) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<MobileTab>("pick");
  const [singerName, setSingerName] = useState(
    () => window.localStorage.getItem(SINGER_STORAGE_KEY) ?? ""
  );
  const [singerModalOpen, setSingerModalOpen] = useState(false);
  const [newSingerInput, setNewSingerInput] = useState("");
  const [search, setSearch] = useState("");
  const [languageFilter, setLanguageFilter] = useState("");
  const [feedback, setFeedback] = useState<{
    type: "success" | "next" | "error";
    text: string;
  } | null>(null);
  const [confirmNext, setConfirmNext] = useState(false);

  const feedbackTimerRef = useRef<number | null>(null);
  const confirmNextTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
      if (confirmNextTimerRef.current) window.clearTimeout(confirmNextTimerRef.current);
    };
  }, []);

  const upcomingQueue = useMemo(
    () => queue.filter((item) => item.status === "queued"),
    [queue]
  );

  const displaySinger = singerName.trim() || t("mobile.guestSinger");

  const availableLanguages = useMemo(
    () => collectAvailableLanguages(songs),
    [songs]
  );

  const filteredSongs = useMemo(
    () => filterSongs(songs, search, languageFilter),
    [songs, search, languageFilter]
  );

  const showFeedback = (type: "success" | "next" | "error", text: string) => {
    setFeedback({ type, text });
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
    }, 2600);
  };

  const selectSinger = (name: string) => {
    const trimmed = name.trim();
    setSingerName(trimmed);
    if (trimmed) {
      window.localStorage.setItem(SINGER_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(SINGER_STORAGE_KEY);
    }
    setNewSingerInput("");
    setSingerModalOpen(false);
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

  const handleNextTap = () => {
    if (!confirmNext) {
      setConfirmNext(true);
      if (confirmNextTimerRef.current) {
        window.clearTimeout(confirmNextTimerRef.current);
      }
      confirmNextTimerRef.current = window.setTimeout(() => {
        setConfirmNext(false);
      }, 3000);
      return;
    }

    if (confirmNextTimerRef.current) {
      window.clearTimeout(confirmNextTimerRef.current);
    }
    setConfirmNext(false);
    void api.nextSong();
  };

  const isIntermission = playback.phase === "intermission";
  const hasQueuedSongs = upcomingQueue.length > 0;
  const activeDownloadCount = downloads.filter(
    (d) => d.status !== "completed" && d.status !== "failed"
  ).length;

  return (
    <div className="mx-auto max-w-2xl px-4 pt-4 pb-28">
      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`mb-4 flex items-center gap-3 rounded-2xl border-2 px-4 py-3.5 text-lg font-bold shadow-lg ${
            feedback.type === "error"
              ? "border-rose-400 bg-rose-950/90 text-rose-100"
              : feedback.type === "next"
              ? "border-amber-400 bg-amber-950/90 text-amber-100"
              : "border-emerald-400 bg-emerald-950/90 text-emerald-100"
          }`}
        >
          <Check className="h-6 w-6 shrink-0" />
          <span className="truncate">{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: PICK SONG */}
      {activeTab === "pick" && (
        <div className="space-y-4">
          {/* Single Search Box */}
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-4 h-6 w-6 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("mobile.searchPlaceholder")}
              aria-label={t("mobile.searchPlaceholder")}
              className="min-h-[58px] w-full rounded-2xl border-2 border-slate-600 bg-slate-900 pr-14 pl-13 text-xl font-medium text-white placeholder-slate-400 focus:border-indigo-400 focus:outline-none"
            />
            {search.length > 0 && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label={t("mobile.clearSearch")}
                className="absolute top-1/2 right-2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700 active:bg-slate-600"
              >
                <X className="h-6 w-6" />
              </button>
            )}
          </div>

          {/* Language Filter Pills */}
          <LanguageFilterPills
            t={t}
            languages={availableLanguages}
            selected={languageFilter}
            onSelect={setLanguageFilter}
            size="lg"
          />

          {/* Zero-friction Singer Bar */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border-2 border-slate-700 bg-slate-900 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <User className="h-6 w-6 shrink-0 text-indigo-300" />
              <span className="truncate text-lg text-slate-200">
                {t("mobile.singingAs")}:{" "}
                <strong className="text-white">{displaySinger}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSingerModalOpen(true)}
              className="min-h-[44px] shrink-0 rounded-xl border-2 border-slate-600 bg-slate-800 px-4 py-2 text-base font-bold text-white hover:bg-slate-700 active:bg-slate-600"
            >
              {t("mobile.changeSinger")}
            </button>
          </div>

          {/* Song List */}
          {songs.length === 0 ? (
            <div className="rounded-2xl border-2 border-slate-800 bg-slate-900 p-8 text-center text-lg text-slate-300">
              {t("library.empty")}
            </div>
          ) : filteredSongs.length === 0 ? (
            <div className="rounded-2xl border-2 border-slate-800 bg-slate-900 p-8 text-center text-lg text-slate-300">
              {t("mobile.noResults")}
            </div>
          ) : (
            <ul className="space-y-3">
              {filteredSongs.map((song) => (
                <li
                  key={song.id}
                  className="rounded-2xl border-2 border-slate-700 bg-slate-900 p-4"
                >
                  <p className="text-xl font-bold leading-snug text-white">
                    {song.title}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-base text-slate-300">
                    <span>{song.artist}</span>
                    {song.language && (
                      <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 text-xs font-semibold text-indigo-300">
                        {getLanguageLabel(t, song.language)}
                      </span>
                    )}
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => void handleQueue(song, false)}
                      className="flex min-h-[54px] items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-lg font-bold text-white hover:bg-indigo-500 active:bg-indigo-700"
                    >
                      <Plus className="h-5 w-5 shrink-0" />
                      <span>{t("queue.addSong")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleQueue(song, true)}
                      className="flex min-h-[54px] items-center justify-center gap-2 rounded-xl border-2 border-amber-400/70 bg-amber-500/15 px-4 text-lg font-bold text-amber-200 hover:bg-amber-500/25 active:bg-amber-500/35"
                    >
                      <Zap className="h-5 w-5 shrink-0" />
                      <span>{t("queue.cutInLine")}</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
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
                  <p className="mt-1 text-base text-slate-300">
                    {playback.next_item.song_artist} ·{" "}
                    {playback.next_item.singer_name}
                  </p>
                  <p className="mt-1 text-lg font-semibold text-indigo-300">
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
                <p className="mt-1 text-lg text-slate-300">
                  {playback.current_item.song_artist}
                </p>
                <p className="mt-1 text-base font-medium text-indigo-300">
                  {t("player.singer")}: {playback.current_item.singer_name} ·{" "}
                  {formatKeyDisplay(
                    playback.key_shift,
                    t("mobile.keyOriginalShort")
                  )}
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
              className={`flex min-h-[68px] items-center justify-center gap-3 rounded-2xl border-2 px-6 text-2xl font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                confirmNext
                  ? "border-amber-300 bg-amber-500 text-slate-950"
                  : "border-slate-600 bg-slate-800 text-white hover:bg-slate-700 active:bg-slate-600"
              }`}
            >
              <SkipForward className="h-7 w-7" />
              <span>
                {confirmNext ? t("mobile.confirmNext") : t("player.next")}
              </span>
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

          {/* Up Next Queue (Read-Only) */}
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
                {upcomingQueue.map((item, idx) => (
                  <li
                    key={item.id}
                    className="flex items-start gap-4 rounded-2xl border-2 border-slate-700 bg-slate-900 p-4"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-lg font-bold text-indigo-300">
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xl font-bold leading-snug text-white">
                        {item.song_title}
                      </p>
                      <p className="mt-1 text-base text-slate-300">
                        {item.song_artist}
                      </p>
                      <p className="mt-1 text-base font-medium text-indigo-300">
                        {item.singer_name} ·{" "}
                        {formatKeyDisplay(
                          item.key_shift,
                          t("mobile.keyOriginalShort")
                        )}
                      </p>
                    </div>
                  </li>
                ))}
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
        />
      )}

      {/* Singer Picker Modal */}
      {singerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={t("mobile.singerModalTitle")}
        >
          <div className="w-full max-w-md space-y-4 rounded-3xl border-2 border-slate-600 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-white">
                {t("mobile.singerModalTitle")}
              </h2>
              <button
                type="button"
                onClick={() => setSingerModalOpen(false)}
                aria-label={t("mobile.close")}
                className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            <div className="flex max-h-60 flex-wrap gap-2.5 overflow-y-auto">
              <button
                type="button"
                onClick={() => selectSinger("")}
                className={`min-h-[48px] rounded-xl border-2 px-4 text-lg font-bold ${
                  !singerName.trim()
                    ? "border-indigo-400 bg-indigo-600 text-white"
                    : "border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700"
                }`}
              >
                {t("mobile.guestSinger")}
              </button>
              {singers.map((sg) => {
                const isSelected =
                  singerName.trim().toLowerCase() === sg.name.toLowerCase();
                return (
                  <button
                    key={sg.id}
                    type="button"
                    onClick={() => selectSinger(sg.name)}
                    className={`min-h-[48px] rounded-xl border-2 px-4 text-lg font-bold ${
                      isSelected
                        ? "border-indigo-400 bg-indigo-600 text-white"
                        : "border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700"
                    }`}
                  >
                    {sg.name}
                  </button>
                );
              })}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (newSingerInput.trim()) {
                  selectSinger(newSingerInput);
                }
              }}
              className="flex gap-2 pt-2"
            >
              <input
                type="text"
                value={newSingerInput}
                onChange={(e) => setNewSingerInput(e.target.value)}
                placeholder={t("mobile.newSingerPlaceholder")}
                className="min-h-[52px] flex-1 rounded-xl border-2 border-slate-600 bg-slate-950 px-4 text-lg text-white placeholder-slate-400 focus:border-indigo-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newSingerInput.trim()}
                className="min-h-[52px] rounded-xl bg-indigo-600 px-5 text-lg font-bold text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                {t("mobile.useName")}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Fixed Bottom Tab Bar */}
      <nav
        aria-label={t("nav.mobile")}
        className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-slate-700 bg-slate-900/95 backdrop-blur"
      >
        <div className="mx-auto grid max-w-2xl grid-cols-3 gap-1.5 p-2">
          <button
            type="button"
            onClick={() => setActiveTab("pick")}
            className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl px-2 py-2 text-base font-bold transition-colors ${
              activeTab === "pick"
                ? "bg-indigo-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Search className="h-6 w-6" />
            <span>{t("mobile.tabPick")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("queue")}
            className={`relative flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl px-2 py-2 text-base font-bold transition-colors ${
              activeTab === "queue"
                ? "bg-indigo-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <div className="relative">
              <ListMusic className="h-6 w-6" />
              {upcomingQueue.length > 0 && (
                <span className="absolute -top-2 -right-4 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-amber-400 px-1.5 text-xs font-extrabold text-slate-950">
                  {upcomingQueue.length}
                </span>
              )}
            </div>
            <span>{t("mobile.tabQueueRemote")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("youtube")}
            className={`relative flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl px-2 py-2 text-base font-bold transition-colors ${
              activeTab === "youtube"
                ? "bg-indigo-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <div className="relative">
              <Download className="h-6 w-6" />
              {activeDownloadCount > 0 && (
                <span className="absolute -top-2 -right-4 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-indigo-400 px-1.5 text-xs font-extrabold text-slate-950">
                  {activeDownloadCount}
                </span>
              )}
            </div>
            <span>{t("mobile.tabYoutube")}</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
