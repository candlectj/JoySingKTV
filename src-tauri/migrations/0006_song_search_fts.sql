-- Additive FTS5 trigram search index for bidirectional Traditional/Simplified Chinese search.
-- Canonical display columns on `songs` remain untouched.

CREATE VIRTUAL TABLE IF NOT EXISTS song_search_fts USING fts5(
    song_id UNINDEXED,
    search_title,
    search_artist,
    search_language,
    search_metadata,
    tokenize='trigram'
);
