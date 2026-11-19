-- Initial schema for Project KTV MVP

CREATE TABLE IF NOT EXISTS singers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS songs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT '',
    youtube_url TEXT,
    file_path TEXT NOT NULL UNIQUE,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    play_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS queue_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    singer_id INTEGER NOT NULL REFERENCES singers(id) ON DELETE CASCADE,
    key_shift INTEGER NOT NULL DEFAULT 0 CHECK (key_shift BETWEEN -6 AND 6),
    status TEXT NOT NULL CHECK (status IN ('queued', 'playing')),
    position INTEGER NOT NULL,
    queued_at TEXT NOT NULL,
    started_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_queue_status_pos ON queue_items (status, position);

CREATE TABLE IF NOT EXISTS play_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    singer_id INTEGER NOT NULL REFERENCES singers(id) ON DELETE CASCADE,
    key_shift INTEGER NOT NULL CHECK (key_shift BETWEEN -6 AND 6),
    outcome TEXT NOT NULL CHECK (outcome IN ('completed', 'skipped')),
    played_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_history_singer ON play_history (singer_id, played_at DESC);

CREATE TABLE IF NOT EXISTS singer_song_keys (
    singer_id INTEGER NOT NULL REFERENCES singers(id) ON DELETE CASCADE,
    song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
    key_shift INTEGER NOT NULL CHECK (key_shift BETWEEN -6 AND 6),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (singer_id, song_id)
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

INSERT OR IGNORE INTO app_settings (key, value) VALUES
    ('stage_language', 'en'),
    ('server_port', '8080');
