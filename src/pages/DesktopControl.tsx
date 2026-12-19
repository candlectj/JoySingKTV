import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  ChevronDown,
  Dices,
  Download,
  Mic2,
  Plus,
  Search,
  Sparkles,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useSongSearch } from "../hooks/useSongSearch";
import { api } from "../api/client";
import type {
  ArtistSummary,
  HealthReport,
  PlaybackSnapshot,
  QueueItemView,
  Singer,
  Song,
} from "../api/types";
import { ArtistFilterModal } from "../components/ArtistFilterModal";
import {
  applyDiscoveryMode,
  DiscoveryBar,
  useSingerHistorySongs,
} from "../components/DiscoveryBar";
import {
  collectAvailableLanguages,
  filterSongs,
  getLanguageLabel,
  LanguageFilterDropdown,
} from "../components/LanguageFilter";
import { KeyStepper, useSongKeyDrafts } from "../components/KeyStepper";
import { Pagination } from "../components/Pagination";
import { formatTime } from "../components/PlaybackControls";
import { QueueList } from "../components/QueueList";
import { QuickYoutubeModal } from "../components/QuickYoutubeModal";
import { SongSearchEmptyState } from "../components/SongSearchEmptyState";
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
  artists: ArtistSummary[];
  singers: Singer[];
  health: HealthReport | null;
  settings?: Record<string, string>;
  singerName: string;
  onSelectSinger: (name: string) => void;
}

const SONGS_PER_PAGE = 20;

export function DesktopControl({
  playback,
  queue,
  songs,
  artists,
  singers,
  settings = {},
  singerName,
  onSelectSinger,
}: Props) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [languageFilter, setLanguageFilter] = useState("");
  const [artistFilter, setArtistFilter] = useState("");
  const [artistModalOpen, setArtistModalOpen] = useState(false);
  const [quickYoutubeOpen, setQuickYoutubeOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [discoveryMode, setDiscoveryMode] = useState<DiscoveryMode>("all");
  const [surpriseSong, setSurpriseSong] = useState<Song | null>(null);
  const [singerError, setSingerError] = useState(false);
  const [singerMenuOpen, setSingerMenuOpen] = useState(false);
  const singerMenuRef = useRef<HTMLDivElement>(null);
  const { getKeyDraft, setKeyDraft, clearKeyDraft } = useSongKeyDrafts();
  const customFields = useMemo(
    () => parseAiMetadataSchema(settings.ai_metadata_schema),
    [settings.ai_metadata_schema]
  );

  const effectiveSinger = singerName.trim() || t("mobile.guestSinger");
  const deferredSearch = useDeferredValue(search);

  useEffect(() => {
    if (!singerMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        singerMenuRef.current &&
        !singerMenuRef.current.contains(e.target as Node)
      ) {
        setSingerMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSingerMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [singerMenuOpen]);

  const availableLanguages = useMemo(
    () => collectAvailableLanguages(songs),
    [songs]
  );

  const searchedSongs = useSongSearch(songs, deferredSearch);
  const filteredSongs = useMemo(
    () => filterSongs(searchedSongs, "", languageFilter, artistFilter),
    [searchedSongs, languageFilter, artistFilter]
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

  useEffect(() => {
    setPage(1);
  }, [deferredSearch, languageFilter, artistFilter, discoveryMode]);

  const totalPages = Math.max(
    1,
    Math.ceil(displayedSongs.length / SONGS_PER_PAGE)
  );
  const safePage = Math.min(page, totalPages);
  const pagedSongs = displayedSongs.slice(
    (safePage - 1) * SONGS_PER_PAGE,
    safePage * SONGS_PER_PAGE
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
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Main 2-Column Workspace (Song Picker + Up Next Queue) */}
      <main className="grid min-h-0 flex-1 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_420px] 2xl:grid-cols-[minmax(0,1fr)_440px]">
        {/* Left Column: Song Picker */}
        <section className="flex min-h-0 flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-lg">
          {/* Toolbar Row 1: Singer Quick-Pick Popover + Search + AI Assistant */}
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <div ref={singerMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setSingerMenuOpen((open) => !open)}
                aria-expanded={singerMenuOpen}
                className={`inline-flex h-10 items-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                  singerMenuOpen
                    ? "border-indigo-500 bg-indigo-600/20 text-indigo-100"
                    : "border-indigo-500/40 bg-indigo-500/10 text-indigo-200 hover:bg-indigo-500/20"
                }`}
              >
                <Mic2 className="h-4 w-4 shrink-0 text-indigo-300" />
                <span className="max-w-[140px] truncate">
                  {effectiveSinger}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-indigo-300" />
              </button>

              {singerMenuOpen && (
                <div className="absolute left-0 z-40 mt-2 w-80 space-y-3 rounded-2xl border border-slate-700/90 bg-slate-900 p-3.5 shadow-2xl">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      {t("desktop.performerTitle")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSingerMenuOpen(false)}
                      aria-label={t("mobile.close")}
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <input
                    type="text"
                    value={singerName}
                    onChange={(e) => {
                      onSelectSinger(e.target.value);
                      setSingerError(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        setSingerMenuOpen(false);
                      }
                    }}
                    placeholder={t("queue.singerPlaceholder")}
                    autoFocus
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />

                  {singerError && (
                    <p className="text-xs text-rose-400">
                      {t("queue.singerRequired")}
                    </p>
                  )}

                  <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSinger("");
                        setSingerMenuOpen(false);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        !singerName.trim()
                          ? "bg-indigo-600 text-white"
                          : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {t("mobile.guestSinger")}
                    </button>
                    {singers.map((sg) => {
                      const active =
                        singerName.trim().toLowerCase() ===
                        sg.name.toLowerCase();
                      return (
                        <button
                          key={sg.id}
                          type="button"
                          onClick={() => {
                            onSelectSinger(sg.name);
                            setSingerMenuOpen(false);
                          }}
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
              )}
            </div>

            <div className="relative min-w-[180px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("library.searchPlaceholder")}
                className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 pr-9 pl-10 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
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

            <Link
              to="/assistant"
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-950/35 px-3 text-xs font-bold text-indigo-200 transition-colors hover:border-indigo-400/60 hover:bg-indigo-950/60"
            >
              <Sparkles className="h-4 w-4 text-indigo-400" />
              <span>{t("nav.assistant")}</span>
            </Link>
          </div>

          {/* Toolbar Row 2: Discovery Tabs + Collapsed Language Filter + Artist Filter + Count */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <DiscoveryBar
                mode={discoveryMode}
                onModeChange={setDiscoveryMode}
                onSurpriseMe={handleSurpriseMe}
                canSurprise={filteredSongs.length > 0}
                size="sm"
              />
              <LanguageFilterDropdown
                t={t}
                languages={availableLanguages}
                selected={languageFilter}
                onSelect={setLanguageFilter}
              />
              <button
                type="button"
                onClick={() => setArtistModalOpen(true)}
                className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors ${
                  artistFilter
                    ? "border-indigo-500 bg-indigo-600/20 text-indigo-200"
                    : "border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800"
                }`}
              >
                <Users className="h-4 w-4 text-indigo-300" />
                <span className="max-w-[140px] truncate">
                  {artistFilter || t("artists.filterBtn")}
                </span>
              </button>
              {artistFilter && (
                <button
                  type="button"
                  onClick={() => setArtistFilter("")}
                  aria-label={t("artists.clearFilter")}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-300">
              {displayedSongs.length}
            </span>
          </div>

          {/* Optional Surprise Me Card */}
          {surpriseSong && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/60 bg-amber-950/25 px-4 py-2.5">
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

          {/* Full-Height Scrollable Song List */}
          {songs.length === 0 ||
          (discoveryMode === "history" && loadingHistory) ||
          displayedSongs.length === 0 ? (
            <SongSearchEmptyState
              totalSongs={songs.length}
              searchQuery={search}
              isHistoryMode={discoveryMode === "history"}
              loadingHistory={loadingHistory}
              hasMatchedSinger={hasMatchedSinger}
              onGoToYoutube={() => setQuickYoutubeOpen(true)}
              className="flex-1 rounded-xl border border-slate-800 bg-slate-950/40 p-6"
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60">
                <ul className="divide-y divide-slate-800/80">
                  {pagedSongs.map((song) => {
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
                            {getSongMetadataEntries(song, customFields, t).map(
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
              </div>

              {deferredSearch.trim() && (
                <div className="flex shrink-0 items-center justify-between gap-3 rounded-xl border border-indigo-500/30 bg-indigo-950/25 px-3.5 py-2">
                  <span className="truncate text-xs text-slate-300">
                    {t("desktop.youtubeSearchHint")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuickYoutubeOpen(true)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {t("mobile.searchOnYoutube", {
                        query: deferredSearch.trim(),
                      })}
                    </span>
                  </button>
                </div>
              )}

              <Pagination
                page={safePage}
                totalPages={totalPages}
                totalItems={displayedSongs.length}
                pageSize={SONGS_PER_PAGE}
                onPageChange={setPage}
                size="sm"
              />
            </div>
          )}
        </section>

        {/* Right Column: Full-Height Up Next Queue */}
        <aside className="flex min-h-0 flex-col rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-lg">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <QueueList
              queue={queue}
              playback={playback}
              songs={songs}
              activeSingerName={singerName}
              allowReorder={true}
            />
          </div>
        </aside>
      </main>

      <ArtistFilterModal
        open={artistModalOpen}
        artists={artists}
        selectedArtist={artistFilter}
        onSelectArtist={setArtistFilter}
        onClose={() => setArtistModalOpen(false)}
      />

      <QuickYoutubeModal
        open={quickYoutubeOpen}
        initialQuery={deferredSearch.trim()}
        singerName={effectiveSinger}
        onClose={() => setQuickYoutubeOpen(false)}
      />
    </div>
  );
}
