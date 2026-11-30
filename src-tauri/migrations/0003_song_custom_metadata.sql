-- Add extensible JSON metadata column to songs and customizable AI metadata schema setting
ALTER TABLE songs ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';

INSERT OR IGNORE INTO app_settings (key, value) VALUES
    ('ai_metadata_schema', '[{"key":"genre","label":"Genre","description":"Music genre or style (e.g. Pop, Ballad, Rock, R&B, Hip-Hop, OST, Anime)"},{"key":"vocal_type","label":"Vocal Type","description":"Must be one of: Solo, Duet"}]');
