import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckCircle2,
  Download,
  Music2,
  RefreshCw,
  Settings,
  Trash2,
  Users,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import type {
  DownloadJobView,
  HealthReport,
  PlayHistoryEntry,
  Singer,
  Song,
} from "../api/types";

type AdminTab = "downloads" | "library" | "singers" | "settings";

interface Props {
  songs: Song[];
  singers: Singer[];
  downloads: DownloadJobView[];
  health: HealthReport | null;
  settings: Record<string, string>;
  onRefreshHealth: () => Promise<void>;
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
  const [ytUrl, setYtUrl] = useState("");
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftArtist, setDraftArtist] = useState("");
  const [probedUrl, setProbedUrl] = useState<string | null>(null);

  const [editingSongId, setEditingSongId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editArtist, setEditArtist] = useState("");

  const [selectedSinger, setSelectedSinger] = useState<Singer | null>(null);
  const [history, setHistory] = useState<PlayHistoryEntry[]>([]);

  const handleProbe = async () => {
    const url = ytUrl.trim();
    if (!url) return;
    setProbing(true);
    setProbeError(null);
    try {
      const res = await api.probeYoutube(url);
      setProbedUrl(res.url);
      setDraftTitle(res.title);
      setDraftArtist(res.artist);
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  const handleDownload = async () => {
    if (!probedUrl || !draftTitle.trim()) return;
    await api.downloadYoutube({
      url: probedUrl,
      title: draftTitle.trim(),
      artist: draftArtist.trim(),
    });
    setYtUrl("");
    setProbedUrl(null);
    setDraftTitle("");
    setDraftArtist("");
  };

  const handleSaveSong = async (songId: number) => {
    await api.updateSong(songId, editTitle, editArtist);
    setEditingSongId(null);
  };

  const handleSelectSinger = async (singer: Singer) => {
    setSelectedSinger(singer);
    const rows = await api.getSingerHistory(singer.id);
    setHistory(rows);
  };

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

      {/* YouTube Downloader */}
      {activeTab === "downloads" && (
        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-base font-semibold">{t("admin.youtubeTitle")}</h2>
        <div className="flex gap-2">
          <input
            type="url"
            value={ytUrl}
            onChange={(e) => setYtUrl(e.target.value)}
            placeholder={t("admin.youtubeUrlPlaceholder")}
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handleProbe()}
            disabled={probing || !ytUrl.trim()}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            {probing ? t("admin.probing") : t("admin.probe")}
          </button>
        </div>
        {probeError && <p className="text-xs text-rose-400">{probeError}</p>}

        {probedUrl && (
          <div className="grid gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4 md:grid-cols-3">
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
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => void handleDownload()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
              >
                <Download className="h-4 w-4" />
                {t("admin.download")}
              </button>
            </div>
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
                  <span className="font-medium text-white">{job.title}</span>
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

      {/* Dependency Health & Stage OSD Language */}
      {activeTab === "settings" && (
        <section className="grid gap-6 md:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">{t("admin.healthTitle")}</h2>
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
            <h2 className="text-base font-semibold">{t("admin.stageLanguage")}</h2>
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
                  {code === "en" ? t("app.english") : t("app.traditionalChinese")}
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
                  : t("admin.intermissionSeconds", { seconds: intermissionSec })}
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
        </section>
      )}

      {/* Song Library Management */}
      {activeTab === "library" && (
        <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-base font-semibold">
          {t("library.title")} ({songs.length})
        </h2>
        {songs.length === 0 ? (
          <p className="text-sm text-slate-400">{t("library.empty")}</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {songs.map((song) => (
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
                      <p className="text-xs text-slate-400">
                        {song.artist} ·{" "}
                        {t("library.plays", { count: song.play_count })}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSongId(song.id);
                          setEditTitle(song.title);
                          setEditArtist(song.artist);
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
                <li key={h.id} className="flex items-center justify-between py-2">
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
    </main>
  );
}
