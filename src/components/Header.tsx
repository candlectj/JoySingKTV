import { useTranslation } from "react-i18next";
import { NavLink } from "react-router-dom";
import { Languages, Music2 } from "lucide-react";
import { setAppLanguage } from "../i18n";

interface Props {
  connected: boolean;
}

export function Header({ connected }: Props) {
  const { t, i18n } = useTranslation();
  const currentLang = i18n.language === "zh-TW" ? "zh-TW" : "en";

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
    <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="flex items-center gap-2">
          <Music2 className="h-6 w-6 text-indigo-400" />
          <span className="text-lg font-bold tracking-tight">
            {t("app.title")}
          </span>
          <span
            className={`ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
              connected
                ? "bg-emerald-500/15 text-emerald-400"
                : "bg-amber-500/15 text-amber-400"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connected ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            {connected ? t("app.connected") : t("app.reconnecting")}
          </span>
        </div>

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

        <button
          type="button"
          onClick={toggleLanguage}
          aria-label={t("app.language")}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
        >
          <Languages className="h-4 w-4 text-indigo-400" />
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
