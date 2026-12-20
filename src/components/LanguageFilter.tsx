import type { TFunction } from "i18next";
import type { Song } from "../api/types";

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
  languageFilter: string,
  artistFilter = ""
): Song[] {
  const langTarget = languageFilter.trim().toLowerCase();
  const artistTarget = artistFilter.trim().toLowerCase();
  if (!langTarget && !artistTarget) return songs;

  return songs.filter((song) => {
    if (langTarget && song.language.trim().toLowerCase() !== langTarget) {
      return false;
    }
    if (artistTarget && song.artist.trim().toLowerCase() !== artistTarget) {
      return false;
    }
    return true;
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
