import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  Dices,
  Mic2,
  Plus,
  Power,
  Search,
  Smartphone,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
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
import {
  getSongMetadataEntries,
  parseAiMetadataSchema,
} from "../utils/songMetadata";

interface Props {
  playback: PlaybackSnapshot;
  queue: QueueItemView[];
  songs: Song[];
  singers: Singer[];
  health: HealthReport | null;
  settings?: Record<string, string>;
}

export function DesktopControl({
  playback,
  queue,
  songs,
  singers,
  health,
  settings = {},
}: Props) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [languageFilter, setLanguageFilter] = useState("");
  const [discoveryMode, setDiscoveryMode] = useState<DiscoveryMode>("all");
  const [surpriseSong, setSurpriseSong] = useState<Song | null>(null);
  const [singerName, setSingerName] = useState("");
  const [singerError, setSingerError] = useState(false);
  const [showShutdownConfirm, setShowShutdownConfirm] = useState(false);
  const [shutdownBusy, setShutdownBusy] = useState(false);
  const [shutdownError, setShutdownError] = useState<string | null>(null);
  const { getKeyDraft, setKeyDraft, clearKeyDraft } = useSongKeyDrafts();
  const customFields = useMemo(
    () => parseAiMetadataSchema(settings.ai_metadata_schema),
    [settings.ai_metadata_schema]
  );

  const lanUrl =
    health?.lan_urls.find((u) => /^https?:\/\/\d+\.\d+\.\d+\.\d+(:\d+)?/i.test(u)) ??
    health?.lan_urls[0] ??
    "";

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
    <main className="w-full p-4 sm:p-6">
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_420px] 2xl:grid-cols-[minmax(0,1fr)_440px]">
        {/* Left Column: Now Playing + Consolidated Quick Song Picker */}
        <div className="min-w-0 space-y-6">
          {/* Now Playing Deck (does not span full width) */}
          <section className="space-y-5 rounded-2xl border border-slate-800/90 bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 p-5 shadow-xl">
            <PlaybackControls
              playback={playback}
              hasQueuedSongs={queue.some((item) => item.status === "queued")}
              enableKeyboardShortcuts={true}
            />
            <StageModeControls
              stageMode={playback.stage_mode}
              stageDisplayIndex={playback.stage_display_index}
              displays={playback.displays}
              playerOnTop={playback.player_on_top}
              showStageQr={playback.show_stage_qr}
              stageOpen={playback.stage_open}
              showDesktopControls={true}
            />
            {isTauri() && (
              <div className="flex items-center justify-end border-t border-slate-800/80 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setShutdownError(null);
                    setShowShutdownConfirm(true);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-1.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/20 sm:text-sm"
                >
                  <Power className="h-4 w-4 text-rose-400" />
                  {t("desktop.shutdownComputer")}
                </button>
              </div>
            )}
          </section>

          {/* Consolidated Who's Queueing + Quick Song Picker */}
          <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-white">
                {t("desktop.quickQueueTitle")}{" "}
                <span className="ml-1 rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-300">
                  {displayedSongs.length}
                </span>
              </h3>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-semibold text-indigo-200">
                <Mic2 className="h-3.5 w-3.5 text-indigo-300" />
                {t("queue.queuedBy")}: {effectiveSinger}
              </span>
            </div>

            {/* Integrated Who's Queueing Selector */}
            <div className="space-y-2.5 rounded-xl border border-slate-800/90 bg-slate-950/60 p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <Mic2 className="h-3.5 w-3.5 text-indigo-400" />
                  <span>{t("desktop.performerTitle")}</span>
                </div>
                <input
                  type="text"
                  list="desktop-singers-datalist"
                  value={singerName}
                  onChange={(e) => {
                    setSingerName(e.target.value);
                    setSingerError(false);
                  }}
                  placeholder={t("queue.singerPlaceholder")}
                  className="min-w-[160px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
                <datalist id="desktop-singers-datalist">
                  {singers.map((sg) => (
                    <option key={sg.id} value={sg.name} />
                  ))}
                </datalist>
              </div>
              {singerError && (
                <p className="text-xs text-rose-400">
                  {t("queue.singerRequired")}
                </p>
              )}
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSingerName("")}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    !singerName.trim()
                      ? "bg-indigo-600 text-white"
                      : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {t("mobile.guestSinger")}
                </button>
                {singers.slice(0, 12).map((sg) => {
                  const active =
                    singerName.trim().toLowerCase() === sg.name.toLowerCase();
                  return (
                    <button
                      key={sg.id}
                      type="button"
                      onClick={() => setSingerName(sg.name)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        active
                          ? "bg-indigo-600 text-white"
                          : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {sg.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <Link
              to="/assistant"
              className="flex items-center justify-between gap-3 rounded-2xl border border-indigo-500/30 bg-indigo-950/25 px-4 py-3 text-sm font-semibold text-indigo-100 transition-colors hover:border-indigo-400/50 hover:bg-indigo-950/45"
            >
              <span className="flex items-center gap-2.5">
                <Sparkles className="h-4 w-4 text-indigo-400" />
                <span>{t("assistant.quickLaunch")}</span>
              </span>
              <span className="rounded-lg bg-indigo-600/80 px-2.5 py-1 text-xs font-bold text-white">
                {t("assistant.openButton")}
              </span>
            </Link>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("library.searchPlaceholder")}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pr-9 pl-10 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label={t("mobile.clearSearch")}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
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
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/60 bg-amber-950/25 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    <Dices className="h-3.5 w-3.5" />
                    {t("discovery.luckyPick")}
                  </p>
                  <p className="truncate text-sm font-bold text-white">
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
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t("queue.addSong")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQueue(surpriseSong, true)}
                    title={t("queue.cutInLine")}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                  >
                    <Zap className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleSurpriseMe}
                    title={t("discovery.reroll")}
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-amber-200 hover:bg-slate-700"
                  >
                    <Dices className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSurpriseSong(null)}
                    aria-label={t("mobile.close")}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-white"
                  >
                    <X className="h-4 w-4" />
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
                className="max-h-96 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60"
              >
                <ul className="divide-y divide-slate-800/80">
                  {progressiveSongs.visibleItems.map((song) => {
                    const status = songQueueStatus.get(song.id);
                    return (
                      <li
                        key={song.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-900/50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-sm font-semibold text-white">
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
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                            <span className="truncate">{song.artist}</span>
                            {song.language && (
                              <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[11px] font-medium text-indigo-300">
                                {getLanguageLabel(t, song.language)}
                              </span>
                            )}
                            {getSongMetadataEntries(song, customFields).map(
                              (entry) => (
                                <span
                                  key={entry.key}
                                  title={entry.label}
                                  className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-300"
                                >
                                  {entry.value}
                                </span>
                              )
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
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            {t("queue.addSong")}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleQueue(song, true)}
                            title={t("queue.cutInLine")}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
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
          </section>
        </div>

        {/* Right Column: Compact Mobile Remote + Sticky Up Next Queue */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-[76px] lg:flex lg:max-h-[calc(100vh-6rem)] lg:flex-col">
          {/* Mobile Remote Card (compact horizontal) */}
          <div className="flex shrink-0 items-center gap-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-lg">
            <div className="shrink-0 rounded-xl bg-white p-2 shadow-inner">
              {lanUrl ? (
                <QRCodeSVG value={lanUrl} size={92} />
              ) : (
                <div className="flex h-[92px] w-[92px] items-center justify-center text-xs text-slate-400">
                  ...
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-1.5">
                <Smartphone className="h-4 w-4 shrink-0 text-indigo-400" />
                <h2 className="truncate text-sm font-bold text-white">
                  {t("desktop.qrTitle")}
                </h2>
              </div>
              <p className="break-all rounded-md bg-slate-950 px-2.5 py-1 font-mono text-[11px] text-indigo-300">
                {lanUrl || "..."}
              </p>
              <p className="text-xs leading-snug text-slate-400">
                {t("desktop.qrHint")}
              </p>
            </div>
          </div>

          {/* Up Next Queue */}
          <section className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
            <QueueList
              queue={queue}
              playback={playback}
              songs={songs}
              activeSingerName={singerName}
              allowReorder={true}
            />
          </section>
        </aside>
      </div>

      {showShutdownConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 text-rose-400">
                <Power className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">
                  {t("desktop.shutdownConfirmTitle")}
                </h2>
                <p className="text-sm text-slate-300">
                  {t("desktop.shutdownConfirmBody")}
                </p>
              </div>
            </div>
            {shutdownError && (
              <p className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                {shutdownError}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={shutdownBusy}
                onClick={() => setShowShutdownConfirm(false)}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {t("desktop.shutdownCancel")}
              </button>
              <button
                type="button"
                disabled={shutdownBusy}
                onClick={() => {
                  setShutdownBusy(true);
                  setShutdownError(null);
                  void invoke("shutdown_computer").catch((err) => {
                    setShutdownBusy(false);
                    setShutdownError(
                      err instanceof Error ? err.message : String(err)
                    );
                  });
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {shutdownBusy
                  ? t("desktop.shuttingDown")
                  : t("desktop.shutdownConfirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
