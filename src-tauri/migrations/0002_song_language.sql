-- Add song language metadata and AI parser settings

ALTER TABLE songs ADD COLUMN language TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_songs_language ON songs (language);

INSERT OR IGNORE INTO app_settings (key, value) VALUES
    ('ai_base_url', ''),
    ('ai_api_key', ''),
    ('ai_model', '');
