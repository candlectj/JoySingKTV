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
  Pencil,
  Play,
  RotateCw,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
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
import { Pagination } from "./Pagination";
import { serializeSongMetadataMap } from "../utils/songMetadata";

interface Props {
  songs: Song[];
  downloads: DownloadJobView[];
  settings: Record<string, string>;
  initialQuery?: string;
  autoSearchKey?: number | string;
  singerName?: string;
}

const RESULTS_PER_PAGE = 5;

interface SelectedVideoMeta {
  url: string;
  id?: string;
  rawTitle: string;
  rawArtist: string;
  durationSec: number;
  thumbnail: string | null;
}

const URL_PATTERN = /^https?:\/\//i;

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

export function YoutubeDownloader({
  songs,
  downloads,
  settings,
  initialQuery,
  autoSearchKey,
  singerName,
}: Props) {
  const { t } = useTranslation();

  // Search & probe state
  const [ytInput, setYtInput] = useState(() => initialQuery?.trim() ?? "");
  const [searching, setSearching] = useState(false);
  const [probing, setProbing] = useState(false);
  const [searchResults, setSearchResults] = useState<YoutubeSearchResult[]>([]);
  const [resultsPage, setResultsPage] = useState(1);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [quickDownloadingUrl, setQuickDownloadingUrl] = useState<string | null>(
    null
  );
  const lastAutoSearchRef = useRef<string | null>(null);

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
  const [aiParsing, setAiParsing] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [submittingDownload, setSubmittingDownload] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileQueueExpanded, setMobileQueueExpanded] = useState(false);
  const aiRequestIdRef = useRef(0);
  const userEditedRef = useRef(false);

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
    setAiNotice(null);
  };

  const runYoutubeAction = async (rawInput: string) => {
    const input = rawInput.trim();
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
      setResultsPage(1);
      try {
        const results = await api.searchYoutube(input, 20);
        setSearchResults(results);
      } catch (err) {
        setProbeError(err instanceof Error ? err.message : String(err));
      } finally {
        setSearching(false);
      }
    }
  };

  const handleYoutubeAction = async () => {
    await runYoutubeAction(ytInput);
  };

  useEffect(() => {
    const trimmed = initialQuery?.trim() ?? "";
    if (!trimmed) return;
    const triggerKey = `${autoSearchKey ?? ""}\0${trimmed}`;
    if (lastAutoSearchRef.current === triggerKey) return;
    lastAutoSearchRef.current = triggerKey;
    setYtInput(trimmed);
    void runYoutubeAction(trimmed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery, autoSearchKey]);

  const handleQuickDownload = async (item: YoutubeSearchResult) => {
    if (quickDownloadingUrl) return;
    setQuickDownloadingUrl(item.url);
    setProbeError(null);
    try {
      let title = item.title.trim() || "Untitled";
      let artist = item.uploader.trim();
      let language = "";
      let artistType: string | undefined;
      let metadataJson = serializeSongMetadataMap({});

      if (isAiConfigured) {
        try {
          const parsed = await api.parseMetadataAi(item.title, item.uploader);
          if (parsed.title.trim()) title = parsed.title.trim();
          artist = parsed.artist.trim();
          language = parsed.language.trim();
          artistType = parsed.artist_type?.trim() || undefined;
          metadataJson = serializeSongMetadataMap(parsed.custom ?? {});
        } catch {
          // Fall back to raw metadata if AI parsing fails
        }
      }

      await api.downloadYoutube({
        url: item.url,
        title,
        artist,
        language,
        metadata_json: metadataJson,
        artist_type: artistType,
        singer_name: singerName?.trim() || undefined,
      });
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : String(err));
    } finally {
      setQuickDownloadingUrl(null);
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
        metadata_json: serializeSongMetadataMap({}),
        singer_name: singerName?.trim() || undefined,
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
      singer_name: singerName?.trim() || undefined,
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

  const hasAsideContent = Boolean(selectedVideo) || visibleDownloads.length > 0;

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
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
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
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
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
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Selected Video Preview Strip */}
        <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
          <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-lg bg-slate-800">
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
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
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
              className={`mt-1 min-h-[44px] w-full rounded-xl border bg-slate-950 px-3 py-2 text-base text-white focus:border-indigo-500 focus:outline-none sm:min-h-0 sm:text-sm ${
                aiParsing && !userEditedRef.current
                  ? "animate-pulse border-indigo-500/50"
                  : "border-slate-700"
              }`}
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs text-slate-400">
              {t("admin.artist")}
              <input
                type="text"
                value={draftArtist}
                onChange={(e) => {
                  userEditedRef.current = true;
                  setDraftArtist(e.target.value);
                }}
                className={`mt-1 min-h-[44px] w-full rounded-xl border bg-slate-950 px-3 py-2 text-base text-white focus:border-indigo-500 focus:outline-none sm:min-h-0 sm:text-sm ${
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
                className={`mt-1 min-h-[44px] w-full rounded-xl border bg-slate-950 px-2.5 py-2 text-base text-white focus:border-indigo-500 focus:outline-none sm:min-h-0 sm:text-sm ${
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
          <button
            type="button"
            disabled={!draftTitle.trim() || submittingDownload}
            onClick={() => void handleDownload()}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            {submittingDownload ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {t("youtube.downloadAndQueueBtn")}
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
          className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
        >
          <div className="flex items-start justify-between gap-2 text-sm">
            <div className="min-w-0 flex-1">
              <span className="block truncate font-medium text-white">
                {job.title}
              </span>
              {job.artist && (
                <span className="block truncate text-xs text-slate-400">
                  {job.artist}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {job.status === "failed" && (
                <button
                  type="button"
                  onClick={() => void handleRetryJob(job)}
                  title={t("admin.retryDownload")}
                  aria-label={t("admin.retryDownload")}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <RotateCw className="h-3 w-3" />
                  {t("admin.retryDownload")}
                </button>
              )}
              {(job.status === "completed" || job.status === "failed") && (
                <button
                  type="button"
                  onClick={() => handleDismissJob(job.job_id)}
                  title={t("admin.dismissJob")}
                  aria-label={t("admin.dismissJob")}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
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

          <div className="mt-1.5 flex items-center justify-between text-xs text-slate-400">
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
        <section className="mb-4 rounded-2xl border border-slate-800 bg-slate-900 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileQueueExpanded((prev) => !prev)}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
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

      <div
        className={
          hasAsideContent
            ? "grid gap-6 lg:grid-cols-12 lg:items-start"
            : "mx-auto max-w-4xl"
        }
      >
        {/* Main Column: Search / URL Input + Results */}
        <section
          className={`space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-5 ${
            hasAsideContent ? "lg:col-span-7" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">
              {t("admin.youtubeTitle")}
            </h2>
            {isAiConfigured && (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
                <Sparkles className="h-3 w-3" />
                {t("admin.aiAutoParseReady")}
              </span>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleYoutubeAction();
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <div className="relative flex-1">
              {isUrlInput ? (
                <Link2 className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-indigo-400" />
              ) : (
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              )}
              <input
                type="text"
                value={ytInput}
                onChange={(e) => setYtInput(e.target.value)}
                placeholder={t("admin.youtubeSearchOrUrlPlaceholder")}
                className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pr-10 pl-10 text-base text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none sm:text-sm"
              />
              {ytInput && (
                <button
                  type="button"
                  onClick={() => setYtInput("")}
                  aria-label={t("mobile.clearSearch")}
                  className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={searching || probing || !ytInput.trim()}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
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

          {isUrlInput && (
            <p className="flex items-center gap-1.5 text-xs text-indigo-300">
              <Link2 className="h-3.5 w-3.5 shrink-0" />
              {t("admin.urlDetectedHint")}
            </p>
          )}

          {probeError && (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
              {probeError}
            </p>
          )}

          {/* YouTube Search Results */}
          {searchResults.length > 0 ? (
            (() => {
              const totalResultPages = Math.max(
                1,
                Math.ceil(searchResults.length / RESULTS_PER_PAGE)
              );
              const safeResultsPage = Math.min(resultsPage, totalResultPages);
              const pagedResults = searchResults.slice(
                (safeResultsPage - 1) * RESULTS_PER_PAGE,
                safeResultsPage * RESULTS_PER_PAGE
              );
              return (
                <div className="space-y-2.5 pt-1">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    {t("admin.searchResultsTitle")} ({searchResults.length})
                  </h3>
                  <ul className="space-y-2.5">
                    {pagedResults.map((item) => {
                  const isSelected = selectedVideo?.url === item.url;
                  const alreadyInLibrary = isInLibrary(item.url, item.id);
                  const isQuickDownloading = quickDownloadingUrl === item.url;
                  return (
                    <li
                      key={item.url}
                      className={`rounded-xl border p-3 transition-colors ${
                        isSelected
                          ? "border-indigo-500/50 bg-indigo-950/30"
                          : "border-slate-800 bg-slate-950/50 hover:border-slate-700"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => handlePreview(item)}
                          aria-label={t("admin.preview")}
                          className="group relative aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-slate-800 sm:w-32"
                        >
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
                          <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition group-hover:bg-black/45">
                            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white shadow">
                              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                            </span>
                          </span>
                          {item.duration_sec > 0 && (
                            <span className="absolute right-1 bottom-1 rounded bg-black/80 px-1 py-0.5 text-[10px] font-medium text-slate-100 tabular-nums">
                              {formatDuration(item.duration_sec)}
                            </span>
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-2 text-sm font-medium leading-snug text-white">
                            {item.title}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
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

                      <div className="mt-3 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={Boolean(quickDownloadingUrl)}
                          onClick={() => void handleQuickDownload(item)}
                          className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600/90 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 sm:flex-initial sm:px-3.5"
                        >
                          {isQuickDownloading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Zap className="h-3.5 w-3.5" />
                          )}
                          {t("admin.quickDownload")}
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
                          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold ${
                            isSelected
                              ? "bg-indigo-600 text-white"
                              : "border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                          }`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          {t("youtube.reviewBtn")}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <Pagination
                page={safeResultsPage}
                totalPages={totalResultPages}
                totalItems={searchResults.length}
                pageSize={RESULTS_PER_PAGE}
                onPageChange={setResultsPage}
                size="sm"
              />
            </div>
              );
            })()
          ) : (
            !searching && (
              <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/30 px-4 py-8 text-center">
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

        {/* Right Sticky Column (Desktop): Only shown when needed */}
        {hasAsideContent && (
          <aside className="hidden space-y-4 lg:sticky lg:top-6 lg:col-span-5 lg:block">
            {selectedVideo && (
              <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                {renderMetadataCardContent()}
              </section>
            )}

            {visibleDownloads.length > 0 && (
              <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-5">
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
                {renderDownloadQueueItems()}
              </section>
            )}
          </aside>
        )}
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
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border-t border-slate-700 bg-slate-900 p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl"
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
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
          onClick={closePreview}
        >
          <div
            className="w-full max-w-2xl space-y-4 rounded-t-2xl border border-slate-700 bg-slate-900 p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl sm:p-5"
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
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl bg-black">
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
                    className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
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
                    className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
                  >
                    {t("admin.useYoutubePlayer")}
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closePreview}
                  className="min-h-[42px] rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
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
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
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
