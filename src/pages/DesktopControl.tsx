import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Dices, Plus, Search, X, Zap } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "../api/client";
import type {
  HealthReport,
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
import {
  collectAvailableLanguages,
  filterSongs,
  getLanguageLabel,
  LanguageFilterPills,
} from "../components/LanguageFilter";
import { KeyStepper, useSongKeyDrafts } from "../components/KeyStepper";
import { formatTime, PlaybackControls } from "../components/PlaybackControls";
import {
  ProgressiveListFooter,
  useProgressiveList,
} from "../components/ProgressiveList";
import { QueueList } from "../components/QueueList";
import { StageModeControls } from "../components/StageModeControls";
import {
  buildSongQueueStatusMap,
  type DiscoveryMode,
  pickRandomSong,
} from "../utils/queueDiscovery";

interface Props {
  playback: PlaybackSnapshot;
  queue: QueueItemView[];
  songs: Song[];
  singers: Singer[];
  health: HealthReport | null;
}

export function DesktopControl({
  playback,
  queue,
  songs,
  singers,
  health,
}: Props) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [languageFilter, setLanguageFilter] = useState("");
  const [discoveryMode, setDiscoveryMode] = useState<DiscoveryMode>("all");
  const [surpriseSong, setSurpriseSong] = useState<Song | null>(null);
  const [singerName, setSingerName] = useState("");
  const [singerError, setSingerError] = useState(false);
  const { getKeyDraft, setKeyDraft, clearKeyDraft } = useSongKeyDrafts();

  const lanUrl =
    health?.lan_urls[0] ??
    (typeof window !== "undefined" ? window.location.origin : "");

  const effectiveSinger = singerName.trim() || t("mobile.guestSinger");

  const deferredSearch = useDeferredValue(search);

  const availableLanguages = useMemo(
    () => collectAvailableLanguages(songs),
    [songs]
  );

  const filteredSongs = useMemo(
    () => filterSongs(songs, deferredSearch, languageFilter),
    [songs, deferredSearch, languageFilter]
  );

  const { historySongs, loadingHistory, hasMatchedSinger } =
    useSingerHistorySongs(
      effectiveSinger,
      singers,
      songs,
      playback.current_item?.id ?? null
    );

  const displayedSongs = useMemo(
    () => applyDiscoveryMode(filteredSongs, discoveryMode, historySongs),
    [filteredSongs, discoveryMode, historySongs]
  );

  const progressiveSongs = useProgressiveList(
    displayedSongs,
    `${deferredSearch}\0${languageFilter}\0${discoveryMode}`
  );

  const songQueueStatus = useMemo(
    () => buildSongQueueStatusMap(playback, queue),
    [playback, queue]
  );

  const handleQueue = async (song: Song, insertNext: boolean) => {
    const trimmed = singerName.trim() || t("mobile.guestSinger");
    if (!trimmed) {
      setSingerError(true);
      return;
    }
    setSingerError(false);
    const keyShift = getKeyDraft(song.id);
    await api.enqueue({
      song_id: song.id,
      singer_name: trimmed,
      ...(keyShift !== undefined ? { key_shift: keyShift } : {}),
      insert_next: insertNext,
    });
    clearKeyDraft(song.id);
  };

  const handleSurpriseMe = () => {
    const pool = displayedSongs.length > 0 ? displayedSongs : filteredSongs;
    const picked = pickRandomSong(pool, surpriseSong?.id);
    if (picked) {
      setSurpriseSong(picked);
    }
  };

  return (
    <main className="mx-auto grid max-w-6xl gap-6 p-6 md:grid-cols-3">
      <section className="space-y-6 rounded-xl border border-slate-800 bg-slate-900 p-5 md:col-span-2">
        <PlaybackControls
          playback={playback}
          hasQueuedSongs={queue.some((item) => item.status === "queued")}
        />
        <StageModeControls
          stageMode={playback.stage_mode}
          stageDisplayIndex={playback.stage_display_index}
          displays={playback.displays}
          playerOnTop={playback.player_on_top}
          stageOpen={playback.stage_open}
          showDesktopControls={true}
        />
        <div className="border-t border-slate-800 pt-4">
          <QueueList
            queue={queue}
            playback={playback}
            songs={songs}
            activeSingerName={singerName}
            allowReorder={true}
          />
        </div>

        {/* Quick Song Search & Queue */}
        <div className="space-y-3 border-t border-slate-800 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">
              {t("library.title")} ({displayedSongs.length})
            </h3>
            <div className="flex items-center gap-2">
              <input
                type="text"
                list="desktop-singers-datalist"
                value={singerName}
                onChange={(e) => {
                  setSingerName(e.target.value);
                  setSingerError(false);
                }}
                placeholder={t("queue.singerPlaceholder")}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <datalist id="desktop-singers-datalist">
                {singers.map((sg) => (
                  <option key={sg.id} value={sg.name} />
                ))}
              </datalist>
            </div>
          </div>
          {singerError && (
            <p className="text-xs text-rose-400">{t("queue.singerRequired")}</p>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("library.searchPlaceholder")}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pr-8 pl-9 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label={t("mobile.clearSearch")}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <DiscoveryBar
            mode={discoveryMode}
            onModeChange={setDiscoveryMode}
            onSurpriseMe={handleSurpriseMe}
            canSurprise={filteredSongs.length > 0}
            size="sm"
          />

          <LanguageFilterPills
            t={t}
            languages={availableLanguages}
            selected={languageFilter}
            onSelect={setLanguageFilter}
          />

          {surpriseSong && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/60 bg-amber-950/25 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  <Dices className="h-3.5 w-3.5" />
                  {t("discovery.luckyPick")}
                </p>
                <p className="truncate text-sm font-semibold text-white">
                  {surpriseSong.title}
                </p>
                <p className="truncate text-xs text-slate-300">
                  {surpriseSong.artist}
                  {surpriseSong.duration_sec > 0 &&
                    ` · ${formatTime(surpriseSong.duration_sec)}`}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <KeyStepper
                  value={getKeyDraft(surpriseSong.id)}
                  onChange={(next) => setKeyDraft(surpriseSong.id, next)}
                  size="sm"
                />
                <button
                  type="button"
                  onClick={() => void handleQueue(surpriseSong, false)}
                  className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t("queue.addSong")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleQueue(surpriseSong, true)}
                  title={t("queue.cutInLine")}
                  className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
                >
                  <Zap className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleSurpriseMe}
                  title={t("discovery.reroll")}
                  className="rounded border border-slate-700 bg-slate-800 p-1 text-amber-200 hover:bg-slate-700"
                >
                  <Dices className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSurpriseSong(null)}
                  aria-label={t("mobile.close")}
                  className="rounded p-1 text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {songs.length === 0 ? (
            <p className="text-sm text-slate-400">{t("library.empty")}</p>
          ) : discoveryMode === "history" && loadingHistory ? (
            <p className="text-sm text-slate-400">
              {t("discovery.loadingHistory")}
            </p>
          ) : displayedSongs.length === 0 ? (
            <p className="text-sm text-slate-400">
              {discoveryMode === "history"
                ? hasMatchedSinger
                  ? t("discovery.historyEmpty")
                  : t("discovery.historyGuestHint")
                : t("mobile.noResults")}
            </p>
          ) : (
            <div
              ref={progressiveSongs.scrollRootRef}
              className="max-h-72 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/50"
            >
              <ul className="divide-y divide-slate-800">
                {progressiveSongs.visibleItems.map((song) => {
                const status = songQueueStatus.get(song.id);
                return (
                  <li
                    key={song.id}
                    className="flex items-center justify-between gap-3 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-medium text-white">
                          {song.title}
                        </p>
                        {status?.isPlaying && (
                          <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                            {t("queue.badgePlaying")}
                          </span>
                        )}
                        {status && status.queuePositions.length > 0 && (
                          <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                            {t("queue.badgeInQueue", {
                              pos: status.queuePositions[0],
                            })}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <span className="truncate">{song.artist}</span>
                        {song.language && (
                          <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[11px] font-medium text-indigo-300">
                            {getLanguageLabel(t, song.language)}
                          </span>
                        )}
                        {song.duration_sec > 0 && (
                          <span className="font-mono">
                            {formatTime(song.duration_sec)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <KeyStepper
                        value={getKeyDraft(song.id)}
                        onChange={(next) => setKeyDraft(song.id, next)}
                        size="sm"
                      />
                      <button
                        type="button"
                        onClick={() => void handleQueue(song, false)}
                        className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {t("queue.addSong")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleQueue(song, true)}
                        title={t("queue.cutInLine")}
                        className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
                      >
                        <Zap className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
              </ul>
              <ProgressiveListFooter
                shownCount={progressiveSongs.visibleItems.length}
                totalCount={progressiveSongs.totalCount}
                hasMore={progressiveSongs.hasMore}
                remainingCount={progressiveSongs.remainingCount}
                onLoadMore={progressiveSongs.loadMore}
                sentinelRef={progressiveSongs.sentinelRef}
                size="sm"
              />
            </div>
          )}
        </div>
      </section>

      <aside className="flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900 p-5 text-center">
        <h2 className="text-base font-semibold">{t("desktop.qrTitle")}</h2>
        <div className="my-4 rounded-xl bg-white p-3">
          <QRCodeSVG value={lanUrl} size={172} />
        </div>
        <p className="font-mono text-xs text-indigo-300">{lanUrl}</p>
        <p className="mt-2 text-xs text-slate-400">{t("desktop.qrHint")}</p>
      </aside>
    </main>
  );
}
