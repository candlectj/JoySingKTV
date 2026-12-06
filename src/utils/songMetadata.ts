import type { TFunction } from "i18next";
import type { CustomMetadataField, Song } from "../api/types";

export const DEFAULT_CUSTOM_METADATA_FIELDS: CustomMetadataField[] = [
  {
    key: "genre",
    label: "Genre",
    description:
      "Music genre or style (e.g. Pop, Ballad, Rock, R&B, Hip-Hop, OST, Anime)",
  },
  {
    key: "vocal_type",
    label: "Vocal Type",
    description: "Must be one of: Solo, Duet",
  },
];

export function parseAiMetadataSchema(raw?: string): CustomMetadataField[] {
  if (raw === undefined) {
    return DEFAULT_CUSTOM_METADATA_FIELDS;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(
        (item): item is CustomMetadataField =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.key === "string" &&
          item.key.trim().length > 0 &&
          !["title", "artist", "language"].includes(
            item.key.trim().toLowerCase()
          )
      )
      .map((item) => ({
        key: item.key.trim(),
        label: typeof item.label === "string" ? item.label.trim() : "",
        description:
          typeof item.description === "string" ? item.description.trim() : "",
      }));
  } catch {
    return [];
  }
}

export function parseSongMetadataMap(
  metadataJson?: string
): Record<string, string> {
  if (!metadataJson) return {};
  try {
    const parsed = JSON.parse(metadataJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v !== null && v !== undefined) {
        const str = String(v).trim();
        if (str) out[k] = str;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeSongMetadataMap(map: Record<string, string>): string {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) {
    const key = k.trim();
    const val = v.trim();
    if (key && val) {
      clean[key] = val;
    }
  }
  return JSON.stringify(clean);
}

const METADATA_LABEL_KEYS: Record<string, string> = {
  genre: "metadata.labels.genre",
  vocal_type: "metadata.labels.vocal_type",
  artist_type: "metadata.labels.artist_type",
};

const METADATA_VALUE_KEYS: Record<string, string> = {
  pop: "metadata.values.pop",
  ballad: "metadata.values.ballad",
  rock: "metadata.values.rock",
  "r&b": "metadata.values.rnb",
  rnb: "metadata.values.rnb",
  "hip-hop": "metadata.values.hiphop",
  hiphop: "metadata.values.hiphop",
  ost: "metadata.values.ost",
  anime: "metadata.values.anime",
  folk: "metadata.values.folk",
  jazz: "metadata.values.jazz",
  electronic: "metadata.values.electronic",
  classical: "metadata.values.classical",
  country: "metadata.values.country",
  indie: "metadata.values.indie",
  metal: "metadata.values.metal",
  rap: "metadata.values.rap",
  solo: "metadata.values.solo",
  duet: "metadata.values.duet",
  male: "artists.typeMale",
  female: "artists.typeFemale",
  group: "artists.typeGroup",
  other: "artists.typeOther",
};

export function translateMetadataLabel(
  key: string,
  fallback: string,
  t?: TFunction
): string {
  if (!t) return fallback || key;
  const i18nKey = METADATA_LABEL_KEYS[key.trim().toLowerCase()];
  if (i18nKey) {
    const translated = t(i18nKey);
    if (translated !== i18nKey) return translated;
  }
  return fallback || key;
}

export function translateMetadataValue(value: string, t?: TFunction): string {
  if (!t) return value;
  const trimmed = value.trim();
  const i18nKey = METADATA_VALUE_KEYS[trimmed.toLowerCase()];
  if (i18nKey) {
    const translated = t(i18nKey);
    if (translated !== i18nKey) return translated;
  }
  return trimmed;
}

export function getSongMetadataEntries(
  song: Pick<Song, "metadata_json">,
  schema: CustomMetadataField[],
  t?: TFunction
): Array<{ key: string; label: string; value: string }> {
  const map = parseSongMetadataMap(song.metadata_json);
  const labelByKey = new Map(
    schema.map((f) => [f.key, f.label || f.key] as const)
  );
  const seen = new Set<string>();
  const entries: Array<{ key: string; label: string; value: string }> = [];

  for (const field of schema) {
    const val = map[field.key];
    if (val) {
      entries.push({
        key: field.key,
        label: translateMetadataLabel(field.key, field.label || field.key, t),
        value: translateMetadataValue(val, t),
      });
      seen.add(field.key);
    }
  }

  for (const [key, val] of Object.entries(map)) {
    if (!seen.has(key) && val) {
      entries.push({
        key,
        label: translateMetadataLabel(key, labelByKey.get(key) ?? key, t),
        value: translateMetadataValue(val, t),
      });
    }
  }

  return entries;
}
