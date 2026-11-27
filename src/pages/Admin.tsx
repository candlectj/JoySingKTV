import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckCircle2,
  Download,
  Loader2,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import type {
  DownloadJobView,
  HealthReport,
  PlayHistoryEntry,
  Singer,
  Song,
  YoutubeSearchResult,
} from "../api/types";
import {
  collectAvailableLanguages,
  filterSongs,
  formatDuration,
  getLanguageLabel,
  LanguageFilterPills,
  STANDARD_LANGUAGES,
} from "../components/LanguageFilter";

type AdminTab = "downloads" | "library" | "singers" | "settings";

interface Props {
  songs: Song[];
  singers: Singer[];
  downloads: DownloadJobView[];
  health: HealthReport | null;
  settings: Record<string, string>;
  onRefreshHealth: () => Promise<void>;
}

const URL_PATTERN = /^https?:\/\//i;
const DEFAULT_SEARCH_FILTERS = ["Karaoke", "KTV", "Instrumental", "伴奏"];
const DEFAULT_ACTIVE_FILTERS = ["Karaoke"];

function extractYoutubeId(item: YoutubeSearchResult): string | null {
  if (item.id && /^[a-zA-Z0-9_-]{11}$/.test(item.id)) {
    return item.id;
  }
  try {
    const parsed = new URL(item.url);
    const v = parsed.searchParams.get("v");
    if (v) return v;
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? null;
  } catch {
    return null;
  }
}

function parseStringArraySetting(
  raw: string | undefined,
  fallback: string[]
): string[] {
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    const cleaned = parsed
      .filter((item): item is string => typeof item === "string")
      .map((s) => s.trim())
      .filter(Boolean);
    return Array.from(new Set(cleaned));
  } catch {
    return fallback;
  }
}

export function Admin({
  songs,
  singers,
  downloads,
  health,
  settings,
  onRefreshHealth,
}: Props) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<AdminTab>("downloads");

  // YouTube search & probe state
  const [ytInput, setYtInput] = useState("");
  const [searching, setSearching] = useState(false);
  const [probing, setProbing] = useState(false);
  const [searchResults, setSearchResults] = useState<YoutubeSearchResult[]>([]);
  const [probeError, setProbeError] = useState<string | null>(null);

  // Customizable YouTube search filters
  const [searchFilters, setSearchFilters] = useState<string[]>(() =>
    parseStringArraySetting(settings.yt_search_filters, DEFAULT_SEARCH_FILTERS)
  );
  const [activeFilters, setActiveFilters] = useState<string[]>(() =>
    parseStringArraySetting(settings.yt_active_filters, DEFAULT_ACTIVE_FILTERS)
  );
  const [addingFilter, setAddingFilter] = useState(false);
  const [newFilterInput, setNewFilterInput] = useState("");

  // YouTube preview modal state
  const [previewItem, setPreviewItem] = useState<YoutubeSearchResult | null>(
    null
  );
  const [previewMode, setPreviewMode] = useState<"embed" | "direct">("embed");
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Selected video draft metadata
  const [probedUrl, setProbedUrl] = useState<string | null>(null);
  const [rawMeta, setRawMeta] = useState<{ title: string; artist: string }>({
    title: "",
    artist: "",
  });
  const [draftTitle, setDraftTitle] = useState("");
  const [draftArtist, setDraftArtist] = useState("");
  const [draftLanguage, setDraftLanguage] = useState("");
  const [aiParsing, setAiParsing] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  // Library search, filter & inline edit state
  const [libSearch, setLibSearch] = useState("");
  const [libLangFilter, setLibLangFilter] = useState("");
  const [editingSongId, setEditingSongId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editArtist, setEditArtist] = useState("");
  const [editLanguage, setEditLanguage] = useState("");
  const [editAiParsing, setEditAiParsing] = useState(false);

  // Singers & history
  const [selectedSinger, setSelectedSinger] = useState<Singer | null>(null);
  const [history, setHistory] = useState<PlayHistoryEntry[]>([]);

  // AI settings form
  const [aiBaseUrl, setAiBaseUrl] = useState(settings.ai_base_url ?? "");
  const [aiApiKey, setAiApiKey] = useState(settings.ai_api_key ?? "");
  const [aiModel, setAiModel] = useState(settings.ai_model ?? "");
  const [aiSaved, setAiSaved] = useState(false);

  useEffect(() => {
    setAiBaseUrl(settings.ai_base_url ?? "");
    setAiApiKey(settings.ai_api_key ?? "");
    setAiModel(settings.ai_model ?? "");
  }, [settings.ai_base_url, settings.ai_api_key, settings.ai_model]);

  useEffect(() => {
    setSearchFilters(
      parseStringArraySetting(
        settings.yt_search_filters,
        DEFAULT_SEARCH_FILTERS
      )
    );
  }, [settings.yt_search_filters]);

  useEffect(() => {
    setActiveFilters(
      parseStringArraySetting(
        settings.yt_active_filters,
        DEFAULT_ACTIVE_FILTERS
      )
    );
  }, [settings.yt_active_filters]);

  const persistFilters = (nextFilters: string[], nextActive: string[]) => {
    setSearchFilters(nextFilters);
    setActiveFilters(nextActive);
    void api.updateSettings({
      yt_search_filters: JSON.stringify(nextFilters),
      yt_active_filters: JSON.stringify(nextActive),
    });
  };

  const toggleSearchFilter = (filter: string) => {
    const nextActive = activeFilters.includes(filter)
      ? activeFilters.filter((f) => f !== filter)
      : [...activeFilters, filter];
    setActiveFilters(nextActive);
    void api.updateSettings({
      yt_active_filters: JSON.stringify(nextActive),
    });
  };

  const handleAddFilter = () => {
    const trimmed = newFilterInput.trim();
    if (!trimmed) return;
    const nextFilters = searchFilters.includes(trimmed)
      ? searchFilters
      : [...searchFilters, trimmed];
    const nextActive = activeFilters.includes(trimmed)
      ? activeFilters
      : [...activeFilters, trimmed];
    persistFilters(nextFilters, nextActive);
    setNewFilterInput("");
    setAddingFilter(false);
  };

  const handleRemoveFilter = (filter: string) => {
    const nextFilters = searchFilters.filter((f) => f !== filter);
    const nextActive = activeFilters.filter((f) => f !== filter);
    persistFilters(nextFilters, nextActive);
  };

  const loadDirectPreview = async (item: YoutubeSearchResult) => {
    setPreviewMode("direct");
    setPreviewVideoUrl(null);
    setPreviewAudioUrl(null);
    setPreviewError(null);
    setPreviewLoading(true);
    try {
      const res = await api.previewYoutube(item.url);
      setPreviewVideoUrl(res.video_url);
      setPreviewAudioUrl(res.audio_url);
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : t("admin.previewError")
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const handlePreview = (item: YoutubeSearchResult) => {
    setPreviewItem(item);
    setPreviewVideoUrl(null);
    setPreviewAudioUrl(null);
    setPreviewError(null);
    if (extractYoutubeId(item)) {
      setPreviewMode("embed");
      setPreviewLoading(false);
    } else {
      void loadDirectPreview(item);
    }
  };

  const closePreview = () => {
    setPreviewItem(null);
    setPreviewVideoUrl(null);
    setPreviewAudioUrl(null);
    setPreviewError(null);
    setPreviewLoading(false);
  };

  const isAiConfigured = Boolean(
    settings.ai_base_url?.trim() && settings.ai_model?.trim()
  );

  const runAiParseForDraft = async (title: string, artist: string) => {
    setAiParsing(true);
    setAiNotice(null);
    try {
      const parsed = await api.parseMetadataAi(title, artist);
      setDraftTitle(parsed.title);
      setDraftArtist(parsed.artist);
      setDraftLanguage(parsed.language);
    } catch (err) {
      setAiNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setAiParsing(false);
    }
  };

  const selectVideoForDownload = async (
    url: string,
    title: string,
    artist: string
  ) => {
    setProbedUrl(url);
    setRawMeta({ title, artist });
    setDraftTitle(title);
    setDraftArtist(artist);
    setDraftLanguage("");
    setAiNotice(null);

    if (isAiConfigured) {
      await runAiParseForDraft(title, artist);
    }
  };

  const handleYoutubeAction = async () => {
    const input = ytInput.trim();
    if (!input) return;
    setProbeError(null);

    if (URL_PATTERN.test(input)) {
      setProbing(true);
      try {
        const res = await api.probeYoutube(input);
        await selectVideoForDownload(res.url, res.title, res.artist);
      } catch (err) {
        setProbeError(err instanceof Error ? err.message : String(err));
      } finally {
        setProbing(false);
      }
    } else {
      setSearching(true);
      try {
        const effectiveQuery =
          activeFilters.length > 0
            ? `${input} ${activeFilters.join(" ")}`
            : input;
        const results = await api.searchYoutube(effectiveQuery, 10);
        setSearchResults(results);
      } catch (err) {
        setProbeError(err instanceof Error ? err.message : String(err));
      } finally {
        setSearching(false);
      }
    }
  };

  const handleDownload = async () => {
    if (!probedUrl || !draftTitle.trim()) return;
    await api.downloadYoutube({
      url: probedUrl,
      title: draftTitle.trim(),
      artist: draftArtist.trim(),
      language: draftLanguage.trim(),
    });
    setProbedUrl(null);
    setDraftTitle("");
    setDraftArtist("");
    setDraftLanguage("");
    setAiNotice(null);
  };

  const handleSaveSong = async (songId: number) => {
    await api.updateSong(songId, editTitle, editArtist, editLanguage);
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
    } finally {
      setEditAiParsing(false);
    }
  };

  const handleSelectSinger = async (singer: Singer) => {
    setSelectedSinger(singer);
    const rows = await api.getSingerHistory(singer.id);
    setHistory(rows);
  };

  const handleSaveAiSettings = async () => {
    await api.updateSettings({
      ai_base_url: aiBaseUrl.trim(),
      ai_api_key: aiApiKey.trim(),
      ai_model: aiModel.trim(),
    });
    setAiSaved(true);
    window.setTimeout(() => setAiSaved(false), 2000);
  };

  const availableLanguages = useMemo(
    () => collectAvailableLanguages(songs),
    [songs]
  );

  const filteredSongs = useMemo(
    () => filterSongs(songs, libSearch, libLangFilter),
    [songs, libSearch, libLangFilter]
  );

  const stageLang = settings.stage_language === "zh-TW" ? "zh-TW" : "en";
  const intermissionSec = (() => {
    const parsed = Number.parseInt(settings.intermission_sec ?? "5", 10);
    return Number.isFinite(parsed) ? Math.min(15, Math.max(0, parsed)) : 5;
  })();

  const renderBadge = (ok: boolean, version?: string | null) => (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
        ok
          ? "bg-emerald-500/15 text-emerald-400"
          : "bg-rose-500/15 text-rose-400"
      }`}
    >
      {ok ? (
        <CheckCircle2 className="h-3.5 w-3.5" />
      ) : (
        <XCircle className="h-3.5 w-3.5" />
      )}
      {ok ? version || t("admin.ok") : t("admin.missing")}
    </span>
  );

  const activeDownloadCount = downloads.filter(
    (d) => d.status !== "completed" && d.status !== "failed"
  ).length;
  const hasHealthIssue = health
    ? !(
        health.mpv.available &&
        health.rubberband_supported &&
        health.yt_dlp.available &&
        health.ffmpeg.available
      )
    : false;

  const tabs: Array<{
    id: AdminTab;
    label: string;
    icon: typeof Download;
    badge?: number;
    warning?: boolean;
  }> = [
    {
      id: "downloads",
      label: t("admin.tabDownloads"),
      icon: Download,
      badge: activeDownloadCount > 0 ? activeDownloadCount : undefined,
    },
    {
      id: "library",
      label: t("admin.tabLibrary"),
      icon: Music2,
      badge: songs.length,
    },
    {
      id: "singers",
      label: t("admin.tabSingers"),
      icon: Users,
      badge: singers.length,
    },
    {
      id: "settings",
      label: t("admin.tabSettings"),
      icon: Settings,
      warning: hasHealthIssue,
    },
  ];

  const isUrlInput = URL_PATTERN.test(ytInput.trim());

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      {/* Admin Section Tabs */}
      <div
        role="tablist"
        aria-label={t("nav.admin")}
        className="flex flex-wrap gap-2 border-b border-slate-800 pb-3"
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
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? "bg-indigo-600 text-white"
                  : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white"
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
              {tab.warning && (
                <span
                  className="h-2 w-2 rounded-full bg-rose-500"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* YouTube Search & Downloader */}
      {activeTab === "downloads" && (
        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{t("admin.youtubeTitle")}</h2>
            {isAiConfigured ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
                <Sparkles className="h-3.5 w-3.5" />
                {t("admin.aiAutoParseReady")}
              </span>
            ) : (
              <span className="text-xs text-slate-400">
                {t("admin.aiNotConfiguredHint")}
              </span>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleYoutubeAction();
            }}
            className="flex gap-2"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={ytInput}
                onChange={(e) => setYtInput(e.target.value)}
                placeholder={t("admin.youtubeSearchOrUrlPlaceholder")}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pr-8 pl-9 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              {ytInput && (
                <button
                  type="button"
                  onClick={() => setYtInput("")}
                  aria-label={t("mobile.clearSearch")}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={searching || probing || !ytInput.trim()}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
            >
              {probing
                ? t("admin.probing")
                : searching
                  ? t("admin.searching")
                  : isUrlInput
                    ? t("admin.probe")
                    : t("admin.searchYoutube")}
            </button>
          </form>

          {/* Customizable Search Filter Chips */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-400">
              {t("admin.searchFiltersLabel")}:
            </span>
            {searchFilters.map((filter) => {
              const isActive = activeFilters.includes(filter);
              return (
                <div
                  key={filter}
                  className={`inline-flex items-center rounded-full border text-xs font-medium transition ${
                    isActive
                      ? "border-indigo-500 bg-indigo-600/90 text-white"
                      : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleSearchFilter(filter)}
                    className="py-1 pl-2.5 pr-1.5"
                  >
                    {filter}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveFilter(filter)}
                    aria-label={t("admin.removeFilter", { filter })}
                    className={`rounded-r-full py-1 pl-1 pr-2 ${
                      isActive
                        ? "text-indigo-200 hover:text-white"
                        : "text-slate-500 hover:text-slate-200"
                    }`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}

            {addingFilter ? (
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={newFilterInput}
                  onChange={(e) => setNewFilterInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddFilter();
                    } else if (e.key === "Escape") {
                      setAddingFilter(false);
                      setNewFilterInput("");
                    }
                  }}
                  placeholder={t("admin.addFilterPlaceholder")}
                  autoFocus
                  className="w-40 rounded-full border border-indigo-500 bg-slate-950 px-2.5 py-1 text-xs text-white placeholder-slate-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddFilter}
                  className="rounded-full bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  {t("mobile.useName")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingFilter(false);
                    setNewFilterInput("");
                  }}
                  aria-label={t("mobile.close")}
                  className="rounded-full p-1 text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAddingFilter(true)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-700 px-2.5 py-1 text-xs text-slate-400 hover:border-slate-500 hover:text-slate-200"
              >
                <Plus className="h-3 w-3" />
                {t("admin.addFilter")}
              </button>
            )}
          </div>

          {probeError && <p className="text-xs text-rose-400">{probeError}</p>}

          {/* Editable Metadata + Download Panel */}
          {probedUrl && (
            <div className="space-y-3 rounded-lg border border-indigo-500/40 bg-slate-950/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-indigo-300">
                  {aiParsing
                    ? t("admin.aiParsing")
                    : t("admin.readyToDownload")}
                </span>
                {isAiConfigured && (
                  <button
                    type="button"
                    disabled={aiParsing}
                    onClick={() =>
                      void runAiParseForDraft(
                        rawMeta.title || draftTitle,
                        rawMeta.artist || draftArtist
                      )
                    }
                    className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t("admin.aiParse")}
                  </button>
                )}
              </div>
              {aiNotice && (
                <p className="text-xs text-amber-400">{aiNotice}</p>
              )}
              <div className="grid gap-3 md:grid-cols-4">
                <label className="text-xs text-slate-400">
                  {t("admin.songTitle")}
                  <input
                    type="text"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-white"
                  />
                </label>
                <label className="text-xs text-slate-400">
                  {t("admin.artist")}
                  <input
                    type="text"
                    value={draftArtist}
                    onChange={(e) => setDraftArtist(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-white"
                  />
                </label>
                <label className="text-xs text-slate-400">
                  {t("admin.language")}
                  <select
                    value={draftLanguage}
                    onChange={(e) => setDraftLanguage(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-white"
                  >
                    <option value="">{t("languages.unspecified")}</option>
                    {STANDARD_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {getLanguageLabel(t, lang)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={!draftTitle.trim() || aiParsing}
                    onClick={() => void handleDownload()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    <Download className="h-4 w-4" />
                    {t("admin.download")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* YouTube Search Results */}
          {searchResults.length > 0 && (
            <div className="space-y-2 pt-1">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {t("admin.searchResultsTitle")} ({searchResults.length})
              </h3>
              <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/40">
                {searchResults.map((item) => {
                  const isSelected = probedUrl === item.url;
                  return (
                    <li
                      key={item.url}
                      className={`flex items-center justify-between gap-3 p-3 ${
                        isSelected ? "bg-indigo-950/30" : ""
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        {item.thumbnail && (
                          <img
                            src={item.thumbnail}
                            alt=""
                            className="h-12 w-20 shrink-0 rounded object-cover"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-white">
                            {item.title}
                          </p>
                          <p className="truncate text-xs text-slate-400">
                            {item.uploader || t("admin.unknownUploader")} ·{" "}
                            {formatDuration(item.duration_sec)}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handlePreview(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                        >
                          <Play className="h-3.5 w-3.5" />
                          {t("admin.preview")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void selectVideoForDownload(
                              item.url,
                              item.title,
                              item.uploader
                            )
                          }
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                            isSelected
                              ? "bg-indigo-600 text-white"
                              : "border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                          }`}
                        >
                          {isSelected ? t("admin.selected") : t("admin.select")}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {downloads.length > 0 && (
            <div className="space-y-2 pt-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {t("admin.downloadsTitle")}
              </h3>
              {downloads.map((job) => (
                <div
                  key={job.job_id}
                  className="rounded-lg border border-slate-800 bg-slate-950/50 p-3"
                >
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-white">
                      {job.title}
                      {job.language && (
                        <span className="ml-2 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[11px] text-indigo-300">
                          {getLanguageLabel(t, job.language)}
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-slate-400">
                      {job.status === "completed"
                        ? t("admin.statusCompleted")
                        : job.status === "failed"
                          ? t("admin.statusFailed")
                          : `${t("admin.statusDownloading")} ${job.percent.toFixed(0)}% ${job.speed}`}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full transition-all ${
                        job.status === "failed"
                          ? "bg-rose-500"
                          : job.status === "completed"
                            ? "bg-emerald-500"
                            : "bg-indigo-500"
                      }`}
                      style={{ width: `${job.percent}%` }}
                    />
                  </div>
                  {job.error && (
                    <p className="mt-1 text-xs text-rose-400">{job.error}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* System & Settings */}
      {activeTab === "settings" && (
        <section className="grid gap-6 md:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                {t("admin.healthTitle")}
              </h2>
              <button
                type="button"
                onClick={() => void onRefreshHealth()}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t("admin.refreshHealth")}
              </button>
            </div>
            {health && (
              <ul className="space-y-2 text-sm">
                <li className="flex items-center justify-between">
                  <span>mpv</span>
                  {renderBadge(health.mpv.available, health.mpv.version)}
                </li>
                <li className="flex items-center justify-between">
                  <span>{t("admin.rubberband")}</span>
                  {renderBadge(health.rubberband_supported)}
                </li>
                <li className="flex items-center justify-between">
                  <span>yt-dlp</span>
                  {renderBadge(health.yt_dlp.available, health.yt_dlp.version)}
                </li>
                <li className="flex items-center justify-between">
                  <span>ffmpeg</span>
                  {renderBadge(health.ffmpeg.available, health.ffmpeg.version)}
                </li>
              </ul>
            )}
          </div>

          <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
            <div className="space-y-2">
              <h2 className="text-base font-semibold">
                {t("admin.stageLanguage")}
              </h2>
              <div className="flex gap-2">
                {(["en", "zh-TW"] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() =>
                      void api.updateSettings({ stage_language: code })
                    }
                    className={`rounded-lg px-4 py-2 text-sm font-medium ${
                      stageLang === code
                        ? "bg-indigo-600 text-white"
                        : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    {code === "en"
                      ? t("app.english")
                      : t("app.traditionalChinese")}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-slate-800 pt-3">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="intermission-sec"
                  className="text-sm font-semibold text-slate-200"
                >
                  {t("admin.intermissionTitle")}
                </label>
                <span className="font-mono text-xs font-semibold text-indigo-300">
                  {intermissionSec === 0
                    ? t("admin.intermissionOff")
                    : t("admin.intermissionSeconds", {
                        seconds: intermissionSec,
                      })}
                </span>
              </div>
              <input
                id="intermission-sec"
                type="range"
                min={0}
                max={15}
                step={1}
                value={intermissionSec}
                onChange={(e) =>
                  void api.updateSettings({ intermission_sec: e.target.value })
                }
                className="w-full cursor-pointer accent-indigo-500"
              />
              <p className="text-xs text-slate-400">
                {t("admin.intermissionHint")}
              </p>
            </div>
          </div>

          {/* AI Metadata Parser Settings */}
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-5 md:col-span-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-indigo-400" />
                <h2 className="text-base font-semibold">
                  {t("admin.aiSettingsTitle")}
                </h2>
              </div>
              {renderBadge(
                isAiConfigured,
                isAiConfigured ? t("admin.aiConfigured") : undefined
              )}
            </div>
            <p className="text-xs text-slate-400">
              {t("admin.aiSettingsHint")}
            </p>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="text-xs text-slate-400">
                {t("admin.aiBaseUrl")}
                <input
                  type="url"
                  value={aiBaseUrl}
                  onChange={(e) => setAiBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white placeholder-slate-600"
                />
              </label>
              <label className="text-xs text-slate-400">
                {t("admin.aiApiKey")}
                <input
                  type="password"
                  value={aiApiKey}
                  onChange={(e) => setAiApiKey(e.target.value)}
                  placeholder="sk-..."
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white placeholder-slate-600"
                />
              </label>
              <label className="text-xs text-slate-400">
                {t("admin.aiModel")}
                <input
                  type="text"
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  placeholder="gpt-4o-mini / gemini-2.5-flash"
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-white placeholder-slate-600"
                />
              </label>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void handleSaveAiSettings()}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-indigo-500"
              >
                {t("library.save")}
              </button>
              {aiSaved && (
                <span className="text-xs text-emerald-400">
                  {t("admin.aiSaved")}
                </span>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Song Library Management */}
      {activeTab === "library" && (
        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">
              {t("library.title")} ({filteredSongs.length}/{songs.length})
            </h2>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={libSearch}
              onChange={(e) => setLibSearch(e.target.value)}
              placeholder={t("library.searchPlaceholder")}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pr-8 pl-9 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            {libSearch && (
              <button
                type="button"
                onClick={() => setLibSearch("")}
                aria-label={t("mobile.clearSearch")}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <LanguageFilterPills
            t={t}
            languages={availableLanguages}
            selected={libLangFilter}
            onSelect={setLibLangFilter}
          />

          {filteredSongs.length === 0 ? (
            <p className="text-sm text-slate-400">
              {songs.length === 0 ? t("library.empty") : t("mobile.noResults")}
            </p>
          ) : (
            <ul className="divide-y divide-slate-800">
              {filteredSongs.map((song) => (
                <li
                  key={song.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                >
                  {editingSongId === song.id ? (
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-white"
                      />
                      <input
                        type="text"
                        value={editArtist}
                        onChange={(e) => setEditArtist(e.target.value)}
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-white"
                      />
                      <select
                        value={editLanguage}
                        onChange={(e) => setEditLanguage(e.target.value)}
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-white"
                      >
                        <option value="">{t("languages.unspecified")}</option>
                        {STANDARD_LANGUAGES.map((lang) => (
                          <option key={lang} value={lang}>
                            {getLanguageLabel(t, lang)}
                          </option>
                        ))}
                      </select>
                      {isAiConfigured && (
                        <button
                          type="button"
                          disabled={editAiParsing}
                          onClick={() => void handleAiParseEditSong()}
                          className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40"
                        >
                          <Sparkles className="h-3 w-3" />
                          {t("admin.aiParse")}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleSaveSong(song.id)}
                        className="rounded bg-indigo-600 px-3 py-1 text-xs text-white"
                      >
                        {t("library.save")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingSongId(null)}
                        className="rounded border border-slate-700 px-3 py-1 text-xs"
                      >
                        {t("library.cancel")}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div>
                        <p className="text-sm font-medium text-white">
                          {song.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span>
                            {song.artist} ·{" "}
                            {t("library.plays", { count: song.play_count })}
                          </span>
                          {song.language && (
                            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[11px] font-medium text-indigo-300">
                              {getLanguageLabel(t, song.language)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSongId(song.id);
                            setEditTitle(song.title);
                            setEditArtist(song.artist);
                            setEditLanguage(song.language);
                          }}
                          className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs hover:bg-slate-700"
                        >
                          {t("library.edit")}
                        </button>
                        <button
                          type="button"
                          onClick={() => void api.deleteSong(song.id)}
                          title={t("library.delete")}
                          className="rounded border border-slate-700 bg-slate-800 p-1.5 text-rose-400 hover:bg-slate-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Singers & Play History */}
      {activeTab === "singers" && (
        <section className="grid gap-6 rounded-xl border border-slate-800 bg-slate-900 p-5 md:grid-cols-2">
          <div>
            <h2 className="text-base font-semibold">
              {t("admin.singersTitle")} ({singers.length})
            </h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {singers.map((sg) => (
                <button
                  key={sg.id}
                  type="button"
                  onClick={() => void handleSelectSinger(sg)}
                  className={`rounded-lg px-3 py-1.5 text-sm ${
                    selectedSinger?.id === sg.id
                      ? "bg-indigo-600 text-white"
                      : "border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                  }`}
                >
                  {sg.name}
                </button>
              ))}
            </div>
          </div>

          <div>
            {!selectedSinger ? (
              <p className="text-sm text-slate-400">
                {t("admin.selectSingerHint")}
              </p>
            ) : history.length === 0 ? (
              <p className="text-sm text-slate-400">{t("admin.noHistory")}</p>
            ) : (
              <ul className="divide-y divide-slate-800 text-sm">
                {history.map((h) => (
                  <li
                    key={h.id}
                    className="flex items-center justify-between py-2"
                  >
                    <span>{h.song_title}</span>
                    <span className="text-xs text-slate-400">
                      {h.key_shift === 0
                        ? t("player.originalKey")
                        : h.key_shift > 0
                          ? `+${h.key_shift}`
                          : h.key_shift}{" "}
                      ·{" "}
                      {h.outcome === "completed"
                        ? t("admin.outcomeCompleted")
                        : t("admin.outcomeSkipped")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* YouTube Preview Modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={closePreview}
        >
          <div
            className="w-full max-w-2xl space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-base font-semibold text-white">
                  {previewItem.title}
                </h3>
                <p className="truncate text-xs text-slate-400">
                  {previewItem.uploader || t("admin.unknownUploader")} ·{" "}
                  {formatDuration(previewItem.duration_sec)}
                </p>
              </div>
              <button
                type="button"
                onClick={closePreview}
                aria-label={t("mobile.close")}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-black">
              {previewMode === "embed" && extractYoutubeId(previewItem) ? (
                <iframe
                  src={`https://www.youtube.com/embed/${extractYoutubeId(previewItem)}?autoplay=1&rel=0`}
                  title={previewItem.title}
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowFullScreen
                  className="h-full w-full border-0"
                />
              ) : previewLoading ? (
                <div className="flex items-center gap-2 text-sm text-slate-300">
                  <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
                  <span>{t("admin.previewLoading")}</span>
                </div>
              ) : previewError ? (
                <p className="px-4 text-center text-sm text-rose-400">
                  {previewError}
                </p>
              ) : previewVideoUrl ? (
                <>
                  <video
                    ref={previewVideoRef}
                    src={previewVideoUrl}
                    controls
                    autoPlay
                    muted={Boolean(previewAudioUrl)}
                    onPlay={() => {
                      const audio = previewAudioRef.current;
                      const video = previewVideoRef.current;
                      if (!audio || !video) return;
                      if (Math.abs(audio.currentTime - video.currentTime) > 0.2) {
                        audio.currentTime = video.currentTime;
                      }
                      void audio.play();
                    }}
                    onPause={() => {
                      previewAudioRef.current?.pause();
                    }}
                    onSeeked={() => {
                      const audio = previewAudioRef.current;
                      const video = previewVideoRef.current;
                      if (audio && video) {
                        audio.currentTime = video.currentTime;
                      }
                    }}
                    onRateChange={() => {
                      const audio = previewAudioRef.current;
                      const video = previewVideoRef.current;
                      if (audio && video) {
                        audio.playbackRate = video.playbackRate;
                      }
                    }}
                    onVolumeChange={() => {
                      const audio = previewAudioRef.current;
                      const video = previewVideoRef.current;
                      if (audio && video) {
                        audio.volume = video.volume;
                      }
                    }}
                    onWaiting={() => {
                      previewAudioRef.current?.pause();
                    }}
                    onPlaying={() => {
                      const audio = previewAudioRef.current;
                      const video = previewVideoRef.current;
                      if (!audio || !video) return;
                      if (Math.abs(audio.currentTime - video.currentTime) > 0.2) {
                        audio.currentTime = video.currentTime;
                      }
                      void audio.play();
                    }}
                    className="h-full w-full"
                  />
                  {previewAudioUrl && (
                    <audio ref={previewAudioRef} src={previewAudioUrl} />
                  )}
                </>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                {previewMode === "embed" ? (
                  <button
                    type="button"
                    onClick={() => void loadDirectPreview(previewItem)}
                    className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
                  >
                    {t("admin.useDirectStream")}
                  </button>
                ) : extractYoutubeId(previewItem) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewMode("embed");
                      setPreviewError(null);
                      setPreviewLoading(false);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
                  >
                    {t("admin.useYoutubePlayer")}
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closePreview}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
                >
                  {t("mobile.close")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const item = previewItem;
                    closePreview();
                    void selectVideoForDownload(
                      item.url,
                      item.title,
                      item.uploader
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                >
                  <Download className="h-4 w-4" />
                  {t("admin.selectToDownload")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
