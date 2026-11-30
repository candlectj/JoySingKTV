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

export function getSongMetadataEntries(
  song: Pick<Song, "metadata_json">,
  schema: CustomMetadataField[]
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
        label: field.label || field.key,
        value: val,
      });
      seen.add(field.key);
    }
  }

  for (const [key, val] of Object.entries(map)) {
    if (!seen.has(key) && val) {
      entries.push({
        key,
        label: labelByKey.get(key) ?? key,
        value: val,
      });
    }
  }

  return entries;
}
