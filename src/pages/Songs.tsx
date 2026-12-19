import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { Disc3, Download, Mic2, Music2 } from "lucide-react";
import type {
  ArtistSummary,
  DownloadJobView,
  Singer,
  Song,
} from "../api/types";
import { SongLibraryManager } from "../components/SongLibraryManager";
import { YoutubeDownloader } from "../components/YoutubeDownloader";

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

  const activeDownloadCount = downloads.filter(
    (d) => d.status !== "completed" && d.status !== "failed"
  ).length;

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
        <SongLibraryManager
          songs={songs}
          artists={artists}
          settings={settings}
          effectiveSinger={effectiveSinger}
          onGoToYoutube={(query) => {
            const next: Record<string, string> = { tab: "youtube" };
            if (query) next.q = query;
            setSearchParams(next);
          }}
        />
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
    </main>
  );
}
