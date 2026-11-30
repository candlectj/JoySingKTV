import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Link2,
  Loader2,
  Play,
  Plus,
  RotateCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type {
  DownloadJobView,
  Song,
  YoutubeSearchResult,
} from "../api/types";
import {
  formatDuration,
  getLanguageLabel,
  STANDARD_LANGUAGES,
} from "./LanguageFilter";
import {
  parseAiMetadataSchema,
  serializeSongMetadataMap,
} from "../utils/songMetadata";

interface Props {
  songs: Song[];
  downloads: DownloadJobView[];
  settings: Record<string, string>;
}

interface SelectedVideoMeta {
  url: string;
  id?: string;
  rawTitle: string;
  rawArtist: string;
  durationSec: number;
  thumbnail: string | null;
}

const URL_PATTERN = /^https?:\/\//i;
const DEFAULT_SEARCH_FILTERS = ["Karaoke", "KTV", "Instrumental", "伴奏"];
const DEFAULT_ACTIVE_FILTERS = ["Karaoke"];

function extractYoutubeIdFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host.includes("youtu.be")) {
      const seg = parsed.pathname.split("/").filter(Boolean)[0];
      return seg && /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    const v = parsed.searchParams.get("v");
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    const parts = parsed.pathname.split("/").filter(Boolean);
    const last = parts[parts.length - 1];
    return last && /^[a-zA-Z0-9_-]{11}$/.test(last) ? last : null;
  } catch {
    return null;
  }
}

function extractYoutubeId(item: { id?: string; url: string }): string | null {
  if (item.id && /^[a-zA-Z0-9_-]{11}$/.test(item.id)) {
    return item.id;
  }
  return extractYoutubeIdFromUrl(item.url);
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

export function YoutubeDownloader({ songs, downloads, settings }: Props) {
  const { t } = useTranslation();

  // Search & probe state
  const [ytInput, setYtInput] = useState("");
  const [searching, setSearching] = useState(false);
  const [probing, setProbing] = useState(false);
  const [searchResults, setSearchResults] = useState<YoutubeSearchResult[]>([]);
  const [probeError, setProbeError] = useState<string | null>(null);

  // Customizable search filters
  const [searchFilters, setSearchFilters] = useState<string[]>(() =>
    parseStringArraySetting(settings.yt_search_filters, DEFAULT_SEARCH_FILTERS)
  );
  const [activeFilters, setActiveFilters] = useState<string[]>(() =>
    parseStringArraySetting(settings.yt_active_filters, DEFAULT_ACTIVE_FILTERS)
  );
  const [addingFilter, setAddingFilter] = useState(false);
  const [newFilterInput, setNewFilterInput] = useState("");

  // Preview modal state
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
  const [selectedVideo, setSelectedVideo] = useState<SelectedVideoMeta | null>(
    null
  );
  const [draftTitle, setDraftTitle] = useState("");
  const [draftArtist, setDraftArtist] = useState("");
  const [draftLanguage, setDraftLanguage] = useState("");
  const [draftCustomMeta, setDraftCustomMeta] = useState<Record<string, string>>(
    {}
  );
  const customFields = useMemo(
    () => parseAiMetadataSchema(settings.ai_metadata_schema),
    [settings.ai_metadata_schema]
  );
  const [aiParsing, setAiParsing] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [submittingDownload, setSubmittingDownload] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileQueueExpanded, setMobileQueueExpanded] = useState(false);
  const aiRequestIdRef = useRef(0);
  const userEditedRef = useRef(false);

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

  // Duplicate detection lookup against existing library songs
  const { libraryYoutubeIds, libraryUrls } = useMemo(() => {
    const ids = new Set<string>();
    const urls = new Set<string>();
    for (const song of songs) {
      if (!song.youtube_url) continue;
      urls.add(song.youtube_url.trim());
      const ytId = extractYoutubeIdFromUrl(song.youtube_url);
      if (ytId) ids.add(ytId);
    }
    return { libraryYoutubeIds: ids, libraryUrls: urls };
  }, [songs]);

  const isInLibrary = (url: string, id?: string): boolean => {
    if (libraryUrls.has(url.trim())) return true;
    const resolvedId = extractYoutubeId({ id, url });
    return resolvedId ? libraryYoutubeIds.has(resolvedId) : false;
  };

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
    const reqId = ++aiRequestIdRef.current;
    setAiParsing(true);
    setAiNotice(null);
    try {
      const parsed = await api.parseMetadataAi(title, artist);
      if (reqId !== aiRequestIdRef.current || userEditedRef.current) return;
      setDraftTitle(parsed.title);
      setDraftArtist(parsed.artist);
      setDraftLanguage(parsed.language);
      setDraftCustomMeta(parsed.custom ?? {});
    } catch (err) {
      if (reqId !== aiRequestIdRef.current) return;
      setAiNotice(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === aiRequestIdRef.current) {
        setAiParsing(false);
      }
    }
  };

  const cancelAiParse = () => {
    aiRequestIdRef.current += 1;
    setAiParsing(false);
  };

  const selectVideoForDownload = (meta: SelectedVideoMeta) => {
    aiRequestIdRef.current += 1;
    userEditedRef.current = false;
    setSelectedVideo(meta);
    setDraftTitle(meta.rawTitle);
    setDraftArtist(meta.rawArtist);
    setDraftLanguage("");
    setDraftCustomMeta({});
    setAiNotice(null);
    setAiParsing(false);
    setMobileSheetOpen(true);

    if (isAiConfigured) {
      void runAiParseForDraft(meta.rawTitle, meta.rawArtist);
    }
  };

  const clearSelection = () => {
    aiRequestIdRef.current += 1;
    userEditedRef.current = false;
    setAiParsing(false);
    setSelectedVideo(null);
    setMobileSheetOpen(false);
    setDraftTitle("");
    setDraftArtist("");
    setDraftLanguage("");
    setDraftCustomMeta({});
    setAiNotice(null);
  };

  const handleYoutubeAction = async () => {
    const input = ytInput.trim();
    if (!input) return;
    setProbeError(null);

    if (URL_PATTERN.test(input)) {
      setProbing(true);
      try {
        const res = await api.probeYoutube(input);
        selectVideoForDownload({
          url: res.url,
          rawTitle: res.title,
          rawArtist: res.artist,
          durationSec: res.duration_sec,
          thumbnail: res.thumbnail,
        });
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
    if (!selectedVideo || !draftTitle.trim() || submittingDownload) return;
    setSubmittingDownload(true);
    try {
      await api.downloadYoutube({
        url: selectedVideo.url,
        title: draftTitle.trim(),
        artist: draftArtist.trim(),
        language: draftLanguage.trim(),
        metadata_json: serializeSongMetadataMap(draftCustomMeta),
      });
      clearSelection();
    } finally {
      setSubmittingDownload(false);
    }
  };

  const handleRetryJob = async (job: DownloadJobView) => {
    await api.dismissDownloadJob(job.job_id);
    await api.downloadYoutube({
      url: job.url,
      title: job.title,
      artist: job.artist,
      language: job.language,
      metadata_json: job.metadata_json,
    });
  };

  const handleDismissJob = (jobId: string) => {
    void api.dismissDownloadJob(jobId);
  };

  const visibleDownloads = downloads;

  const hasFinishedDownloads = visibleDownloads.some(
    (job) => job.status === "completed" || job.status === "failed"
  );

  const activeDownloadsCount = visibleDownloads.filter(
    (job) => job.status === "downloading"
  ).length;

  const handleClearFinished = () => {
    void api.clearFinishedDownloads();
  };

  const isUrlInput = URL_PATTERN.test(ytInput.trim());
  const selectedInLibrary = selectedVideo
    ? isInLibrary(selectedVideo.url, selectedVideo.id)
    : false;

  const activeDownloads = visibleDownloads.filter(
    (job) => job.status === "downloading"
  );
  const averageActivePercent =
    activeDownloads.length > 0
      ? activeDownloads.reduce((sum, job) => sum + job.percent, 0) /
        activeDownloads.length
      : 0;

  const renderMetadataCardContent = () => {
    if (!selectedVideo) return null;
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-300">
            {aiParsing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {aiParsing ? t("admin.aiParsing") : t("admin.readyToDownload")}
          </span>
          <div className="flex items-center gap-1.5">
            {aiParsing ? (
              <button
                type="button"
                onClick={cancelAiParse}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
              >
                {t("admin.skipAi")}
              </button>
            ) : (
              isAiConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    userEditedRef.current = false;
                    void runAiParseForDraft(
                      selectedVideo.rawTitle || draftTitle,
                      selectedVideo.rawArtist || draftArtist
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {t("admin.aiParse")}
                </button>
              )
            )}
            <button
              type="button"
              onClick={clearSelection}
              aria-label={t("admin.clearSelection")}
              title={t("admin.clearSelection")}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Selected Video Preview Strip */}
        <div className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
          <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded bg-slate-800">
            {selectedVideo.thumbnail ? (
              <img
                src={selectedVideo.thumbnail}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-slate-500">
                <Film className="h-5 w-5" />
              </div>
            )}
            {selectedVideo.durationSec > 0 && (
              <span className="absolute right-1 bottom-1 rounded bg-black/80 px-1 py-0.5 text-[10px] font-medium text-slate-100 tabular-nums">
                {formatDuration(selectedVideo.durationSec)}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-xs font-medium text-slate-200">
              {selectedVideo.rawTitle}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-slate-400">
              {selectedVideo.rawArtist || t("admin.unknownUploader")}
            </p>
          </div>
        </div>

        {selectedInLibrary && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>{t("admin.alreadyInLibraryHint")}</span>
          </div>
        )}

        {aiNotice && <p className="text-xs text-amber-400">{aiNotice}</p>}

        <div className="space-y-3">
          <label className="block text-xs text-slate-400">
            {t("admin.songTitle")}
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => {
                userEditedRef.current = true;
                setDraftTitle(e.target.value);
              }}
              className={`mt-1 w-full rounded-lg border bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none ${
                aiParsing && !userEditedRef.current
                  ? "animate-pulse border-indigo-500/50"
                  : "border-slate-700"
              }`}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-slate-400">
              {t("admin.artist")}
              <input
                type="text"
                value={draftArtist}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setDraftArtist(e.target.value);
                }}
                className={`mt-1 w-full rounded-lg border bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none ${
                  aiParsing && !userEditedRef.current
                    ? "animate-pulse border-indigo-500/50"
                    : "border-slate-700"
                }`}
              />
            </label>
            <label className="block text-xs text-slate-400">
              {t("admin.language")}
              <select
                value={draftLanguage}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setDraftLanguage(e.target.value);
                }}
                className={`mt-1 w-full rounded-lg border bg-slate-950 px-2.5 py-1.5 text-sm text-white focus:border-indigo-500 focus:outline-none ${
                  aiParsing && !userEditedRef.current
                    ? "animate-pulse border-indigo-500/50"
                    : "border-slate-700"
                }`}
              >
                <option value="">{t("languages.unspecified")}</option>
                {STANDARD_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {getLanguageLabel(t, lang)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {customFields.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              {customFields.map((field) => (
                <label key={field.key} className="block text-xs text-slate-400">
                  {field.label || field.key}
                  <input
                    type="text"
                    value={draftCustomMeta[field.key] ?? ""}
                    onChange={(e) => {
                      userEditedRef.current = true;
                      const val = e.target.value;
                      setDraftCustomMeta((prev) => ({
                        ...prev,
                        [field.key]: val,
                      }));
                    }}
                    placeholder={field.key}
                    className={`mt-1 w-full rounded-lg border bg-slate-950 px-3 py-1.5 text-sm text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none ${
                      aiParsing && !userEditedRef.current
                        ? "animate-pulse border-indigo-500/50"
                        : "border-slate-700"
                    }`}
                  />
                </label>
              ))}
            </div>
          )}
          <button
            type="button"
            disabled={!draftTitle.trim() || submittingDownload}
            onClick={() => void handleDownload()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            {submittingDownload ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {t("admin.download")}
          </button>
        </div>
      </div>
    );
  };

  const renderDownloadQueueItems = () => (
    <div className="space-y-2.5">
      {visibleDownloads.map((job) => (
        <div
          key={job.job_id}
          className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-medium text-white">
                  {job.title}
                </span>
                {job.language && (
                  <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                    {getLanguageLabel(t, job.language)}
                  </span>
                )}
              </div>
              {job.artist && (
                <p className="truncate text-xs text-slate-400">{job.artist}</p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {job.status === "failed" && (
                <button
                  type="button"
                  onClick={() => void handleRetryJob(job)}
                  aria-label={t("admin.retryDownload")}
                  title={t("admin.retryDownload")}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
              )}
              {(job.status === "completed" || job.status === "failed") && (
                <button
                  type="button"
                  onClick={() => handleDismissJob(job.job_id)}
                  aria-label={t("admin.dismissJob")}
                  title={t("admin.dismissJob")}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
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

          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
            <span>
              {job.status === "completed"
                ? t("admin.statusCompleted")
                : job.status === "failed"
                  ? t("admin.statusFailed")
                  : `${t("admin.statusDownloading")} ${job.percent.toFixed(0)}%`}
            </span>
            {job.status === "downloading" && (
              <span>
                {[job.speed, job.eta ? `ETA ${job.eta}` : ""]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </div>

          {job.error && (
            <p className="mt-1 text-xs text-rose-400">{job.error}</p>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <>
      {/* Mobile Top Collapsible Download Queue Banner */}
      {visibleDownloads.length > 0 && (
        <section className="mb-4 rounded-xl border border-slate-800 bg-slate-900 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileQueueExpanded((prev) => !prev)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                {activeDownloadsCount > 0 ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                )}
                <span className="truncate text-sm font-medium text-white">
                  {activeDownloadsCount > 0
                    ? `${t("admin.mobileQueueSummary", { count: activeDownloadsCount })} · ${averageActivePercent.toFixed(0)}%`
                    : t("admin.mobileQueueRecent", {
                        count: visibleDownloads.length,
                      })}
                </span>
              </div>
              {activeDownloadsCount > 0 && (
                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-indigo-500 transition-all"
                    style={{ width: `${averageActivePercent}%` }}
                  />
                </div>
              )}
            </div>
            {mobileQueueExpanded ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
            )}
          </button>

          {mobileQueueExpanded && (
            <div className="space-y-3 border-t border-slate-800 px-4 py-3">
              {hasFinishedDownloads && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleClearFinished}
                    className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {t("admin.clearFinished")}
                  </button>
                </div>
              )}
              {renderDownloadQueueItems()}
            </div>
          )}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left Column: Search / URL Input + Results */}
        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">
              {t("admin.youtubeTitle")}
            </h2>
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
              {isUrlInput ? (
                <Link2 className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-indigo-400" />
              ) : (
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              )}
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
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
            >
              {(searching || probing) && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              {probing
                ? t("admin.probing")
                : searching
                  ? t("admin.searching")
                  : isUrlInput
                    ? t("admin.probe")
                    : t("admin.searchYoutube")}
            </button>
          </form>

          {/* Search Filter Chips (hidden when a URL is entered) */}
          {isUrlInput ? (
            <p className="flex items-center gap-1.5 text-xs text-indigo-300">
              <Link2 className="h-3.5 w-3.5 shrink-0" />
              {t("admin.urlDetectedHint")}
            </p>
          ) : (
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
          )}

          {probeError && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {probeError}
            </p>
          )}

          {/* YouTube Search Results */}
          {searchResults.length > 0 ? (
            <div className="space-y-2 pt-1">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {t("admin.searchResultsTitle")} ({searchResults.length})
              </h3>
              <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/40">
                {searchResults.map((item) => {
                  const isSelected = selectedVideo?.url === item.url;
                  const alreadyInLibrary = isInLibrary(item.url, item.id);
                  return (
                    <li
                      key={item.url}
                      className={`flex flex-col gap-3 p-3 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                        isSelected
                          ? "bg-indigo-950/40 ring-1 ring-inset ring-indigo-500/40"
                          : "hover:bg-slate-900/60"
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded bg-slate-800">
                          {item.thumbnail ? (
                            <img
                              src={item.thumbnail}
                              alt=""
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-slate-500">
                              <Film className="h-5 w-5" />
                            </div>
                          )}
                          {item.duration_sec > 0 && (
                            <span className="absolute right-1 bottom-1 rounded bg-black/80 px-1 py-0.5 text-[10px] font-medium text-slate-100 tabular-nums">
                              {formatDuration(item.duration_sec)}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-2 text-sm font-medium text-white">
                            {item.title}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                            <span className="truncate">
                              {item.uploader || t("admin.unknownUploader")}
                            </span>
                            {alreadyInLibrary && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                {t("admin.inLibrary")}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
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
                            selectVideoForDownload({
                              url: item.url,
                              id: item.id,
                              rawTitle: item.title,
                              rawArtist: item.uploader,
                              durationSec: item.duration_sec,
                              thumbnail: item.thumbnail,
                            })
                          }
                          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium ${
                            isSelected
                              ? "bg-indigo-600 text-white"
                              : "border border-indigo-500/40 bg-indigo-600/20 text-indigo-200 hover:bg-indigo-600 hover:text-white"
                          }`}
                        >
                          <Download className="h-3.5 w-3.5" />
                          {t("admin.download")}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            !searching && (
              <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/30 px-4 py-8 text-center">
                <Search className="mx-auto h-7 w-7 text-slate-600" />
                <p className="mt-2 text-sm font-medium text-slate-300">
                  {t("admin.searchEmptyTitle")}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {t("admin.searchEmptyHint")}
                </p>
              </div>
            )
          )}
        </section>

        {/* Right Sticky Column (Desktop): Selected Video Metadata + Download Queue */}
        <aside className="hidden space-y-4 lg:sticky lg:top-6 lg:col-span-5 lg:block">
          {/* Metadata & Download Card */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            {selectedVideo ? (
              renderMetadataCardContent()
            ) : (
              <div className="py-4 text-center">
                <Download className="mx-auto h-7 w-7 text-slate-600" />
                <p className="mt-2 text-sm font-medium text-slate-300">
                  {t("admin.noVideoSelectedTitle")}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {t("admin.noVideoSelectedHint")}
                </p>
              </div>
            )}
          </section>

          {/* Download Queue Card */}
          <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {t("admin.downloadsTitle")}
                </h3>
                {activeDownloadsCount > 0 && (
                  <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[11px] font-semibold text-indigo-300">
                    {activeDownloadsCount}
                  </span>
                )}
              </div>
              {hasFinishedDownloads && (
                <button
                  type="button"
                  onClick={handleClearFinished}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("admin.clearFinished")}
                </button>
              )}
            </div>

            {visibleDownloads.length === 0 ? (
              <p className="py-2 text-xs text-slate-500">
                {t("admin.noDownloadsYet")}
              </p>
            ) : (
              renderDownloadQueueItems()
            )}
          </section>
        </aside>
      </div>

      {/* Mobile Bottom Sheet for Selected Video Metadata & Download */}
      {selectedVideo && mobileSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 lg:hidden"
          role="dialog"
          aria-modal="true"
          onClick={clearSelection}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border-t border-slate-700 bg-slate-900 p-5 pb-8 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-700" />
            {renderMetadataCardContent()}
          </div>
        </div>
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
                    selectVideoForDownload({
                      url: item.url,
                      id: item.id,
                      rawTitle: item.title,
                      rawArtist: item.uploader,
                      durationSec: item.duration_sec,
                      thumbnail: item.thumbnail,
                    });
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
    </>
  );
}
