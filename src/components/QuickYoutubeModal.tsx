import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Loader2, Mic2, Search, X } from "lucide-react";
import { api } from "../api/client";
import type { YoutubeSearchResult } from "../api/types";
import { formatDuration } from "./LanguageFilter";
import { Pagination } from "./Pagination";

interface Props {
  open: boolean;
  initialQuery: string;
  singerName: string;
  onClose: () => void;
}

const RESULTS_PER_PAGE = 5;

export function QuickYoutubeModal({
  open,
  initialQuery,
  singerName,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState(initialQuery);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<YoutubeSearchResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [downloadingUrl, setDownloadingUrl] = useState<string | null>(null);

  const runSearch = async (searchQuery: string) => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return;
    setSearching(true);
    setError(null);
    setPage(1);
    try {
      const items = await api.searchYoutube(trimmed, 15);
      setResults(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setResults([]);
    setError(null);
    setPage(1);
    if (initialQuery.trim()) {
      void runSearch(initialQuery);
    }
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const totalPages = Math.max(1, Math.ceil(results.length / RESULTS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pageItems = results.slice(
    (safePage - 1) * RESULTS_PER_PAGE,
    safePage * RESULTS_PER_PAGE
  );

  const handleDownloadAndQueue = async (item: YoutubeSearchResult) => {
    setDownloadingUrl(item.url);
    setError(null);
    try {
      await api.voiceConfirmDownload({
        url: item.url,
        title: item.title,
        uploader: item.uploader,
        singer_name: singerName,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloadingUrl(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col gap-4 rounded-2xl border border-slate-700/90 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">
              {t("youtube.quickModalTitle")}
            </h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
              <Mic2 className="h-3.5 w-3.5 text-indigo-400" />
              <span>{t("youtube.autoQueueFor", { singer: singerName })}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("mobile.close")}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query);
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("youtube.searchPlaceholder")}
              className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !query.trim()}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {searching ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Search className="h-4 w-4" />
            )}
            <span>{t("youtube.searchBtn")}</span>
          </button>
        </form>

        {error && (
          <p className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {searching ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
              <span>{t("youtube.searching")}</span>
            </div>
          ) : pageItems.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              {t("youtube.noResults")}
            </p>
          ) : (
            <ul className="divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/60">
              {pageItems.map((item) => {
                const busy = downloadingUrl === item.url;
                return (
                  <li
                    key={item.url}
                    className="flex items-center justify-between gap-3 p-3"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      {item.thumbnail && (
                        <img
                          src={item.thumbnail}
                          alt=""
                          className="h-12 w-20 shrink-0 rounded-lg object-cover"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">
                          {item.title}
                        </p>
                        <p className="truncate text-xs text-slate-400">
                          {item.uploader}
                          {item.duration_sec > 0 &&
                            ` · ${formatDuration(item.duration_sec)}`}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={downloadingUrl !== null}
                      onClick={() => void handleDownloadAndQueue(item)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>{t("youtube.downloadAndQueueBtn")}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Pagination
          page={safePage}
          totalPages={totalPages}
          totalItems={results.length}
          pageSize={RESULTS_PER_PAGE}
          onPageChange={setPage}
          size="sm"
        />
      </div>
    </div>
  );
}
