import { useTranslation } from "react-i18next";
import { Download, Search } from "lucide-react";

interface Props {
  totalSongs: number;
  searchQuery: string;
  isHistoryMode?: boolean;
  loadingHistory?: boolean;
  hasMatchedSinger?: boolean;
  onGoToYoutube: (query: string) => void;
  className?: string;
}

/**
 * Shared empty-state panel for song pickers and library search, offering a
 * direct shortcut to YouTube download when a search yields no local matches
 * or when the library is empty.
 */
export function SongSearchEmptyState({
  totalSongs,
  searchQuery,
  isHistoryMode = false,
  loadingHistory = false,
  hasMatchedSinger = false,
  onGoToYoutube,
  className = "",
}: Props) {
  const { t } = useTranslation();
  const trimmedQuery = searchQuery.trim();

  let message: string;
  if (totalSongs === 0) {
    message = t("library.empty");
  } else if (isHistoryMode) {
    message = loadingHistory
      ? t("discovery.loadingHistory")
      : hasMatchedSinger
        ? t("discovery.historyEmpty")
        : t("discovery.historyGuestHint");
  } else {
    message = t("mobile.noResults");
  }

  const showYoutubeCta =
    !(isHistoryMode && loadingHistory) &&
    (trimmedQuery.length > 0 || totalSongs === 0);

  return (
    <div
      className={`flex flex-col items-center justify-center gap-3 text-center ${className}`}
    >
      <p className="text-sm text-slate-400">{message}</p>
      {showYoutubeCta && (
        <button
          type="button"
          onClick={() => onGoToYoutube(trimmedQuery)}
          className="inline-flex max-w-full items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 active:scale-[0.99]"
        >
          {trimmedQuery.length > 0 ? (
            <Search className="h-4 w-4 shrink-0" />
          ) : (
            <Download className="h-4 w-4 shrink-0" />
          )}
          <span className="truncate">
            {trimmedQuery.length > 0
              ? t("mobile.searchOnYoutube", { query: trimmedQuery })
              : t("mobile.goToYoutubeDownloader")}
          </span>
        </button>
      )}
    </div>
  );
}
