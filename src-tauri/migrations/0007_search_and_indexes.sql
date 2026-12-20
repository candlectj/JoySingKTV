-- Move `song_id` from UNINDEXED column to FTS5 `rowid` for O(log N) joins/deletes/short-token lookups.
-- Existing migration 0006 is left untouched to preserve sqlx checksums.
DROP TABLE IF EXISTS song_search_fts;

CREATE VIRTUAL TABLE song_search_fts USING fts5(
    search_title,
    search_artist,
    search_language,
    search_metadata,
    tokenize='trigram'
);

-- Drop redundant index duplicating UNIQUE constraint on artists(name COLLATE NOCASE).
DROP INDEX IF EXISTS idx_artists_name;

-- Index default song listing sort order.
CREATE INDEX IF NOT EXISTS idx_songs_created_at_id ON songs(created_at DESC, id DESC);
