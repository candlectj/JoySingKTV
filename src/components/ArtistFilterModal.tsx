import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Pencil, Search, UserCheck, Users, X } from "lucide-react";
import { api } from "../api/client";
import type { ArtistSummary } from "../api/types";
import { Pagination } from "./Pagination";

export const ARTIST_TYPES = ["Male", "Female", "Group", "Other"] as const;

type ArtistTypeFilter = "all" | "Male" | "Female" | "Group" | "Other" | "unspecified";
type ArtistSortBy = "name" | "songs" | "plays";

interface Props {
  open: boolean;
  artists: ArtistSummary[];
  selectedArtist: string;
  onSelectArtist: (artistName: string) => void;
  onClose: () => void;
}

const ARTISTS_PER_PAGE = 10;

export function getArtistTypeLabel(
  t: ReturnType<typeof useTranslation>["t"],
  artistType: string
): string {
  const norm = artistType.trim().toLowerCase();
  if (!norm) return t("artists.typeUnspecified");
  if (norm === "male") return t("artists.typeMale");
  if (norm === "female") return t("artists.typeFemale");
  if (norm === "group") return t("artists.typeGroup");
  if (norm === "other") return t("artists.typeOther");
  return artistType;
}

export function ArtistFilterModal({
  open,
  artists,
  selectedArtist,
  onSelectArtist,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<ArtistTypeFilter>("all");
  const [sortBy, setSortBy] = useState<ArtistSortBy>("name");
  const [page, setPage] = useState(1);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [editType, setEditType] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  useEffect(() => {
    setPage(1);
  }, [query, typeFilter, sortBy]);

  const filteredArtists = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = artists.filter((a) => {
      if (typeFilter === "unspecified") {
        if (a.artist_type.trim() !== "") return false;
      } else if (typeFilter !== "all") {
        if (a.artist_type.trim().toLowerCase() !== typeFilter.toLowerCase()) {
          return false;
        }
      }
      if (q && !a.name.toLowerCase().includes(q)) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "songs") {
        if (b.song_count !== a.song_count) return b.song_count - a.song_count;
      } else if (sortBy === "plays") {
        if (b.play_count !== a.play_count) return b.play_count - a.play_count;
      }
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [artists, query, typeFilter, sortBy]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredArtists.length / ARTISTS_PER_PAGE)
  );
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredArtists.slice(
    (safePage - 1) * ARTISTS_PER_PAGE,
    safePage * ARTISTS_PER_PAGE
  );

  if (!open) return null;

  const handleSaveArtistType = async (name: string) => {
    setSaving(true);
    try {
      await api.updateArtist(name, editType, "{}");
      setEditingName(null);
    } finally {
      setSaving(false);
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
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
              <Users className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                {t("artists.filterTitle")}
              </h2>
              <p className="text-xs text-slate-400">
                {t("artists.filterSubtitle", { count: artists.length })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {selectedArtist && (
              <button
                type="button"
                onClick={() => {
                  onSelectArtist("");
                  onClose();
                }}
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
              >
                {t("artists.clearFilter")}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t("mobile.close")}
              className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search + Sort */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("artists.searchPlaceholder")}
              autoFocus
              className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 pl-9 pr-8 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ArtistSortBy)}
            aria-label={t("artists.sortBy")}
            className="h-10 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm font-medium text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="name">{t("artists.sortName")}</option>
            <option value="songs">{t("artists.sortSongs")}</option>
            <option value="plays">{t("artists.sortPlays")}</option>
          </select>
        </div>

        {/* Metadata Type Filter Pills */}
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: "all", label: t("artists.typeAll") },
              { id: "Male", label: t("artists.typeMale") },
              { id: "Female", label: t("artists.typeFemale") },
              { id: "Group", label: t("artists.typeGroup") },
              { id: "Other", label: t("artists.typeOther") },
              { id: "unspecified", label: t("artists.typeUnspecified") },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTypeFilter(item.id)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                typeFilter === item.id
                  ? "bg-indigo-600 text-white"
                  : "border border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Artist List */}
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {pageItems.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              {t("artists.empty")}
            </p>
          ) : (
            <ul className="divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/60">
              {pageItems.map((artist) => {
                const isSelected =
                  selectedArtist.trim().toLowerCase() ===
                  artist.name.trim().toLowerCase();
                const isEditing = editingName === artist.name;
                return (
                  <li
                    key={artist.name}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                      isSelected ? "bg-indigo-600/15" : "hover:bg-slate-900/80"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectArtist(isSelected ? "" : artist.name);
                        onClose();
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <span className="truncate text-sm font-semibold text-white">
                        {artist.name}
                      </span>
                      {isSelected && (
                        <UserCheck className="h-4 w-4 shrink-0 text-indigo-400" />
                      )}
                      {artist.artist_type && (
                        <span className="shrink-0 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-200">
                          {getArtistTypeLabel(t, artist.artist_type)}
                        </span>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs text-slate-400">
                        {t("artists.songCount", { count: artist.song_count })}
                      </span>
                      <span className="hidden text-xs text-slate-500 sm:inline">
                        · {t("artists.playCount", { count: artist.play_count })}
                      </span>

                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <select
                            value={editType}
                            onChange={(e) => setEditType(e.target.value)}
                            className="h-7 rounded-lg border border-slate-700 bg-slate-900 px-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                          >
                            <option value="">{t("artists.typeUnspecified")}</option>
                            {ARTIST_TYPES.map((tp) => (
                              <option key={tp} value={tp}>
                                {getArtistTypeLabel(t, tp)}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleSaveArtistType(artist.name)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingName(null)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingName(artist.name);
                            setEditType(artist.artist_type);
                          }}
                          title={t("artists.editType")}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Pagination
          page={safePage}
          totalPages={totalPages}
          totalItems={filteredArtists.length}
          pageSize={ARTISTS_PER_PAGE}
          onPageChange={setPage}
          size="sm"
        />
      </div>
    </div>
  );
}
