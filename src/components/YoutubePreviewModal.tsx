import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Loader2, X, Zap } from "lucide-react";
import { api } from "../api/client";
import type { YoutubeSearchResult } from "../api/types";
import { formatDuration } from "./LanguageFilter";

export function extractYoutubeIdFromUrl(url: string): string | null {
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

export function extractYoutubeId(item: {
  id?: string;
  url: string;
}): string | null {
  if (item.id && /^[a-zA-Z0-9_-]{11}$/.test(item.id)) {
    return item.id;
  }
  return extractYoutubeIdFromUrl(item.url);
}

interface YoutubePreviewModalProps {
  item: YoutubeSearchResult | null;
  onClose: () => void;
  onAction: (item: YoutubeSearchResult) => void;
  actionLabel: string;
  actionIcon?: "download" | "zap";
  actionDisabled?: boolean;
}

export function YoutubePreviewModal({
  item,
  onClose,
  onAction,
  actionLabel,
  actionIcon = "download",
  actionDisabled = false,
}: YoutubePreviewModalProps) {
  const { t } = useTranslation();
  const [previewMode, setPreviewMode] = useState<"embed" | "direct">("embed");
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const loadDirectPreview = async (target: YoutubeSearchResult) => {
    setPreviewMode("direct");
    setPreviewVideoUrl(null);
    setPreviewAudioUrl(null);
    setPreviewError(null);
    setPreviewLoading(true);
    try {
      const res = await api.previewYoutube(target.url);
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

  useEffect(() => {
    if (!item) {
      setPreviewVideoUrl(null);
      setPreviewAudioUrl(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    setPreviewVideoUrl(null);
    setPreviewAudioUrl(null);
    setPreviewError(null);
    if (extractYoutubeId(item)) {
      setPreviewMode("embed");
      setPreviewLoading(false);
    } else {
      void loadDirectPreview(item);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  if (!item) return null;

  const ytId = extractYoutubeId(item);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl space-y-4 rounded-t-2xl border border-slate-700 bg-slate-900 p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-white">
              {item.title}
            </h3>
            <p className="truncate text-xs text-slate-400">
              {item.uploader || t("admin.unknownUploader")} ·{" "}
              {formatDuration(item.duration_sec)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("mobile.close")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl bg-black">
          {previewMode === "embed" && ytId ? (
            <iframe
              src={`https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0`}
              title={item.title}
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
                onClick={() => void loadDirectPreview(item)}
                className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
              >
                {t("admin.useDirectStream")}
              </button>
            ) : ytId ? (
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
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
            >
              {t("mobile.close")}
            </button>
            <button
              type="button"
              disabled={actionDisabled}
              onClick={() => {
                onClose();
                onAction(item);
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {actionIcon === "zap" ? (
                <Zap className="h-4 w-4" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {actionLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
