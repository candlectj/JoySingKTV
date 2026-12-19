import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useLocation } from "react-router-dom";
import { invoke, isTauri as checkIsTauri } from "@tauri-apps/api/core";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowLeft,
  ArrowUpCircle,
  CheckCircle2,
  ChevronDown,
  Disc3,
  Download,
  Languages,
  Loader2,
  Power,
  Settings,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  Tv,
  User,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type {
  DownloadJobView,
  HealthReport,
  PlaybackSnapshot,
  RuntimeCapabilities,
} from "../api/types";
import { useAppUpdater } from "../context/UpdaterContext";
import { setAppLanguage } from "../i18n";
import { StageModeControls } from "./StageModeControls";

interface Props {
  connected: boolean;
  hasHealthIssue?: boolean;
  singerName?: string;
  onOpenSingerModal?: () => void;
  playback?: PlaybackSnapshot;
  health?: HealthReport | null;
  runtime?: RuntimeCapabilities | null;
  downloads?: DownloadJobView[];
}

export function Header({
  connected,
  hasHealthIssue = false,
  singerName = "",
  onOpenSingerModal,
  playback,
  health,
  runtime,
  downloads = [],
}: Props) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const { currentVersion, availableUpdate, reopenBanner } = useAppUpdater();
  const currentLang = i18n.language === "zh-TW" ? "zh-TW" : "en";
  const [openPopover, setOpenPopover] = useState<
    "stage" | "qr" | "downloads" | null
  >(null);
  const [showShutdownConfirm, setShowShutdownConfirm] = useState(false);
  const [shutdownBusy, setShutdownBusy] = useState(false);
  const [shutdownError, setShutdownError] = useState<string | null>(null);
  const utilityRef = useRef<HTMLDivElement>(null);
  const mobileAdminUtilityRef = useRef<HTMLDivElement>(null);

  const isTauri = checkIsTauri();
  const isMobileRoute =
    location.pathname === "/" || location.pathname === "/assistant";
  const isAdminRoute = location.pathname.startsWith("/admin");
  const isDesktopRoute =
    location.pathname.startsWith("/desktop") ||
    location.pathname.startsWith("/songs") ||
    isAdminRoute ||
    (isTauri && location.pathname.startsWith("/assistant"));
  const showFullNav = isTauri || !isMobileRoute;
  const showCompactAdminHeader = !isTauri && isAdminRoute;

  const activeDownloads = downloads.filter(
    (d) => d.status !== "completed" && d.status !== "failed"
  );
  const hasFinishedDownloads = downloads.some(
    (d) => d.status === "completed" || d.status === "failed"
  );

  const lanUrl =
    health?.lan_urls.find((u) => /^https?:\/\/\d+\.\d+\.\d+\.\d+(:\d+)?/i.test(u)) ??
    health?.lan_urls[0] ??
    "";

  useEffect(() => {
    if (!openPopover) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        utilityRef.current?.contains(target) ||
        mobileAdminUtilityRef.current?.contains(target)
      ) {
        return;
      }
      setOpenPopover(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenPopover(null);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openPopover]);

  const toggleLanguage = () => {
    setAppLanguage(currentLang === "en" ? "zh-TW" : "en");
  };

  const displaySinger = singerName.trim() || t("mobile.guestSinger");

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-all xl:px-3.5 xl:py-2 xl:text-sm ${
      isActive
        ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/25"
        : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
    }`;

  const renderDownloadsControl = (compact = false) => (
    <div className="relative">
      <button
        type="button"
        onClick={() =>
          setOpenPopover((prev) =>
            prev === "downloads" ? null : "downloads"
          )
        }
        aria-expanded={openPopover === "downloads"}
        title={t("youtube.downloadsTitle")}
        aria-label={t("youtube.downloadsTitle")}
        className={`relative inline-flex items-center gap-1.5 rounded-xl border text-sm font-semibold transition-colors ${
          compact ? "min-h-[36px] px-2.5 py-1" : "px-2.5 py-1.5 sm:px-3"
        } ${
          openPopover === "downloads"
            ? "border-indigo-500 bg-indigo-600/20 text-indigo-200"
            : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
        }`}
      >
        {activeDownloads.length > 0 ? (
          <Loader2 className="h-4 w-4 animate-spin text-indigo-300" />
        ) : (
          <Download className="h-4 w-4 text-indigo-300" />
        )}
        {downloads.length > 0 && (
          <span
            className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none ${
              activeDownloads.length > 0
                ? "bg-indigo-600 text-white"
                : "bg-slate-800 text-slate-300"
            }`}
          >
            {activeDownloads.length > 0
              ? activeDownloads.length
              : downloads.length}
          </span>
        )}
      </button>

      {openPopover === "downloads" && (
        <div className="fixed inset-x-3 top-[58px] z-50 space-y-3 rounded-2xl border border-slate-700/90 bg-slate-900 p-4 shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">
              {t("youtube.downloadsTitle")}
            </h2>
            {hasFinishedDownloads && (
              <button
                type="button"
                onClick={() => void api.clearFinishedDownloads()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-300 hover:bg-slate-700 hover:text-white"
              >
                <Trash2 className="h-3 w-3" />
                {t("youtube.clearFinished")}
              </button>
            )}
          </div>
          {downloads.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-400">
              {t("youtube.noDownloads")}
            </p>
          ) : (
            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {downloads.map((job) => {
                const pct = Math.max(
                  0,
                  Math.min(100, Math.round(job.percent))
                );
                return (
                  <li
                    key={job.job_id}
                    className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-white">
                          {job.title}
                        </p>
                        {job.artist && (
                          <p className="truncate text-[11px] text-slate-400">
                            {job.artist}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {job.status === "completed" ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {t("youtube.statusCompleted")}
                          </span>
                        ) : job.status === "failed" ? (
                          <span className="text-[11px] font-semibold text-rose-400">
                            {t("youtube.statusFailed")}
                          </span>
                        ) : (
                          <span className="font-mono text-[11px] font-semibold text-indigo-300">
                            {pct}%
                          </span>
                        )}
                        {(job.status === "completed" ||
                          job.status === "failed") && (
                          <button
                            type="button"
                            onClick={() =>
                              void api.dismissDownloadJob(job.job_id)
                            }
                            aria-label={t("mobile.close")}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                    {job.status === "downloading" && (
                      <div className="space-y-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full bg-indigo-500 transition-[width] duration-150"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        {(job.speed || job.eta) && (
                          <div className="flex justify-between font-mono text-[10px] text-slate-400">
                            <span>{job.speed}</span>
                            <span>{job.eta}</span>
                          </div>
                        )}
                      </div>
                    )}
                    {job.error && (
                      <p className="truncate text-[11px] text-rose-300">
                        {job.error}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );

  if (!showFullNav) {
    return (
      <>
        <header className="fixed inset-x-0 top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-2">
          <div className="flex shrink-0 items-center gap-2">
            <img
              src="/app-icon.png"
              alt={t("app.title")}
              className="h-7 w-7 rounded-lg border border-white/10 object-cover shadow-sm shadow-indigo-500/20"
            />
            <span
              role="status"
              title={connected ? t("app.connected") : t("app.reconnecting")}
              aria-label={connected ? t("app.connected") : t("app.reconnecting")}
              className={`h-2.5 w-2.5 rounded-full ${
                connected ? "bg-emerald-400" : "animate-pulse bg-amber-400"
              }`}
            />
          </div>

          <div ref={utilityRef} className="flex min-w-0 items-center gap-1.5">
            {renderDownloadsControl(true)}

            {onOpenSingerModal && (
              <button
                type="button"
                onClick={onOpenSingerModal}
                aria-label={t("mobile.changeSinger")}
                className="flex min-h-[36px] min-w-0 max-w-[145px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1 text-sm font-semibold text-white transition-colors hover:bg-slate-800 active:bg-slate-700 sm:max-w-[180px] sm:px-3"
              >
                <User className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                <span className="truncate">{displaySinger}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </button>
            )}

            <NavLink
              to="/admin"
              aria-label={t("nav.admin")}
              title={t("nav.admin")}
              className="relative inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200 transition-colors hover:bg-slate-800 hover:text-white active:bg-slate-700"
            >
              <Settings className="h-4 w-4 text-indigo-300" />
              {hasHealthIssue && (
                <span
                  className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-400 ring-2 ring-slate-900"
                  aria-hidden="true"
                />
              )}
            </NavLink>

            <button
              type="button"
              onClick={toggleLanguage}
              aria-label={t("app.language")}
              className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1 text-sm font-bold text-white transition-colors hover:bg-slate-800 active:bg-slate-700 sm:px-3"
            >
              {currentLang === "en" ? t("app.shortZhTw") : t("app.shortEn")}
            </button>
          </div>
          </div>
        </header>
        <div className="h-[53px] shrink-0" aria-hidden="true" />
      </>
    );
  }

  return (
    <>
      {showCompactAdminHeader && (
        <>
          <header className="fixed inset-x-0 top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md md:hidden">
            <div className="mx-auto flex items-center justify-between gap-2 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <NavLink
                  to="/"
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-slate-800 active:bg-slate-700"
                >
                  <ArrowLeft className="h-4 w-4 text-indigo-300" />
                  <span>{t("admin.backToSing")}</span>
                </NavLink>
                <span
                  role="status"
                  title={connected ? t("app.connected") : t("app.reconnecting")}
                  aria-label={
                    connected ? t("app.connected") : t("app.reconnecting")
                  }
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                    connected ? "bg-emerald-400" : "animate-pulse bg-amber-400"
                  }`}
                />
              </div>

              <div
                ref={mobileAdminUtilityRef}
                className="flex shrink-0 items-center gap-1.5"
              >
                {renderDownloadsControl(true)}
                <button
                  type="button"
                  onClick={toggleLanguage}
                  aria-label={t("app.language")}
                  className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1 text-sm font-bold text-white transition-colors hover:bg-slate-800 active:bg-slate-700"
                >
                  {currentLang === "en" ? t("app.shortZhTw") : t("app.shortEn")}
                </button>
              </div>
            </div>
          </header>
          <div className="h-[53px] shrink-0 md:hidden" aria-hidden="true" />
        </>
      )}

      <header
        className={`sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md ${
          showCompactAdminHeader ? "hidden md:block" : ""
        }`}
      >
      <div className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 md:flex-nowrap xl:gap-3 xl:px-6 xl:py-2.5">
        <div className="flex shrink-0 items-center gap-2 xl:gap-2.5">
          <img
            src="/app-icon.png"
            alt={t("app.title")}
            className="h-7 w-7 rounded-xl border border-white/10 object-cover shadow-md shadow-indigo-500/20 xl:h-8 xl:w-8"
          />
          <span className="text-base font-bold tracking-tight text-white xl:text-lg">
            {t("app.title")}
          </span>

          {currentVersion && (
            <span className="hidden rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-300 xl:inline">
              {t("app.version", { version: currentVersion })}
            </span>
          )}

          {availableUpdate && showFullNav && (
            <button
              type="button"
              onClick={reopenBanner}
              className="inline-flex items-center gap-1 rounded-full border border-indigo-400/50 bg-indigo-500/20 px-2 py-0.5 text-[11px] font-semibold text-indigo-200 transition-colors hover:bg-indigo-500/35 xl:px-2.5"
            >
              <ArrowUpCircle className="h-3.5 w-3.5 text-indigo-300" />
              <span className="hidden xl:inline">
                {t("updater.updateAvailableBadge", {
                  version: availableUpdate.version,
                })}
              </span>
            </button>
          )}

          <span
            title={connected ? t("app.connected") : t("app.reconnecting")}
            aria-label={connected ? t("app.connected") : t("app.reconnecting")}
            className={`inline-flex items-center gap-1.5 rounded-full p-1.5 text-xs font-semibold xl:px-2.5 xl:py-0.5 ${
              connected
                ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                : "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connected ? "bg-emerald-400" : "animate-pulse bg-amber-400"
              }`}
            />
            <span className="hidden xl:inline">
              {connected ? t("app.connected") : t("app.reconnecting")}
            </span>
          </span>
        </div>

        {showFullNav && (
          <nav className="flex shrink-0 flex-wrap items-center gap-1 xl:gap-1.5">
            {!isTauri && (
              <NavLink to="/" end className={linkClass}>
                <Smartphone className="h-4 w-4" />
                <span>{t("nav.mobile")}</span>
              </NavLink>
            )}
            <NavLink to="/desktop" className={linkClass}>
              <Sliders className="h-4 w-4" />
              <span>{t("nav.desktop")}</span>
            </NavLink>
            <NavLink to="/songs" className={linkClass}>
              <Disc3 className="h-4 w-4" />
              <span>{t("nav.songs")}</span>
            </NavLink>
            <NavLink to="/assistant" className={linkClass}>
              <Sparkles className="h-4 w-4" />
              <span>{t("nav.assistant")}</span>
            </NavLink>
            <NavLink to="/admin" className={linkClass}>
              <Settings className="h-4 w-4" />
              <span>{t("nav.admin")}</span>
              {hasHealthIssue && (
                <span
                  className="ml-0.5 h-2 w-2 rounded-full bg-rose-400"
                  aria-hidden="true"
                />
              )}
            </NavLink>
          </nav>
        )}

        <div ref={utilityRef} className="flex shrink-0 items-center gap-1.5 xl:gap-2">
          {isDesktopRoute && playback && (
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenPopover((prev) => (prev === "stage" ? null : "stage"))
                }
                aria-expanded={openPopover === "stage"}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-sm font-semibold transition-colors ${
                  openPopover === "stage"
                    ? "border-indigo-500 bg-indigo-600/20 text-indigo-200"
                    : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
                }`}
              >
                <Tv className="h-4 w-4 text-indigo-300" />
                <span className="hidden xl:inline">{t("stage.label")}</span>
                {!playback.stage_open && (
                  <span
                    className="h-2 w-2 rounded-full bg-amber-400"
                    title={t("stage.closed")}
                  />
                )}
              </button>

              {openPopover === "stage" && (
                <div className="absolute right-0 z-50 mt-2 w-80 rounded-2xl border border-slate-700/90 bg-slate-900 p-4 shadow-2xl">
                  <StageModeControls
                    stageMode={playback.stage_mode}
                    stageDisplayIndex={playback.stage_display_index}
                    displays={playback.displays}
                    playerOnTop={playback.player_on_top}
                    showStageQr={playback.show_stage_qr}
                    stageOpen={playback.stage_open}
                    showDesktopControls={true}
                    drmStage={Boolean(runtime?.drm_stage)}
                    layout="popover"
                  />
                </div>
              )}
            </div>
          )}

          {renderDownloadsControl()}

          {isDesktopRoute && (
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenPopover((prev) => (prev === "qr" ? null : "qr"))
                }
                aria-expanded={openPopover === "qr"}
                title={t("desktop.qrTitle")}
                className={`inline-flex items-center gap-2 rounded-xl border p-1 text-xs font-semibold transition-colors xl:pr-2.5 ${
                  openPopover === "qr"
                    ? "border-indigo-500 bg-indigo-600/20 text-indigo-200"
                    : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
                }`}
              >
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white p-0.5 shadow-sm xl:h-8 xl:w-8">
                  {lanUrl ? (
                    <QRCodeSVG value={lanUrl} size={26} />
                  ) : (
                    <Smartphone className="h-4 w-4 text-slate-400" />
                  )}
                </span>
                <span className="hidden xl:inline">{t("desktop.qrTitle")}</span>
              </button>

              {openPopover === "qr" && (
                <div className="absolute right-0 z-50 mt-2 w-72 space-y-3 rounded-2xl border border-slate-700/90 bg-slate-900 p-4 shadow-2xl">
                  <div className="flex items-center gap-2">
                    <Smartphone className="h-4 w-4 shrink-0 text-indigo-400" />
                    <h2 className="text-sm font-bold text-white">
                      {t("desktop.qrTitle")}
                    </h2>
                  </div>
                  <div className="flex justify-center rounded-xl bg-white p-3 shadow-inner">
                    {lanUrl ? (
                      <QRCodeSVG value={lanUrl} size={168} />
                    ) : (
                      <div className="flex h-[168px] w-[168px] items-center justify-center text-xs text-slate-400">
                        ...
                      </div>
                    )}
                  </div>
                  <p className="break-all rounded-lg bg-slate-950 px-2.5 py-1.5 text-center font-mono text-[11px] text-indigo-300">
                    {lanUrl || "..."}
                  </p>
                  <p className="text-xs leading-snug text-slate-400">
                    {t("desktop.qrHint")}
                  </p>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={t("app.language")}
            title={t("app.language")}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 font-semibold text-white transition-colors hover:bg-slate-800 active:bg-slate-700 ${
              showFullNav
                ? "px-2.5 py-1.5 text-xs xl:gap-2 xl:px-3 xl:text-sm"
                : "min-h-[44px] px-4 py-2 text-base"
            }`}
          >
            <Languages className="h-4 w-4 text-indigo-300" />
            <span className={showFullNav ? "hidden xl:inline" : ""}>
              {currentLang === "en"
                ? t("app.traditionalChinese")
                : t("app.english")}
            </span>
            {showFullNav && (
              <span className="xl:hidden">
                {currentLang === "en" ? t("app.shortZhTw") : t("app.shortEn")}
              </span>
            )}
          </button>

          {isDesktopRoute && (isTauri || Boolean(runtime?.allow_power_control)) && (
            <button
              type="button"
              onClick={() => {
                setOpenPopover(null);
                setShutdownError(null);
                setShowShutdownConfirm(true);
              }}
              title={t("desktop.shutdownComputer")}
              aria-label={t("desktop.shutdownComputer")}
              className="inline-flex items-center justify-center rounded-xl border border-rose-500/40 bg-rose-500/10 p-2 text-rose-300 transition-colors hover:bg-rose-500/20"
            >
              <Power className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {showShutdownConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 text-rose-400">
                <Power className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">
                  {t("desktop.shutdownConfirmTitle")}
                </h2>
                <p className="text-sm text-slate-300">
                  {t("desktop.shutdownConfirmBody")}
                </p>
              </div>
            </div>
            {shutdownError && (
              <p className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                {shutdownError}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={shutdownBusy}
                onClick={() => setShowShutdownConfirm(false)}
                className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {t("desktop.shutdownCancel")}
              </button>
              <button
                type="button"
                disabled={shutdownBusy}
                onClick={() => {
                  setShutdownBusy(true);
                  setShutdownError(null);
                  const action = isTauri
                    ? invoke("shutdown_computer")
                    : api.shutdownSystem();
                  void action.catch((err) => {
                    setShutdownBusy(false);
                    setShutdownError(
                      err instanceof Error ? err.message : String(err)
                    );
                  });
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {shutdownBusy
                  ? t("desktop.shuttingDown")
                  : t("desktop.shutdownConfirmAction")}
              </button>
            </div>
          </div>
        </div>
      )}
      </header>
    </>
  );
}
