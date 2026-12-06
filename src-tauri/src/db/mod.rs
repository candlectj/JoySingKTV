use std::collections::HashMap;
use std::path::Path;
use std::str::FromStr;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{FromRow, SqlitePool};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum DbError {
    #[error("database error: {0}")]
    Sqlx(#[from] sqlx::Error),
    #[error("migration error: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("validation error: {0}")]
    Validation(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Singer {
    pub id: i64,
    pub name: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Song {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub language: String,
    pub metadata_json: String,
    pub youtube_url: Option<String>,
    pub file_path: String,
    pub duration_sec: i64,
    pub play_count: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct ArtistSummary {
    pub name: String,
    pub artist_type: String,
    pub metadata_json: String,
    pub song_count: i64,
    pub play_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct QueueItemView {
    pub id: i64,
    pub song_id: i64,
    pub song_title: String,
    pub song_artist: String,
    pub file_path: String,
    pub singer_id: i64,
    pub singer_name: String,
    pub key_shift: i32,
    pub status: String,
    pub position: i64,
    pub queued_at: String,
    pub started_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct PlayHistoryEntry {
    pub id: i64,
    pub song_id: i64,
    pub song_title: String,
    pub singer_id: i64,
    pub singer_name: String,
    pub key_shift: i32,
    pub outcome: String,
    pub played_at: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PlayOutcome {
    Completed,
    Skipped,
}

impl PlayOutcome {
    fn as_str(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Skipped => "skipped",
        }
    }
}

/// Initializes a SQLite pool at `db_path`, enables foreign keys & WAL mode, and runs migrations.
pub async fn init_pool(db_path: &Path) -> Result<SqlitePool, DbError> {
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| DbError::Validation(e.to_string()))?;
    }
    let dsn = format!("sqlite://{}", db_path.to_string_lossy());
    init_pool_from_dsn(&dsn).await
}

/// Initializes a SQLite pool from a DSN (e.g. `sqlite::memory:` for tests) and runs migrations.
pub async fn init_pool_from_dsn(dsn: &str) -> Result<SqlitePool, DbError> {
    let options = SqliteConnectOptions::from_str(dsn)?
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal);

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

pub fn clamp_key_shift(semitones: i32) -> i32 {
    semitones.clamp(-6, 6)
}

/// Upserts a singer by case-insensitive name and returns the singer row.
pub async fn upsert_singer(pool: &SqlitePool, raw_name: &str) -> Result<Singer, DbError> {
    let name = raw_name.trim();
    if name.is_empty() {
        return Err(DbError::Validation("singer name cannot be empty".into()));
    }
    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT OR IGNORE INTO singers (name, created_at) VALUES (?, ?)")
        .bind(name)
        .bind(&now)
        .execute(pool)
        .await?;

    let singer = sqlx::query_as::<_, Singer>(
        "SELECT id, name, created_at FROM singers WHERE name = ? COLLATE NOCASE",
    )
    .bind(name)
    .fetch_one(pool)
    .await?;

    Ok(singer)
}

pub async fn list_singers(pool: &SqlitePool, query: Option<&str>) -> Result<Vec<Singer>, DbError> {
    let pattern = format!("%{}%", query.unwrap_or("").trim());
    let rows = sqlx::query_as::<_, Singer>(
        "SELECT id, name, created_at FROM singers WHERE name LIKE ? ORDER BY name ASC",
    )
    .bind(pattern)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

fn normalize_metadata_json(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "{}".to_string();
    }
    match serde_json::from_str::<serde_json::Value>(trimmed) {
        Ok(serde_json::Value::Object(map)) => serde_json::Value::Object(map).to_string(),
        _ => "{}".to_string(),
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_song(
    pool: &SqlitePool,
    title: &str,
    artist: &str,
    language: &str,
    metadata_json: &str,
    youtube_url: Option<&str>,
    file_path: &str,
    duration_sec: i64,
) -> Result<Song, DbError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(DbError::Validation("song title cannot be empty".into()));
    }
    let now = Utc::now().to_rfc3339();
    let normalized_meta = normalize_metadata_json(metadata_json);
    let res = sqlx::query(
        "INSERT INTO songs (title, artist, language, metadata_json, youtube_url, file_path, duration_sec, play_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
    )
    .bind(title)
    .bind(artist.trim())
    .bind(language.trim())
    .bind(&normalized_meta)
    .bind(youtube_url)
    .bind(file_path)
    .bind(duration_sec)
    .bind(&now)
    .execute(pool)
    .await?;

    let id = res.last_insert_rowid();
    let song = sqlx::query_as::<_, Song>(
        "SELECT id, title, artist, language, metadata_json, youtube_url, file_path, duration_sec, play_count, created_at
         FROM songs WHERE id = ?",
    )
    .bind(id)
    .fetch_one(pool)
    .await?;

    Ok(song)
}

pub async fn list_songs(
    pool: &SqlitePool,
    query: Option<&str>,
    language: Option<&str>,
) -> Result<Vec<Song>, DbError> {
    let pattern = format!("%{}%", query.unwrap_or("").trim());
    let lang = language.unwrap_or("").trim();
    let rows = if lang.is_empty() {
        sqlx::query_as::<_, Song>(
            "SELECT id, title, artist, language, metadata_json, youtube_url, file_path, duration_sec, play_count, created_at
             FROM songs
             WHERE title LIKE ? OR artist LIKE ? OR language LIKE ? OR metadata_json LIKE ?
             ORDER BY created_at DESC, id DESC",
        )
        .bind(&pattern)
        .bind(&pattern)
        .bind(&pattern)
        .bind(&pattern)
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query_as::<_, Song>(
            "SELECT id, title, artist, language, metadata_json, youtube_url, file_path, duration_sec, play_count, created_at
             FROM songs
             WHERE (title LIKE ? OR artist LIKE ? OR language LIKE ? OR metadata_json LIKE ?)
               AND LOWER(language) = LOWER(?)
             ORDER BY created_at DESC, id DESC",
        )
        .bind(&pattern)
        .bind(&pattern)
        .bind(&pattern)
        .bind(&pattern)
        .bind(lang)
        .fetch_all(pool)
        .await?
    };
    Ok(rows)
}

/// Finds the best matching song in the library using SQL LIKE on title and optional artist.
pub async fn find_song_match(
    pool: &SqlitePool,
    title: &str,
    artist: &str,
) -> Result<Option<Song>, DbError> {
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Ok(None);
    }
    let title_pattern = format!("%{clean_title}%");
    let clean_artist = artist.trim();

    if !clean_artist.is_empty() {
        let artist_pattern = format!("%{clean_artist}%");
        if let Some(song) = sqlx::query_as::<_, Song>(
            "SELECT id, title, artist, language, metadata_json, youtube_url, file_path, duration_sec, play_count, created_at
             FROM songs
             WHERE LOWER(title) LIKE LOWER(?) AND LOWER(artist) LIKE LOWER(?)
             ORDER BY (LOWER(title) = LOWER(?)) DESC, play_count DESC, id DESC
             LIMIT 1",
        )
        .bind(&title_pattern)
        .bind(&artist_pattern)
        .bind(clean_title)
        .fetch_optional(pool)
        .await?
        {
            return Ok(Some(song));
        }
    }

    let song = sqlx::query_as::<_, Song>(
        "SELECT id, title, artist, language, metadata_json, youtube_url, file_path, duration_sec, play_count, created_at
         FROM songs
         WHERE LOWER(title) LIKE LOWER(?)
         ORDER BY (LOWER(title) = LOWER(?)) DESC, play_count DESC, id DESC
         LIMIT 1",
    )
    .bind(&title_pattern)
    .bind(clean_title)
    .fetch_optional(pool)
    .await?;

    Ok(song)
}

pub async fn get_preferred_key(
    pool: &SqlitePool,
    singer_id: i64,
    song_id: i64,
) -> Result<Option<i32>, DbError> {
    let row: Option<(i32,)> = sqlx::query_as(
        "SELECT key_shift FROM singer_song_keys WHERE singer_id = ? AND song_id = ?",
    )
    .bind(singer_id)
    .bind(song_id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|(k,)| k))
}

pub async fn upsert_preferred_key(
    pool: &SqlitePool,
    singer_id: i64,
    song_id: i64,
    key_shift: i32,
) -> Result<(), DbError> {
    let clamped = clamp_key_shift(key_shift);
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO singer_song_keys (singer_id, song_id, key_shift, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(singer_id, song_id) DO UPDATE SET
             key_shift = excluded.key_shift,
             updated_at = excluded.updated_at",
    )
    .bind(singer_id)
    .bind(song_id)
    .bind(clamped)
    .bind(now)
    .execute(pool)
    .await?;
    Ok(())
}

/// Enqueues a song for a singer. If `requested_key` is `None`, restores the singer's saved key for this song (or 0).
pub async fn enqueue_song(
    pool: &SqlitePool,
    song_id: i64,
    singer_name: &str,
    requested_key: Option<i32>,
    insert_next: bool,
) -> Result<QueueItemView, DbError> {
    let singer = upsert_singer(pool, singer_name).await?;
    let key_shift = match requested_key {
        Some(k) => clamp_key_shift(k),
        None => get_preferred_key(pool, singer.id, song_id)
            .await?
            .unwrap_or(0),
    };

    let mut tx = pool.begin().await?;

    let position: i64 = if insert_next {
        let min_pos: Option<(Option<i64>,)> =
            sqlx::query_as("SELECT MIN(position) FROM queue_items WHERE status = 'queued'")
                .fetch_optional(&mut *tx)
                .await?;
        min_pos.and_then(|(p,)| p).unwrap_or(1) - 1
    } else {
        let max_pos: Option<(Option<i64>,)> =
            sqlx::query_as("SELECT MAX(position) FROM queue_items WHERE status = 'queued'")
                .fetch_optional(&mut *tx)
                .await?;
        max_pos.and_then(|(p,)| p).unwrap_or(0) + 1
    };

    let now = Utc::now().to_rfc3339();
    let res = sqlx::query(
        "INSERT INTO queue_items (song_id, singer_id, key_shift, status, position, queued_at)
         VALUES (?, ?, ?, 'queued', ?, ?)",
    )
    .bind(song_id)
    .bind(singer.id)
    .bind(key_shift)
    .bind(position)
    .bind(now)
    .execute(&mut *tx)
    .await?;

    let item_id = res.last_insert_rowid();
    tx.commit().await?;

    get_queue_item_view(pool, item_id).await
}

async fn get_queue_item_view(pool: &SqlitePool, item_id: i64) -> Result<QueueItemView, DbError> {
    let item = sqlx::query_as::<_, QueueItemView>(
        "SELECT q.id, q.song_id, s.title AS song_title, s.artist AS song_artist, s.file_path,
                q.singer_id, sg.name AS singer_name, q.key_shift, q.status, q.position,
                q.queued_at, q.started_at
         FROM queue_items q
         JOIN songs s ON s.id = q.song_id
         JOIN singers sg ON sg.id = q.singer_id
         WHERE q.id = ?",
    )
    .bind(item_id)
    .fetch_one(pool)
    .await?;
    Ok(item)
}

pub async fn list_queue(pool: &SqlitePool) -> Result<Vec<QueueItemView>, DbError> {
    let rows = sqlx::query_as::<_, QueueItemView>(
        "SELECT q.id, q.song_id, s.title AS song_title, s.artist AS song_artist, s.file_path,
                q.singer_id, sg.name AS singer_name, q.key_shift, q.status, q.position,
                q.queued_at, q.started_at
         FROM queue_items q
         JOIN songs s ON s.id = q.song_id
         JOIN singers sg ON sg.id = q.singer_id
         ORDER BY CASE WHEN q.status = 'playing' THEN 0 ELSE 1 END, q.position ASC, q.id ASC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Resets any leftover `playing` queue items from an interrupted session back to `queued`.
pub async fn recover_interrupted_playing(pool: &SqlitePool) -> Result<u64, DbError> {
    let res = sqlx::query(
        "UPDATE queue_items SET status = 'queued', started_at = NULL WHERE status = 'playing'",
    )
    .execute(pool)
    .await?;
    Ok(res.rows_affected())
}

/// Marks the next queued item as `playing` if nothing is currently playing.
pub async fn pop_next_queued(pool: &SqlitePool) -> Result<Option<QueueItemView>, DbError> {
    let mut tx = pool.begin().await?;

    let existing: Option<(i64,)> =
        sqlx::query_as("SELECT id FROM queue_items WHERE status = 'playing' LIMIT 1")
            .fetch_optional(&mut *tx)
            .await?;
    if existing.is_some() {
        tx.commit().await?;
        return Ok(None);
    }

    let next_id: Option<(i64,)> = sqlx::query_as(
        "SELECT id FROM queue_items WHERE status = 'queued' ORDER BY position ASC, id ASC LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?;

    let Some((id,)) = next_id else {
        tx.commit().await?;
        return Ok(None);
    };

    let now = Utc::now().to_rfc3339();
    sqlx::query("UPDATE queue_items SET status = 'playing', started_at = ? WHERE id = ?")
        .bind(now)
        .bind(id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;
    Ok(Some(get_queue_item_view(pool, id).await?))
}

/// Finishes the currently playing item, records `play_history`, increments `songs.play_count`,
/// and saves `(singer_id, song_id)` key preference.
pub async fn finish_playing_item(
    pool: &SqlitePool,
    item_id: i64,
    outcome: PlayOutcome,
) -> Result<(), DbError> {
    let mut tx = pool.begin().await?;

    let row: Option<(i64, i64, i32)> = sqlx::query_as(
        "SELECT song_id, singer_id, key_shift FROM queue_items WHERE id = ? AND status = 'playing'",
    )
    .bind(item_id)
    .fetch_optional(&mut *tx)
    .await?;

    let Some((song_id, singer_id, key_shift)) = row else {
        tx.commit().await?;
        return Ok(());
    };

    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO play_history (song_id, singer_id, key_shift, outcome, played_at)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(song_id)
    .bind(singer_id)
    .bind(key_shift)
    .bind(outcome.as_str())
    .bind(&now)
    .execute(&mut *tx)
    .await?;

    if outcome == PlayOutcome::Completed {
        sqlx::query("UPDATE songs SET play_count = play_count + 1 WHERE id = ?")
            .bind(song_id)
            .execute(&mut *tx)
            .await?;
    }

    sqlx::query(
        "INSERT INTO singer_song_keys (singer_id, song_id, key_shift, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(singer_id, song_id) DO UPDATE SET
             key_shift = excluded.key_shift,
             updated_at = excluded.updated_at",
    )
    .bind(singer_id)
    .bind(song_id)
    .bind(key_shift)
    .bind(&now)
    .execute(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM queue_items WHERE id = ?")
        .bind(item_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;
    Ok(())
}

pub async fn get_setting(pool: &SqlitePool, key: &str) -> Result<Option<String>, DbError> {
    let row: Option<(String,)> = sqlx::query_as("SELECT value FROM app_settings WHERE key = ?")
        .bind(key)
        .fetch_optional(pool)
        .await?;
    Ok(row.map(|(v,)| v))
}

pub async fn set_setting(pool: &SqlitePool, key: &str, value: &str) -> Result<(), DbError> {
    sqlx::query(
        "INSERT INTO app_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .bind(key)
    .bind(value)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn list_all_settings(pool: &SqlitePool) -> Result<HashMap<String, String>, DbError> {
    let rows: Vec<(String, String)> = sqlx::query_as("SELECT key, value FROM app_settings")
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().collect())
}

pub async fn update_song(
    pool: &SqlitePool,
    song_id: i64,
    title: &str,
    artist: &str,
    language: &str,
    metadata_json: &str,
) -> Result<Song, DbError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(DbError::Validation("song title cannot be empty".into()));
    }
    let normalized_meta = normalize_metadata_json(metadata_json);
    sqlx::query(
        "UPDATE songs SET title = ?, artist = ?, language = ?, metadata_json = ? WHERE id = ?",
    )
    .bind(title)
    .bind(artist.trim())
    .bind(language.trim())
    .bind(&normalized_meta)
    .bind(song_id)
    .execute(pool)
    .await?;

    let song = sqlx::query_as::<_, Song>(
        "SELECT id, title, artist, language, metadata_json, youtube_url, file_path, duration_sec, play_count, created_at
         FROM songs WHERE id = ?",
    )
    .bind(song_id)
    .fetch_one(pool)
    .await?;
    Ok(song)
}

pub async fn delete_song(pool: &SqlitePool, song_id: i64) -> Result<Option<String>, DbError> {
    let row: Option<(String,)> = sqlx::query_as("SELECT file_path FROM songs WHERE id = ?")
        .bind(song_id)
        .fetch_optional(pool)
        .await?;
    if row.is_some() {
        sqlx::query("DELETE FROM songs WHERE id = ?")
            .bind(song_id)
            .execute(pool)
            .await?;
    }
    Ok(row.map(|(p,)| p))
}

pub async fn update_song_file_path(
    pool: &SqlitePool,
    song_id: i64,
    file_path: &str,
) -> Result<(), DbError> {
    sqlx::query("UPDATE songs SET file_path = ? WHERE id = ?")
        .bind(file_path)
        .bind(song_id)
        .execute(pool)
        .await?;
    Ok(())
}

/// Atomically writes a clean, checkpointed copy of the database to `target_db_file` using `VACUUM INTO`.
pub async fn vacuum_into(pool: &SqlitePool, target_db_file: &Path) -> Result<(), DbError> {
    if let Some(parent) = target_db_file.parent() {
        std::fs::create_dir_all(parent).map_err(|e| DbError::Validation(e.to_string()))?;
    }
    sqlx::query("VACUUM INTO ?")
        .bind(target_db_file.to_string_lossy().as_ref())
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn remove_queue_item(pool: &SqlitePool, item_id: i64) -> Result<bool, DbError> {
    let res = sqlx::query("DELETE FROM queue_items WHERE id = ? AND status = 'queued'")
        .bind(item_id)
        .execute(pool)
        .await?;
    Ok(res.rows_affected() > 0)
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QueueMoveAction {
    Top,
    Up,
    Down,
}

pub async fn move_queue_item(
    pool: &SqlitePool,
    item_id: i64,
    action: QueueMoveAction,
) -> Result<(), DbError> {
    let mut tx = pool.begin().await?;
    let queued: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT id, position FROM queue_items WHERE status = 'queued' ORDER BY position ASC, id ASC",
    )
    .fetch_all(&mut *tx)
    .await?;

    let Some(idx) = queued.iter().position(|(id, _)| *id == item_id) else {
        tx.commit().await?;
        return Ok(());
    };

    let mut ordered_ids: Vec<i64> = queued.into_iter().map(|(id, _)| id).collect();
    match action {
        QueueMoveAction::Top => {
            if idx > 0 {
                let id = ordered_ids.remove(idx);
                ordered_ids.insert(0, id);
            }
        }
        QueueMoveAction::Up => {
            if idx > 0 {
                ordered_ids.swap(idx, idx - 1);
            }
        }
        QueueMoveAction::Down => {
            if idx + 1 < ordered_ids.len() {
                ordered_ids.swap(idx, idx + 1);
            }
        }
    }

    for (pos, id) in ordered_ids.into_iter().enumerate() {
        sqlx::query("UPDATE queue_items SET position = ? WHERE id = ?")
            .bind((pos as i64) + 1)
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }

    tx.commit().await?;
    Ok(())
}

pub async fn update_playing_key_shift(
    pool: &SqlitePool,
    key_shift: i32,
) -> Result<Option<QueueItemView>, DbError> {
    let clamped = clamp_key_shift(key_shift);
    let playing: Option<(i64, i64, i64)> = sqlx::query_as(
        "SELECT id, singer_id, song_id FROM queue_items WHERE status = 'playing' LIMIT 1",
    )
    .fetch_optional(pool)
    .await?;

    let Some((item_id, singer_id, song_id)) = playing else {
        return Ok(None);
    };

    sqlx::query("UPDATE queue_items SET key_shift = ? WHERE id = ?")
        .bind(clamped)
        .bind(item_id)
        .execute(pool)
        .await?;
    upsert_preferred_key(pool, singer_id, song_id, clamped).await?;

    Ok(Some(get_queue_item_view(pool, item_id).await?))
}

pub async fn list_singer_history(
    pool: &SqlitePool,
    singer_id: i64,
) -> Result<Vec<PlayHistoryEntry>, DbError> {
    let rows = sqlx::query_as::<_, PlayHistoryEntry>(
        "SELECT h.id, h.song_id, s.title AS song_title, h.singer_id, sg.name AS singer_name,
                h.key_shift, h.outcome, h.played_at
         FROM play_history h
         JOIN songs s ON s.id = h.song_id
         JOIN singers sg ON sg.id = h.singer_id
         WHERE h.singer_id = ?
         ORDER BY h.played_at DESC, h.id DESC",
    )
    .bind(singer_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub const AI_LOG_RETENTION_LIMIT: i64 = 500;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AiLog {
    pub id: i64,
    pub kind: String,
    pub operation: String,
    pub provider: String,
    pub model: String,
    pub status: String,
    pub duration_ms: i64,
    pub prompt_tokens: Option<i64>,
    pub completion_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub input_preview: Option<String>,
    pub output_preview: Option<String>,
    pub error_message: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone)]
pub struct NewAiLog {
    pub kind: String,
    pub operation: String,
    pub provider: String,
    pub model: String,
    pub status: String,
    pub duration_ms: i64,
    pub prompt_tokens: Option<i64>,
    pub completion_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub input_preview: Option<String>,
    pub output_preview: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AiLogStats {
    pub total_calls: i64,
    pub error_count: i64,
    pub avg_duration_ms: f64,
    pub total_tokens: i64,
}

pub async fn insert_ai_log(pool: &SqlitePool, entry: &NewAiLog) -> Result<AiLog, DbError> {
    insert_ai_log_with_limit(pool, entry, AI_LOG_RETENTION_LIMIT).await
}

async fn insert_ai_log_with_limit(
    pool: &SqlitePool,
    entry: &NewAiLog,
    retention_limit: i64,
) -> Result<AiLog, DbError> {
    let now = Utc::now().to_rfc3339();
    let res = sqlx::query(
        "INSERT INTO ai_logs (
            kind, operation, provider, model, status, duration_ms,
            prompt_tokens, completion_tokens, total_tokens,
            input_preview, output_preview, error_message, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&entry.kind)
    .bind(&entry.operation)
    .bind(&entry.provider)
    .bind(&entry.model)
    .bind(&entry.status)
    .bind(entry.duration_ms)
    .bind(entry.prompt_tokens)
    .bind(entry.completion_tokens)
    .bind(entry.total_tokens)
    .bind(&entry.input_preview)
    .bind(&entry.output_preview)
    .bind(&entry.error_message)
    .bind(&now)
    .execute(pool)
    .await?;

    let inserted_id = res.last_insert_rowid();

    if retention_limit > 0 {
        sqlx::query(
            "DELETE FROM ai_logs
             WHERE id NOT IN (
                 SELECT id FROM ai_logs ORDER BY id DESC LIMIT ?
             )",
        )
        .bind(retention_limit)
        .execute(pool)
        .await?;
    }

    let row = sqlx::query_as::<_, AiLog>("SELECT * FROM ai_logs WHERE id = ?")
        .bind(inserted_id)
        .fetch_one(pool)
        .await?;
    Ok(row)
}

pub async fn list_ai_logs(
    pool: &SqlitePool,
    operation: Option<&str>,
    status: Option<&str>,
    limit: i64,
) -> Result<Vec<AiLog>, DbError> {
    let clamped_limit = limit.clamp(1, AI_LOG_RETENTION_LIMIT);
    let op_filter = operation.map(str::trim).filter(|s| !s.is_empty());
    let status_filter = status.map(str::trim).filter(|s| !s.is_empty());

    let mut qb = sqlx::QueryBuilder::new("SELECT * FROM ai_logs WHERE 1=1");
    if let Some(op) = op_filter {
        qb.push(" AND operation = ");
        qb.push_bind(op);
    }
    if let Some(st) = status_filter {
        qb.push(" AND status = ");
        qb.push_bind(st);
    }
    qb.push(" ORDER BY id DESC LIMIT ");
    qb.push_bind(clamped_limit);

    let rows = qb.build_query_as::<AiLog>().fetch_all(pool).await?;
    Ok(rows)
}

pub async fn get_ai_log_stats(pool: &SqlitePool) -> Result<AiLogStats, DbError> {
    let row: (i64, i64, f64, i64) = sqlx::query_as(
        "SELECT
            COUNT(*),
            COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0),
            COALESCE(AVG(CAST(duration_ms AS REAL)), 0.0),
            COALESCE(SUM(COALESCE(total_tokens, 0)), 0)
         FROM ai_logs",
    )
    .fetch_one(pool)
    .await?;

    Ok(AiLogStats {
        total_calls: row.0,
        error_count: row.1,
        avg_duration_ms: row.2,
        total_tokens: row.3,
    })
}

pub async fn clear_ai_logs(pool: &SqlitePool) -> Result<(), DbError> {
    sqlx::query("DELETE FROM ai_logs").execute(pool).await?;
    Ok(())
}

pub fn normalize_artist_type(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "male" | "m" | "boy" | "man" | "男" | "男歌手" => "Male".to_string(),
        "female" | "f" | "girl" | "woman" | "女" | "女歌手" => "Female".to_string(),
        "group" | "band" | "duo" | "團體" | "樂團" | "組合" => "Group".to_string(),
        "other" | "mixed" | "其他" => "Other".to_string(),
        "" => String::new(),
        other => {
            let mut chars = other.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => String::new(),
            }
        }
    }
}

pub async fn upsert_artist_metadata(
    pool: &SqlitePool,
    raw_name: &str,
    artist_type: &str,
    metadata_json: Option<&str>,
) -> Result<(), DbError> {
    let name = raw_name.trim();
    if name.is_empty() {
        return Ok(());
    }
    let normalized_type = normalize_artist_type(artist_type);
    let normalized_meta = metadata_json.map(normalize_metadata_json);
    let now = Utc::now().to_rfc3339();

    sqlx::query(
        "INSERT INTO artists (name, artist_type, metadata_json, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           artist_type = CASE WHEN excluded.artist_type != '' THEN excluded.artist_type ELSE artists.artist_type END,
           metadata_json = CASE WHEN ? IS NOT NULL THEN excluded.metadata_json ELSE artists.metadata_json END",
    )
    .bind(name)
    .bind(&normalized_type)
    .bind(normalized_meta.as_deref().unwrap_or("{}"))
    .bind(&now)
    .bind(normalized_meta.as_deref())
    .execute(pool)
    .await?;

    Ok(())
}

pub async fn update_artist_metadata_explicit(
    pool: &SqlitePool,
    raw_name: &str,
    artist_type: &str,
    metadata_json: &str,
) -> Result<(), DbError> {
    let name = raw_name.trim();
    if name.is_empty() {
        return Err(DbError::Validation("artist name cannot be empty".into()));
    }
    let normalized_type = normalize_artist_type(artist_type);
    let normalized_meta = normalize_metadata_json(metadata_json);
    let now = Utc::now().to_rfc3339();

    sqlx::query(
        "INSERT INTO artists (name, artist_type, metadata_json, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           artist_type = excluded.artist_type,
           metadata_json = excluded.metadata_json",
    )
    .bind(name)
    .bind(&normalized_type)
    .bind(&normalized_meta)
    .bind(&now)
    .execute(pool)
    .await?;

    Ok(())
}

pub async fn list_artists_with_stats(pool: &SqlitePool) -> Result<Vec<ArtistSummary>, DbError> {
    let rows = sqlx::query_as::<_, ArtistSummary>(
        "SELECT
            MIN(TRIM(s.artist)) AS name,
            COALESCE(MAX(a.artist_type), '') AS artist_type,
            COALESCE(MAX(a.metadata_json), '{}') AS metadata_json,
            COUNT(s.id) AS song_count,
            COALESCE(SUM(s.play_count), 0) AS play_count
         FROM songs s
         LEFT JOIN artists a ON LOWER(TRIM(s.artist)) = LOWER(a.name)
         WHERE TRIM(s.artist) != ''
         GROUP BY LOWER(TRIM(s.artist))
         ORDER BY MIN(TRIM(s.artist)) COLLATE NOCASE ASC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn migrations_and_queue_lifecycle_work() {
        let pool = init_pool_from_dsn("sqlite::memory:").await.unwrap();

        let lang = get_setting(&pool, "stage_language").await.unwrap();
        assert_eq!(lang.as_deref(), Some("en"));

        let song = insert_song(
            &pool,
            "Test Song",
            "Test Artist",
            "English",
            "{\"genre\":\"Pop\",\"vocal_type\":\"Solo\"}",
            Some("https://youtube.com/watch?v=dQw4w9WgXcQ"),
            "/tmp/test.mp4",
            210,
        )
        .await
        .unwrap();
        assert_eq!(song.language, "English");
        assert!(song.metadata_json.contains("Pop"));

        // Enqueue with explicit key +2
        let q1 = enqueue_song(&pool, song.id, "Alice", Some(2), false)
            .await
            .unwrap();
        assert_eq!(q1.key_shift, 2);

        // Case-insensitive singer reuse
        let q2 = enqueue_song(&pool, song.id, "alice", Some(-1), true)
            .await
            .unwrap();
        assert_eq!(q1.singer_id, q2.singer_id);

        // insert_next places q2 before q1
        let queue = list_queue(&pool).await.unwrap();
        assert_eq!(queue.len(), 2);
        assert_eq!(queue[0].id, q2.id);

        // Pop next and complete it -> saves preferred key (-1) and increments play_count
        let playing = pop_next_queued(&pool).await.unwrap().unwrap();
        assert_eq!(playing.id, q2.id);
        finish_playing_item(&pool, playing.id, PlayOutcome::Completed)
            .await
            .unwrap();

        let saved_key = get_preferred_key(&pool, q1.singer_id, song.id)
            .await
            .unwrap();
        assert_eq!(saved_key, Some(-1));

        // Next enqueue without explicit key should restore -1
        let q3 = enqueue_song(&pool, song.id, "Alice", None, false)
            .await
            .unwrap();
        assert_eq!(q3.key_shift, -1);

        let songs = list_songs(&pool, Some("Test"), None).await.unwrap();
        assert_eq!(songs[0].play_count, 1);

        let by_lang = list_songs(&pool, None, Some("english")).await.unwrap();
        assert_eq!(by_lang.len(), 1);
        let empty_lang = list_songs(&pool, None, Some("Mandarin")).await.unwrap();
        assert!(empty_lang.is_empty());

        let updated = update_song(
            &pool,
            song.id,
            "New Title",
            "New Artist",
            "Mandarin",
            "{\"genre\":\"Ballad\",\"vocal_type\":\"Duet\"}",
        )
        .await
        .unwrap();
        assert_eq!(updated.language, "Mandarin");
        assert!(updated.metadata_json.contains("Duet"));
    }

    #[tokio::test]
    async fn ai_logs_crud_stats_and_pruning_work() {
        let pool = init_pool_from_dsn("sqlite::memory:").await.unwrap();

        for i in 0..4 {
            let entry = NewAiLog {
                kind: if i == 3 { "stt" } else { "llm" }.to_string(),
                operation: if i % 2 == 0 {
                    "parse_song_metadata"
                } else {
                    "transcribe_audio"
                }
                .to_string(),
                provider: "https://openrouter.ai/api/v1".to_string(),
                model: "google/gemini-2.5-flash".to_string(),
                status: if i == 2 { "error" } else { "ok" }.to_string(),
                duration_ms: 100 * (i + 1),
                prompt_tokens: Some(10),
                completion_tokens: Some(5),
                total_tokens: Some(15),
                input_preview: Some(format!("input-{i}")),
                output_preview: Some(format!("output-{i}")),
                error_message: if i == 2 {
                    Some("timeout".to_string())
                } else {
                    None
                },
            };
            insert_ai_log_with_limit(&pool, &entry, 3).await.unwrap();
        }

        // Retention limit 3 keeps only the latest 3 rows (indices 1, 2, 3)
        let all = list_ai_logs(&pool, None, None, 50).await.unwrap();
        assert_eq!(all.len(), 3);
        assert_eq!(all[0].input_preview.as_deref(), Some("input-3"));

        let errors = list_ai_logs(&pool, None, Some("error"), 50).await.unwrap();
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].error_message.as_deref(), Some("timeout"));

        let stats = get_ai_log_stats(&pool).await.unwrap();
        assert_eq!(stats.total_calls, 3);
        assert_eq!(stats.error_count, 1);
        assert_eq!(stats.total_tokens, 45);
        assert!((stats.avg_duration_ms - 300.0).abs() < 0.01);

        clear_ai_logs(&pool).await.unwrap();
        assert!(list_ai_logs(&pool, None, None, 50)
            .await
            .unwrap()
            .is_empty());
    }
}
