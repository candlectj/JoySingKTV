import type { TFunction } from "i18next";
import type { Song } from "../api/types";
import { parseSongMetadataMap } from "../utils/songMetadata";

export const STANDARD_LANGUAGES = [
  "Mandarin",
  "Cantonese",
  "English",
  "Japanese",
  "Korean",
  "Taiwanese",
  "Other",
] as const;

export function getLanguageLabel(t: TFunction, lang: string): string {
  const normalized = lang.trim();
  if (!normalized) return t("languages.unspecified");
  const match = STANDARD_LANGUAGES.find(
    (item) => item.toLowerCase() === normalized.toLowerCase()
  );
  if (match) {
    return t(`languages.${match}`);
  }
  return normalized;
}

export function collectAvailableLanguages(songs: Song[]): string[] {
  const seen = new Set<string>();
  for (const s of songs) {
    const lang = s.language.trim();
    if (lang) seen.add(lang);
  }
  const ordered: string[] = [];
  for (const std of STANDARD_LANGUAGES) {
    if (seen.has(std)) {
      ordered.push(std);
      seen.delete(std);
    }
  }
  for (const extra of seen) {
    ordered.push(extra);
  }
  return ordered;
}

export function filterSongs(
  songs: Song[],
  query: string,
  languageFilter: string,
  artistFilter = ""
): Song[] {
  const raw = query.trim().toLowerCase();
  const tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];
  const langTarget = languageFilter.trim().toLowerCase();
  const artistTarget = artistFilter.trim().toLowerCase();

  return songs.filter((song) => {
    if (langTarget && song.language.trim().toLowerCase() !== langTarget) {
      return false;
    }
    if (artistTarget && song.artist.trim().toLowerCase() !== artistTarget) {
      return false;
    }
    if (tokens.length === 0) return true;
    const extraMeta = Object.values(parseSongMetadataMap(song.metadata_json)).join(" ");
    const haystack = `${song.title} ${song.artist} ${song.language} ${extraMeta}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "--:--";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

interface DropdownProps {
  t: TFunction;
  languages: string[];
  selected: string;
  onSelect: (lang: string) => void;
  className?: string;
}

export function LanguageFilterDropdown({
  t,
  languages,
  selected,
  onSelect,
  className = "",
}: DropdownProps) {
  if (languages.length === 0) return null;

  return (
    <select
      value={selected}
      onChange={(e) => onSelect(e.target.value)}
      aria-label={t("languages.filterLabel")}
      className={`h-10 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-medium text-slate-200 focus:border-indigo-500 focus:outline-none ${className}`}
    >
      <option value="">{t("languages.all")}</option>
      {languages.map((lang) => (
        <option key={lang} value={lang}>
          {getLanguageLabel(t, lang)}
        </option>
      ))}
    </select>
  );
}

interface PillsProps {
  t: TFunction;
  languages: string[];
  selected: string;
  onSelect: (lang: string) => void;
  size?: "sm" | "lg";
}

export function LanguageFilterPills({
  t,
  languages,
  selected,
  onSelect,
  size = "sm",
}: PillsProps) {
  if (languages.length === 0) return null;
  const pillClass =
    size === "lg"
      ? "min-h-[40px] rounded-xl px-3.5 py-1.5 text-sm font-semibold"
      : "rounded-full px-3 py-1 text-xs font-medium";

  return (
    <div className="flex flex-wrap gap-1.5">
      <button
        type="button"
        onClick={() => onSelect("")}
        className={`${pillClass} transition-colors ${
          selected === ""
            ? "bg-indigo-600 text-white"
            : "border border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700"
        }`}
      >
        {t("languages.all")}
      </button>
      {languages.map((lang) => (
        <button
          key={lang}
          type="button"
          onClick={() => onSelect(selected === lang ? "" : lang)}
          className={`${pillClass} transition-colors ${
            selected === lang
              ? "bg-indigo-600 text-white"
              : "border border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700"
          }`}
        >
          {getLanguageLabel(t, lang)}
        </button>
      ))}
    </div>
  );
}
