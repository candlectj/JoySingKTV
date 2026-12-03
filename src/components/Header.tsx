import { useTranslation } from "react-i18next";
import { NavLink, useLocation } from "react-router-dom";
import {
  ArrowUpCircle,
  ChevronDown,
  Disc3,
  Languages,
  Settings,
  Sliders,
  Smartphone,
  Sparkles,
  User,
} from "lucide-react";
import { useAppUpdater } from "../context/UpdaterContext";
import { setAppLanguage } from "../i18n";

interface Props {
  connected: boolean;
  hasHealthIssue?: boolean;
  singerName?: string;
  onOpenSingerModal?: () => void;
}

export function Header({
  connected,
  hasHealthIssue = false,
  singerName = "",
  onOpenSingerModal,
}: Props) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const { currentVersion, availableUpdate, reopenBanner } = useAppUpdater();
  const currentLang = i18n.language === "zh-TW" ? "zh-TW" : "en";

  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const isMobileRoute =
    location.pathname === "/" || location.pathname === "/assistant";
  const showFullNav = isTauri || !isMobileRoute;

  const toggleLanguage = () => {
    setAppLanguage(currentLang === "en" ? "zh-TW" : "en");
  };

  const displaySinger = singerName.trim() || t("mobile.guestSinger");

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition-all ${
      isActive
        ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/25"
        : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
    }`;

  if (!showFullNav) {
    return (
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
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

          <div className="flex min-w-0 items-center gap-2">
            {onOpenSingerModal && (
              <button
                type="button"
                onClick={onOpenSingerModal}
                aria-label={t("mobile.changeSinger")}
                className="flex min-h-[36px] min-w-0 max-w-[180px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1 text-sm font-semibold text-white transition-colors hover:bg-slate-800 active:bg-slate-700"
              >
                <User className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                <span className="truncate">{displaySinger}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleLanguage}
              aria-label={t("app.language")}
              className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 px-3 py-1 text-sm font-bold text-white transition-colors hover:bg-slate-800 active:bg-slate-700"
            >
              {currentLang === "en" ? t("app.shortZhTw") : t("app.shortEn")}
            </button>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
      <div className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <img
            src="/app-icon.png"
            alt={t("app.title")}
            className="h-8 w-8 rounded-xl border border-white/10 object-cover shadow-md shadow-indigo-500/20"
          />
          <span className="text-lg font-bold tracking-tight text-white">
            {t("app.title")}
          </span>

          {currentVersion && (
            <span className="rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-300">
              {t("app.version", { version: currentVersion })}
            </span>
          )}

          {availableUpdate && showFullNav && (
            <button
              type="button"
              onClick={reopenBanner}
              className="inline-flex items-center gap-1 rounded-full border border-indigo-400/50 bg-indigo-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-200 transition-colors hover:bg-indigo-500/35"
            >
              <ArrowUpCircle className="h-3.5 w-3.5 text-indigo-300" />
              <span>
                {t("updater.updateAvailableBadge", {
                  version: availableUpdate.version,
                })}
              </span>
            </button>
          )}

          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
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
            {connected ? t("app.connected") : t("app.reconnecting")}
          </span>
        </div>

        {showFullNav && (
          <nav className="flex flex-wrap items-center gap-1.5">
            <NavLink to="/" end className={linkClass}>
              <Smartphone className="h-4 w-4" />
              <span>{t("nav.mobile")}</span>
            </NavLink>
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

        <button
          type="button"
          onClick={toggleLanguage}
          aria-label={t("app.language")}
          className={`inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 font-semibold text-white transition-colors hover:bg-slate-800 active:bg-slate-700 ${
            showFullNav ? "px-3 py-1.5 text-sm" : "min-h-[44px] px-4 py-2 text-base"
          }`}
        >
          <Languages className="h-4 w-4 text-indigo-300" />
          <span>
            {currentLang === "en"
              ? t("app.traditionalChinese")
              : t("app.english")}
          </span>
        </button>
      </div>
    </header>
  );
}
