import { useTranslation } from "react-i18next";
import { NavLink, useLocation } from "react-router-dom";
import { Languages, Music2 } from "lucide-react";
import { setAppLanguage } from "../i18n";

interface Props {
  connected: boolean;
}

export function Header({ connected }: Props) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const currentLang = i18n.language === "zh-TW" ? "zh-TW" : "en";

  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const isMobileRoute = location.pathname === "/";
  const showFullNav = isTauri || !isMobileRoute;

  const toggleLanguage = () => {
    setAppLanguage(currentLang === "en" ? "zh-TW" : "en");
  };

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
      isActive
        ? "bg-indigo-600 text-white"
        : "text-slate-300 hover:bg-slate-800 hover:text-white"
    }`;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="flex items-center gap-2">
          <Music2 className="h-6 w-6 text-indigo-400" />
          <span className="text-lg font-bold tracking-tight text-white">
            {t("app.title")}
          </span>
          <span
            className={`ml-1 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              connected
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-amber-500/20 text-amber-300"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connected ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            {connected ? t("app.connected") : t("app.reconnecting")}
          </span>
        </div>

        {showFullNav && (
          <nav className="flex items-center gap-1">
            <NavLink to="/" end className={linkClass}>
              {t("nav.mobile")}
            </NavLink>
            <NavLink to="/desktop" className={linkClass}>
              {t("nav.desktop")}
            </NavLink>
            <NavLink to="/admin" className={linkClass}>
              {t("nav.admin")}
            </NavLink>
          </nav>
        )}

        <button
          type="button"
          onClick={toggleLanguage}
          aria-label={t("app.language")}
          className={`inline-flex items-center gap-2 rounded-xl border border-slate-600 bg-slate-800 font-semibold text-white hover:bg-slate-700 active:bg-slate-600 ${
            showFullNav ? "px-3 py-1.5 text-sm" : "min-h-[44px] px-4 py-2 text-base"
          }`}
        >
          <Languages className="h-5 w-5 text-indigo-300" />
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
