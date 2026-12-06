import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import {
  Check,
  Disc3,
  Download,
  Mic2,
  Music2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type {
  ArtistSummary,
  DownloadJobView,
  Singer,
  Song,
} from "../api/types";
import {
  ARTIST_TYPES,
  ArtistFilterModal,
  getArtistTypeLabel,
} from "../components/ArtistFilterModal";
import {
  collectAvailableLanguages,
  filterSongs,
  formatDuration,
  getLanguageLabel,
  LanguageFilterDropdown,
  STANDARD_LANGUAGES,
} from "../components/LanguageFilter";
import { Pagination } from "../components/Pagination";
import { SongSearchEmptyState } from "../components/SongSearchEmptyState";
import { YoutubeDownloader } from "../components/YoutubeDownloader";
import {
  getSongMetadataEntries,
  parseAiMetadataSchema,
  parseSongMetadataMap,
  serializeSongMetadataMap,
} from "../utils/songMetadata";

type SongsTab = "library" | "youtube";

interface Props {
  songs: Song[];
  artists: ArtistSummary[];
  singers: Singer[];
  downloads: DownloadJobView[];
  settings: Record<string, string>;
  singerName: string;
  onSelectSinger: (name: string) => void;
}

const SONGS_PER_PAGE = 20;

export function Songs({
  songs,
  artists,
  singers,
  downloads,
  settings,
  singerName,
  onSelectSinger,
}: Props) {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab: SongsTab =
    searchParams.get("tab") === "library" ? "library" : "youtube";
  const youtubeQuery = searchParams.get("q") ?? "";
  const effectiveSinger = singerName.trim() || t("mobile.guestSinger");

  // Library search, filter, inline edit & delete confirmation state
  const [libSearch, setLibSearch] = useState("");
  const [libLangFilter, setLibLangFilter] = useState("");
  const [libArtistFilter, setLibArtistFilter] = useState("");
  const [artistModalOpen, setArtistModalOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [queuedSongId, setQueuedSongId] = useState<number | null>(null);
  const [editingSongId, setEditingSongId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editArtist, setEditArtist] = useState("");
  const [editLanguage, setEditLanguage] = useState("");
  const [editArtistType, setEditArtistType] = useState("");
  const [editCustomMeta, setEditCustomMeta] = useState<Record<string, string>>(
    {}
  );
  const [editAiParsing, setEditAiParsing] = useState(false);

  const customFields = useMemo(
    () => parseAiMetadataSchema(settings.ai_metadata_schema),
    [settings.ai_metadata_schema]
  );

  const isAiConfigured = Boolean(
    settings.ai_base_url?.trim() && settings.ai_model?.trim()
  );

  const deferredLibSearch = useDeferredValue(libSearch);

  const availableLanguages = useMemo(
    () => collectAvailableLanguages(songs),
    [songs]
  );

  const filteredSongs = useMemo(
    () => filterSongs(songs, deferredLibSearch, libLangFilter, libArtistFilter),
    [songs, deferredLibSearch, libLangFilter, libArtistFilter]
  );

  useEffect(() => {
    setPage(1);
  }, [deferredLibSearch, libLangFilter, libArtistFilter]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredSongs.length / SONGS_PER_PAGE)
  );
  const safePage = Math.min(page, totalPages);
  const pagedSongs = filteredSongs.slice(
    (safePage - 1) * SONGS_PER_PAGE,
    safePage * SONGS_PER_PAGE
  );

  const handleQueueSong = async (songId: number) => {
    await api.enqueue({
      song_id: songId,
      singer_name: effectiveSinger,
    });
    setQueuedSongId(songId);
    window.setTimeout(() => {
      setQueuedSongId((prev) => (prev === songId ? null : prev));
    }, 1500);
  };

  const activeDownloadCount = downloads.filter(
    (d) => d.status !== "completed" && d.status !== "failed"
  ).length;

  const handleSaveSong = async (songId: number) => {
    await api.updateSong(
      songId,
      editTitle,
      editArtist,
      editLanguage,
      serializeSongMetadataMap(editCustomMeta),
      editArtistType || undefined
    );
    setEditingSongId(null);
  };

  const handleAiParseEditSong = async () => {
    if (!editTitle.trim()) return;
    setEditAiParsing(true);
    try {
      const parsed = await api.parseMetadataAi(editTitle, editArtist);
      setEditTitle(parsed.title);
      setEditArtist(parsed.artist);
      setEditLanguage(parsed.language);
      if (parsed.artist_type) {
        setEditArtistType(parsed.artist_type);
      }
      if (parsed.custom) {
        setEditCustomMeta((prev) => ({ ...prev, ...parsed.custom }));
      }
    } finally {
      setEditAiParsing(false);
    }
  };

  const handleDeleteSong = async (songId: number) => {
    await api.deleteSong(songId);
    setConfirmDeleteId(null);
  };

  const tabs: Array<{
    id: SongsTab;
    label: string;
    icon: typeof Music2;
    badge?: number;
  }> = [
    {
      id: "youtube",
      label: t("songs.tabYoutube"),
      icon: Download,
      badge: activeDownloadCount > 0 ? activeDownloadCount : undefined,
    },
    {
      id: "library",
      label: t("songs.tabLibrary"),
      icon: Music2,
      badge: songs.length,
    },
  ];

  return (
    <main className="w-full space-y-4 p-4">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
              <Disc3 className="h-5 w-5" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              {t("songs.pageTitle")}
            </h1>
          </div>
          <p className="text-sm text-slate-400">{t("songs.pageSubtitle")}</p>
        </div>

        {/* Singer Selector + Sub-page Tabs */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5">
            <Mic2 className="h-4 w-4 shrink-0 text-indigo-300" />
            <select
              value={singerName}
              onChange={(e) => onSelectSinger(e.target.value)}
              aria-label={t("desktop.performerTitle")}
              className="bg-transparent text-sm font-semibold text-indigo-100 focus:outline-none"
            >
              <option value="" className="bg-slate-900 text-white">
                {t("mobile.guestSinger")}
              </option>
              {singers.map((sg) => (
                <option
                  key={sg.id}
                  value={sg.name}
                  className="bg-slate-900 text-white"
                >
                  {sg.name}
                </option>
              ))}
            </select>
          </div>

          <div
            role="tablist"
            aria-label={t("songs.pageTitle")}
            className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-1"
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() =>
                    setSearchParams(
                      tab.id === "library" ? { tab: "library" } : {},
                      { replace: true }
                    )
                  }
                  className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-all ${
                    isActive
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-300 hover:bg-slate-800 hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        isActive
                          ? "bg-indigo-500/50 text-white"
                          : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Tab 1: Song Library */}
      {activeTab === "library" && (
        <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-white">
              {t("library.title")}{" "}
              <span className="ml-1 text-sm font-medium text-slate-400">
                ({filteredSongs.length}/{songs.length})
              </span>
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={libSearch}
                onChange={(e) => setLibSearch(e.target.value)}
                placeholder={t("library.searchPlaceholder")}
                className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 pr-9 pl-10 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              {libSearch && (
                <button
                  type="button"
                  onClick={() => setLibSearch("")}
                  aria-label={t("mobile.clearSearch")}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <LanguageFilterDropdown
              t={t}
              languages={availableLanguages}
              selected={libLangFilter}
              onSelect={setLibLangFilter}
            />

            <button
              type="button"
              onClick={() => setArtistModalOpen(true)}
              className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors ${
                libArtistFilter
                  ? "border-indigo-500 bg-indigo-600/20 text-indigo-200"
                  : "border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800"
              }`}
            >
              <Users className="h-4 w-4 text-indigo-300" />
              <span className="max-w-[140px] truncate">
                {libArtistFilter || t("artists.filterBtn")}
              </span>
            </button>
            {libArtistFilter && (
              <button
                type="button"
                onClick={() => setLibArtistFilter("")}
                aria-label={t("artists.clearFilter")}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {filteredSongs.length === 0 ? (
            <SongSearchEmptyState
              totalSongs={songs.length}
              searchQuery={libSearch}
              onGoToYoutube={(query) => {
                const next: Record<string, string> = { tab: "youtube" };
                if (query) next.q = query;
                setSearchParams(next);
              }}
              className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-8"
            />
          ) : (
            <>
              <ul className="divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/50">
                {pagedSongs.map((song) => (
                  <li
                    key={song.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-900/40"
                  >
                    {editingSongId === song.id ? (
                      <div className="flex flex-1 flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          placeholder={t("library.titlePlaceholder")}
                          className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                        />
                        <input
                          type="text"
                          value={editArtist}
                          onChange={(e) => setEditArtist(e.target.value)}
                          placeholder={t("library.artistPlaceholder")}
                          className="min-w-[150px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                        />
                        <select
                          value={editLanguage}
                          onChange={(e) => setEditLanguage(e.target.value)}
                          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                        >
                          <option value="">{t("languages.unspecified")}</option>
                          {STANDARD_LANGUAGES.map((lang) => (
                            <option key={lang} value={lang}>
                              {getLanguageLabel(t, lang)}
                            </option>
                          ))}
                        </select>
                        <select
                          value={editArtistType}
                          onChange={(e) => setEditArtistType(e.target.value)}
                          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                        >
                          <option value="">
                            {t("artists.typeUnspecified")}
                          </option>
                          {ARTIST_TYPES.map((typeVal) => (
                            <option key={typeVal} value={typeVal}>
                              {getArtistTypeLabel(t, typeVal)}
                            </option>
                          ))}
                        </select>
                        {customFields.map((field) => (
                          <input
                            key={field.key}
                            type="text"
                            value={editCustomMeta[field.key] ?? ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEditCustomMeta((prev) => ({
                                ...prev,
                                [field.key]: val,
                              }));
                            }}
                            placeholder={field.label || field.key}
                            className="min-w-[110px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                          />
                        ))}
                        {isAiConfigured && (
                          <button
                            type="button"
                            disabled={editAiParsing}
                            onClick={() => void handleAiParseEditSong()}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            {t("admin.aiParse")}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleSaveSong(song.id)}
                          className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                        >
                          {t("library.save")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSongId(null)}
                          className="rounded-lg border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
                        >
                          {t("library.cancel")}
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-white">
                            {song.title}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                            {song.artist && (
                              <span className="inline-flex items-center gap-1 text-slate-300">
                                <Disc3 className="h-3 w-3 text-slate-400" />
                                {song.artist}
                              </span>
                            )}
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
                                {formatDuration(song.duration_sec)}
                              </span>
                            )}
                            <span>
                              {t("library.plays", { count: song.play_count })}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleQueueSong(song.id)}
                            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition-colors ${
                              queuedSongId === song.id
                                ? "bg-emerald-600"
                                : "bg-indigo-600 hover:bg-indigo-500"
                            }`}
                          >
                            {queuedSongId === song.id ? (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                {t("library.queued")}
                              </>
                            ) : (
                              <>
                                <Plus className="h-3.5 w-3.5" />
                                {t("queue.addSong")}
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setEditingSongId(song.id);
                              setEditTitle(song.title);
                              setEditArtist(song.artist);
                              setEditLanguage(song.language);
                              const matchedArtist = artists.find(
                                (a) =>
                                  a.name.trim().toLowerCase() ===
                                  song.artist.trim().toLowerCase()
                              );
                              setEditArtistType(
                                matchedArtist?.artist_type ?? ""
                              );
                              setEditCustomMeta(
                                parseSongMetadataMap(song.metadata_json)
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            {t("library.edit")}
                          </button>

                          {confirmDeleteId === song.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDeleteSong(song.id)}
                                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                              >
                                {t("library.confirmDelete")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                              >
                                {t("library.cancel")}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(song.id)}
                              title={t("library.delete")}
                              className="inline-flex items-center justify-center rounded-lg border border-rose-500/30 bg-rose-950/30 p-2 text-rose-400 hover:bg-rose-900/40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              <Pagination
                page={safePage}
                totalPages={totalPages}
                totalItems={filteredSongs.length}
                pageSize={SONGS_PER_PAGE}
                onPageChange={setPage}
                size="sm"
              />
            </>
          )}
        </section>
      )}

      {/* Tab 2: YouTube Downloader */}
      {activeTab === "youtube" && (
        <YoutubeDownloader
          songs={songs}
          downloads={downloads}
          settings={settings}
          initialQuery={youtubeQuery}
          autoSearchKey={searchParams.toString()}
          singerName={effectiveSinger}
        />
      )}

      <ArtistFilterModal
        open={artistModalOpen}
        artists={artists}
        selectedArtist={libArtistFilter}
        onSelectArtist={setLibArtistFilter}
        onClose={() => setArtistModalOpen(false)}
      />
    </main>
  );
}
