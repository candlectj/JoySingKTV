use std::collections::HashMap;
use std::path::Path;
use std::str::FromStr;
use std::sync::OnceLock;

use chrono::Utc;
use ferrous_opencc::{config::BuiltinConfig, OpenCC};
use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{FromRow, Sqlite, SqlitePool, Transaction};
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
    if get_setting(&pool, "tc_backfill_v1").await?.as_deref() != Some("1") {
        backfill_traditional_chinese(&pool).await?;
        set_setting(&pool, "tc_backfill_v1", "1").await?;
    }
    backfill_song_search_index(&pool).await?;
    Ok(pool)
}

/// Converts Simplified/Traditional Chinese input to Taiwan Traditional Chinese via OpenCC `s2tw`.
pub fn normalize_to_traditional(input: &str) -> String {
    static OPENCC_S2TW: OnceLock<OpenCC> = OnceLock::new();
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let converter = OPENCC_S2TW.get_or_init(|| {
        OpenCC::from_config(BuiltinConfig::S2tw)
            .expect("built-in OpenCC s2tw configuration must load")
    });
    converter.convert(trimmed)
}

fn normalize_json_value_to_traditional(val: serde_json::Value) -> serde_json::Value {
    match val {
        serde_json::Value::String(s) => serde_json::Value::String(normalize_to_traditional(&s)),
        serde_json::Value::Array(items) => serde_json::Value::Array(
            items
                .into_iter()
                .map(normalize_json_value_to_traditional)
                .collect(),
        ),
        serde_json::Value::Object(map) => serde_json::Value::Object(
            map.into_iter()
                .map(|(k, v)| (k, normalize_json_value_to_traditional(v)))
                .collect(),
        ),
        other => other,
    }
}

/// Converts existing `songs` and `artists` rows from Simplified to Traditional Chinese idempotently.
pub async fn backfill_traditional_chinese(pool: &SqlitePool) -> Result<u64, DbError> {
    let mut updated_count = 0u64;
    let mut tx = pool.begin().await?;

    let songs: Vec<(i64, String, String, String, String)> =
        sqlx::query_as("SELECT id, title, artist, language, metadata_json FROM songs")
            .fetch_all(&mut *tx)
            .await?;

    for (id, title, artist, language, metadata_json) in songs {
        let new_title = normalize_to_traditional(&title);
        let new_artist = normalize_to_traditional(&artist);
        let new_meta = normalize_metadata_json(&metadata_json);
        if new_title != title || new_artist != artist || new_meta != metadata_json {
            sqlx::query(
                "UPDATE songs SET title = ?, artist = ?, metadata_json = ? WHERE id = ?",
            )
            .bind(&new_title)
            .bind(&new_artist)
            .bind(&new_meta)
            .bind(id)
            .execute(&mut *tx)
            .await?;
            upsert_song_search_index(&mut tx, id, &new_title, &new_artist, &language, &new_meta)
                .await?;
            updated_count += 1;
        }
    }

    let artists: Vec<(i64, String, String, String)> =
        sqlx::query_as("SELECT id, name, artist_type, metadata_json FROM artists")
            .fetch_all(&mut *tx)
            .await?;

    for (id, name, artist_type, metadata_json) in artists {
        let new_name = normalize_to_traditional(&name);
        let new_meta = normalize_metadata_json(&metadata_json);
        if new_name == name && new_meta == metadata_json {
            continue;
        }

        let collision: Option<(i64, String, String)> = sqlx::query_as(
            "SELECT id, artist_type, metadata_json FROM artists WHERE name = ? COLLATE NOCASE AND id != ? LIMIT 1",
        )
        .bind(&new_name)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some((target_id, target_type, target_meta)) = collision {
            let merged_type = if target_type.is_empty() {
                artist_type
            } else {
                target_type
            };
            let merged_meta = if target_meta == "{}" && new_meta != "{}" {
                new_meta
            } else {
                normalize_metadata_json(&target_meta)
            };
            sqlx::query("UPDATE artists SET artist_type = ?, metadata_json = ? WHERE id = ?")
                .bind(&merged_type)
                .bind(&merged_meta)
                .bind(target_id)
                .execute(&mut *tx)
                .await?;
            sqlx::query("DELETE FROM artists WHERE id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query("UPDATE artists SET name = ?, metadata_json = ? WHERE id = ?")
                .bind(&new_name)
                .bind(&new_meta)
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        updated_count += 1;
    }

    tx.commit().await?;
    Ok(updated_count)
}

/// Converts Traditional/Simplified Chinese and ASCII input into a canonical lowercase, trimmed
/// Simplified Chinese string using OpenCC `tw2s`.
pub fn normalize_for_search(input: &str) -> String {
    static OPENCC_TW2S: OnceLock<OpenCC> = OnceLock::new();
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let converter = OPENCC_TW2S.get_or_init(|| {
        OpenCC::from_config(BuiltinConfig::Tw2s)
            .expect("built-in OpenCC tw2s configuration must load")
    });
    converter.convert(trimmed).to_ascii_lowercase()
}

/// Escapes a normalized string as an FTS5 phrase literal so punctuation does not cause syntax errors.
fn fts5_phrase(normalized: &str) -> String {
    format!("\"{}\"", normalized.replace('"', "\"\""))
}

fn fts5_column_phrase(column: &str, normalized: &str) -> String {
    format!("{column} : {}", fts5_phrase(normalized))
}

async fn upsert_song_search_index(
    tx: &mut Transaction<'_, Sqlite>,
    song_id: i64,
    title: &str,
    artist: &str,
    language: &str,
    metadata_json: &str,
) -> Result<(), DbError> {
    sqlx::query("DELETE FROM song_search_fts WHERE rowid = ?")
        .bind(song_id)
        .execute(&mut **tx)
        .await?;

    sqlx::query(
        "INSERT INTO song_search_fts (rowid, search_title, search_artist, search_language, search_metadata)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(song_id)
    .bind(normalize_for_search(title))
    .bind(normalize_for_search(artist))
    .bind(normalize_for_search(language))
    .bind(normalize_for_search(metadata_json))
    .execute(&mut **tx)
    .await?;

    Ok(())
}

async fn delete_song_search_index(
    tx: &mut Transaction<'_, Sqlite>,
    song_id: i64,
) -> Result<(), DbError> {
    sqlx::query("DELETE FROM song_search_fts WHERE rowid = ?")
        .bind(song_id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Idempotently populates any `songs` rows missing from `song_search_fts`.
pub async fn backfill_song_search_index(pool: &SqlitePool) -> Result<u64, DbError> {
    let missing: Vec<(i64, String, String, String, String)> = sqlx::query_as(
        "SELECT s.id, s.title, s.artist, s.language, s.metadata_json
         FROM songs s
         LEFT JOIN song_search_fts f ON f.rowid = s.id
         WHERE f.rowid IS NULL",
    )
    .fetch_all(pool)
    .await?;

    if missing.is_empty() {
        return Ok(0);
    }

    let count = missing.len() as u64;
    let mut tx = pool.begin().await?;
    for (id, title, artist, language, metadata_json) in missing {
        upsert_song_search_index(&mut tx, id, &title, &artist, &language, &metadata_json).await?;
    }
    tx.commit().await?;
    Ok(count)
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
        Ok(serde_json::Value::Object(map)) => {
            normalize_json_value_to_traditional(serde_json::Value::Object(map)).to_string()
        }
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
    let title = normalize_to_traditional(title);
    if title.is_empty() {
        return Err(DbError::Validation("song title cannot be empty".into()));
    }
    let now = Utc::now().to_rfc3339();
    let artist = normalize_to_traditional(artist);
    let language = language.trim();
    let normalized_meta = normalize_metadata_json(metadata_json);

    let mut tx = pool.begin().await?;
    let res = sqlx::query(
        "INSERT INTO songs (title, artist, language, metadata_json, youtube_url, file_path, duration_sec, play_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
    )
    .bind(&title)
    .bind(&artist)
    .bind(language)
    .bind(&normalized_meta)
    .bind(youtube_url)
    .bind(file_path)
    .bind(duration_sec)
    .bind(&now)
    .execute(&mut *tx)
    .await?;

    let id = res.last_insert_rowid();
    upsert_song_search_index(&mut tx, id, &title, &artist, language, &normalized_meta).await?;
    tx.commit().await?;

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
    let norm_query = normalize_for_search(query.unwrap_or(""));
    let lang = language.unwrap_or("").trim();

    let mut qb = sqlx::QueryBuilder::new(
        "SELECT s.id, s.title, s.artist, s.language, s.metadata_json, s.youtube_url, s.file_path, s.duration_sec, s.play_count, s.created_at
         FROM songs s",
    );

    if !norm_query.is_empty() {
        qb.push(" JOIN song_search_fts f ON f.rowid = s.id");
    }

    qb.push(" WHERE 1=1");

    if !norm_query.is_empty() {
        let tokens: Vec<&str> = norm_query.split_whitespace().collect();
        let mut fts_phrases = Vec::new();
        let mut like_tokens = Vec::new();
        for token in tokens {
            if token.chars().count() >= 3 {
                fts_phrases.push(fts5_phrase(token));
            } else {
                like_tokens.push(token);
            }
        }
        if !fts_phrases.is_empty() {
            qb.push(" AND song_search_fts MATCH ");
            qb.push_bind(fts_phrases.join(" AND "));
        }
        for token in like_tokens {
            let pattern = format!("%{token}%");
            qb.push(" AND (f.search_title LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" OR f.search_artist LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" OR f.search_language LIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" OR f.search_metadata LIKE ");
            qb.push_bind(pattern);
            qb.push(")");
        }
    }

    if !lang.is_empty() {
        qb.push(" AND LOWER(s.language) = LOWER(");
        qb.push_bind(lang);
        qb.push(")");
    }

    qb.push(" ORDER BY s.created_at DESC, s.id DESC");

    let rows = qb.build_query_as::<Song>().fetch_all(pool).await?;
    Ok(rows)
}

/// Finds the best matching song in the library using normalized TC/SC search on title and optional artist.
pub async fn find_song_match(
    pool: &SqlitePool,
    title: &str,
    artist: &str,
) -> Result<Option<Song>, DbError> {
    let norm_title = normalize_for_search(title);
    if norm_title.is_empty() {
        return Ok(None);
    }
    let norm_artist = normalize_for_search(artist);

    if !norm_artist.is_empty() {
        let mut qb = sqlx::QueryBuilder::new(
            "SELECT s.id, s.title, s.artist, s.language, s.metadata_json, s.youtube_url, s.file_path, s.duration_sec, s.play_count, s.created_at
             FROM songs s
             JOIN song_search_fts f ON f.rowid = s.id
             WHERE 1=1",
        );

        let mut match_clauses = Vec::new();
        let title_use_fts = norm_title.chars().count() >= 3;
        let artist_use_fts = norm_artist.chars().count() >= 3;

        if title_use_fts {
            match_clauses.push(fts5_column_phrase("search_title", &norm_title));
        }
        if artist_use_fts {
            match_clauses.push(fts5_column_phrase("search_artist", &norm_artist));
        }
        if !match_clauses.is_empty() {
            qb.push(" AND song_search_fts MATCH ");
            qb.push_bind(match_clauses.join(" AND "));
        }
        if !title_use_fts {
            qb.push(" AND f.search_title LIKE ");
            qb.push_bind(format!("%{norm_title}%"));
        }
        if !artist_use_fts {
            qb.push(" AND f.search_artist LIKE ");
            qb.push_bind(format!("%{norm_artist}%"));
        }

        qb.push(" ORDER BY (f.search_title = ");
        qb.push_bind(&norm_title);
        qb.push(") DESC, s.play_count DESC, s.id DESC LIMIT 1");

        if let Some(song) = qb.build_query_as::<Song>().fetch_optional(pool).await? {
            return Ok(Some(song));
        }
    }

    let mut qb = sqlx::QueryBuilder::new(
        "SELECT s.id, s.title, s.artist, s.language, s.metadata_json, s.youtube_url, s.file_path, s.duration_sec, s.play_count, s.created_at
         FROM songs s
         JOIN song_search_fts f ON f.rowid = s.id
         WHERE ",
    );
    if norm_title.chars().count() >= 3 {
        qb.push("song_search_fts MATCH ");
        qb.push_bind(fts5_column_phrase("search_title", &norm_title));
    } else {
        qb.push("f.search_title LIKE ");
        qb.push_bind(format!("%{norm_title}%"));
    }
    qb.push(" ORDER BY (f.search_title = ");
    qb.push_bind(&norm_title);
    qb.push(") DESC, s.play_count DESC, s.id DESC LIMIT 1");

    let song = qb.build_query_as::<Song>().fetch_optional(pool).await?;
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
    let title = normalize_to_traditional(title);
    if title.is_empty() {
        return Err(DbError::Validation("song title cannot be empty".into()));
    }
    let artist = normalize_to_traditional(artist);
    let language = language.trim();
    let normalized_meta = normalize_metadata_json(metadata_json);

    let mut tx = pool.begin().await?;
    sqlx::query(
        "UPDATE songs SET title = ?, artist = ?, language = ?, metadata_json = ? WHERE id = ?",
    )
    .bind(&title)
    .bind(&artist)
    .bind(language)
    .bind(&normalized_meta)
    .bind(song_id)
    .execute(&mut *tx)
    .await?;
    upsert_song_search_index(&mut tx, song_id, &title, &artist, language, &normalized_meta).await?;
    tx.commit().await?;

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
    let mut tx = pool.begin().await?;
    let row: Option<(String,)> = sqlx::query_as("SELECT file_path FROM songs WHERE id = ?")
        .bind(song_id)
        .fetch_optional(&mut *tx)
        .await?;
    if row.is_some() {
        sqlx::query("DELETE FROM songs WHERE id = ?")
            .bind(song_id)
            .execute(&mut *tx)
            .await?;
        delete_song_search_index(&mut tx, song_id).await?;
    }
    tx.commit().await?;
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
    let name = normalize_to_traditional(raw_name);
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
    .bind(&name)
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
    let name = normalize_to_traditional(raw_name);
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
    .bind(&name)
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
         LEFT JOIN artists a ON TRIM(s.artist) = a.name COLLATE NOCASE
         WHERE TRIM(s.artist) != ''
         GROUP BY LOWER(TRIM(s.artist))
         ORDER BY MIN(TRIM(s.artist)) COLLATE NOCASE ASC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Picks a random song ID from the library, preferring a song other than `exclude_id`.
pub async fn pick_random_song_id(
    pool: &SqlitePool,
    exclude_id: Option<i64>,
) -> Result<Option<i64>, DbError> {
    if let Some(ex) = exclude_id {
        let row: Option<(i64,)> =
            sqlx::query_as("SELECT id FROM songs WHERE id != ? ORDER BY RANDOM() LIMIT 1")
                .bind(ex)
                .fetch_optional(pool)
                .await?;
        if let Some((id,)) = row {
            return Ok(Some(id));
        }
    }
    let row: Option<(i64,)> = sqlx::query_as("SELECT id FROM songs ORDER BY RANDOM() LIMIT 1")
        .fetch_optional(pool)
        .await?;
    Ok(row.map(|(id,)| id))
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

    #[tokio::test]
    async fn bidirectional_tc_sc_search_fts_and_fallback_work() {
        let pool = init_pool_from_dsn("sqlite::memory:").await.unwrap();

        // Stored in Traditional Chinese
        let tc_song = insert_song(
            &pool,
            "髮如雪",
            "周杰倫",
            "Mandarin",
            "{\"genre\":\"流行\"}",
            None,
            "/tmp/hair_like_snow.mp4",
            299,
        )
        .await
        .unwrap();

        // Stored in Simplified Chinese
        let sc_song = insert_song(
            &pool,
            "台北的夜晚",
            "蔡依林",
            "Mandarin",
            "{\"genre\":\"情歌\"}",
            None,
            "/tmp/taipei_night.mp4",
            245,
        )
        .await
        .unwrap();

        // 1. Canonical display values are normalized to Traditional Chinese via s2tw
        assert_eq!(tc_song.title, "髮如雪");
        assert_eq!(tc_song.artist, "周杰倫");
        assert_eq!(sc_song.title, "臺北的夜晚");

        // Inserting Simplified Chinese converts canonical fields to Traditional Chinese
        let listen_song = insert_song(
            &pool,
            "听妈妈的话",
            "周杰伦",
            "Mandarin",
            "{\"genre\":\"流行\",\"mood\":\"温暖\"}",
            None,
            "/tmp/listen_to_mom.mp4",
            265,
        )
        .await
        .unwrap();
        assert_eq!(listen_song.title, "聽媽媽的話");
        assert_eq!(listen_song.artist, "周杰倫");
        assert!(listen_song.metadata_json.contains("溫暖"));

        // Single-char search works in both Simplified (听) and Traditional (聽)
        let res = list_songs(&pool, Some("听"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, listen_song.id);
        let res = list_songs(&pool, Some("聽"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, listen_song.id);

        // Multi-token search matches across artist + title in either script
        let res = list_songs(&pool, Some("周杰伦 听"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, listen_song.id);
        let res = list_songs(&pool, Some("周杰倫 聽"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, listen_song.id);

        // Backfill converts legacy Simplified rows in `songs` and `artists` idempotently
        sqlx::query("UPDATE songs SET title = '听妈妈的话', artist = '周杰伦' WHERE id = ?")
            .bind(listen_song.id)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO artists (name, artist_type, metadata_json, created_at) VALUES ('周杰伦', 'Male', '{}', '2026-01-01T00:00:00Z')")
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(backfill_traditional_chinese(&pool).await.unwrap(), 2);
        assert_eq!(backfill_traditional_chinese(&pool).await.unwrap(), 0);
        let backfilled = list_songs(&pool, Some("聽"), None).await.unwrap();
        assert_eq!(backfilled[0].title, "聽媽媽的話");
        assert_eq!(backfilled[0].artist, "周杰倫");

        // 2. Simplified query finds Traditional song (>= 3 chars, FTS5 trigram)
        let res = list_songs(&pool, Some("发如雪"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, tc_song.id);
        assert_eq!(res[0].title, "髮如雪");

        // 3. Simplified artist query finds both songs by 周杰倫 (>= 3 chars, FTS5 trigram)
        let res = list_songs(&pool, Some("周杰伦"), None).await.unwrap();
        assert_eq!(res.len(), 2);
        assert!(res.iter().any(|s| s.id == tc_song.id));
        assert!(res.iter().any(|s| s.id == listen_song.id));

        // 4. One-to-many variants (髮 / 發 / 发, 臺 / 台)
        let res = list_songs(&pool, Some("發如雪"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, tc_song.id);

        let res = list_songs(&pool, Some("臺北的夜晚"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, sc_song.id);

        // 5. 1-2 character CJK queries use LIKE fallback
        let res = list_songs(&pool, Some("周"), None).await.unwrap();
        assert_eq!(res.len(), 2);
        assert!(res.iter().any(|s| s.id == tc_song.id));
        assert!(res.iter().any(|s| s.id == listen_song.id));

        let res = list_songs(&pool, Some("臺北"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, sc_song.id);

        // 6. Metadata search works across TC/SC
        let res = list_songs(&pool, Some("情歌"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, sc_song.id);

        // 7. Punctuation / quotes do not trigger FTS5 syntax errors
        let res = list_songs(&pool, Some("\"发如雪\""), None).await.unwrap();
        assert!(res.is_empty());

        // 8. find_song_match matches voice/AI transcript across TC/SC (both >=3 and 1-2 chars)
        let matched = find_song_match(&pool, "发如雪", "周杰伦")
            .await
            .unwrap()
            .expect("should match tc_song");
        assert_eq!(matched.id, tc_song.id);

        let matched_short = find_song_match(&pool, "臺北", "蔡")
            .await
            .unwrap()
            .expect("should match sc_song");
        assert_eq!(matched_short.id, sc_song.id);

        // 9. Update keeps FTS5 index in sync
        update_song(
            &pool,
            tc_song.id,
            "晴天",
            "周杰倫",
            "Mandarin",
            "{\"genre\":\"搖滾\"}",
        )
        .await
        .unwrap();
        assert!(list_songs(&pool, Some("发如雪"), None)
            .await
            .unwrap()
            .is_empty());
        let res = list_songs(&pool, Some("晴天"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, tc_song.id);
        let res = list_songs(&pool, Some("摇滚"), None).await.unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].id, tc_song.id);

        // 10. Idempotent backfill repopulates missing rows
        sqlx::query("DELETE FROM song_search_fts WHERE rowid = ?")
            .bind(tc_song.id)
            .execute(&pool)
            .await
            .unwrap();
        assert!(list_songs(&pool, Some("晴天"), None)
            .await
            .unwrap()
            .is_empty());
        assert_eq!(backfill_song_search_index(&pool).await.unwrap(), 1);
        assert_eq!(backfill_song_search_index(&pool).await.unwrap(), 0);
        assert_eq!(list_songs(&pool, Some("晴天"), None).await.unwrap().len(), 1);

        // 11. Delete removes FTS5 row
        delete_song(&pool, tc_song.id).await.unwrap();
        let remaining: (i64,) =
            sqlx::query_as("SELECT COUNT(*) FROM song_search_fts WHERE rowid = ?")
                .bind(tc_song.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(remaining.0, 0);
    }
}
