use std::collections::HashMap;

use axum::body::Body;
use axum::extract::ws::{Message, WebSocket};
use axum::extract::{DefaultBodyLimit, Multipart, Path, Query, Request, State, WebSocketUpgrade};
use axum::http::{header, HeaderValue, Method, StatusCode, Uri};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post, put};
use axum::{Json, Router};
use rust_embed::Embed;
use serde::Deserialize;
use serde_json::{json, Value};
use tracing::warn;

use crate::ai::{self, AiConfig, AiError, SttConfig};
use crate::db::{self, DbError, QueueMoveAction};
use crate::downloader::{self, AutoEnqueueOptions, DownloadError};
use crate::mpv::StageMode;
use crate::osd;
use crate::settings;
use crate::state::{AppState, ServerEvent};
use crate::system;

#[derive(Embed)]
#[folder = "../dist"]
struct FrontendAssets;

#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn bad_request(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            message: msg.into(),
        }
    }

    fn internal(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: msg.into(),
        }
    }
}

impl From<DbError> for ApiError {
    fn from(err: DbError) -> Self {
        match err {
            DbError::Validation(msg) => Self::bad_request(msg),
            other => Self::internal(other.to_string()),
        }
    }
}

impl From<DownloadError> for ApiError {
    fn from(err: DownloadError) -> Self {
        Self::bad_request(err.to_string())
    }
}

impl From<AiError> for ApiError {
    fn from(err: AiError) -> Self {
        match err {
            AiError::NotConfigured => Self::bad_request(err.to_string()),
            other => Self::internal(other.to_string()),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(json!({ "error": self.message }))).into_response()
    }
}

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health_handler))
        .route(
            "/api/dependencies/install",
            post(dependencies_install_handler),
        )
        .route(
            "/api/dependencies/install-status",
            get(dependencies_install_status_handler),
        )
        .route("/api/state", get(state_handler))
        .route(
            "/api/settings",
            get(get_settings_handler).put(put_settings_handler),
        )
        .route("/api/songs", get(list_songs_handler))
        .route(
            "/api/songs/{id}",
            patch(update_song_handler).delete(delete_song_handler),
        )
        .route("/api/artists", get(list_artists_handler))
        .route("/api/artists/{name}", put(update_artist_handler))
        .route("/api/singers", get(list_singers_handler))
        .route("/api/singers/{id}/history", get(singer_history_handler))
        .route(
            "/api/singers/{id}/preferred-key",
            get(preferred_key_handler),
        )
        .route("/api/queue", post(enqueue_handler))
        .route("/api/queue/{id}/move", patch(move_queue_handler))
        .route("/api/queue/{id}", delete(remove_queue_handler))
        .route("/api/player/toggle-pause", post(toggle_pause_handler))
        .route("/api/player/next", post(next_song_handler))
        .route("/api/player/seek", post(seek_handler))
        .route("/api/player/start-now", post(start_now_handler))
        .route("/api/player/key", post(key_shift_handler))
        .route("/api/player/stage-mode", post(stage_mode_handler))
        .route("/api/player/stage-display", post(stage_display_handler))
        .route("/api/player/on-top", post(player_on_top_handler))
        .route("/api/player/stage-qr", post(stage_qr_handler))
        .route("/api/player/focus-stage", post(focus_stage_handler))
        .route("/api/player/restart-stage", post(restart_stage_handler))
        .route("/api/player/audio-devices", get(list_audio_devices_handler))
        .route("/api/player/audio-device", post(set_audio_device_handler))
        .route(
            "/api/player/audio-device/test",
            post(test_audio_device_handler),
        )
        .route("/api/admin/storage", get(get_storage_handler))
        .route("/api/admin/storage/db", put(set_db_dir_handler))
        .route("/api/admin/storage/media", put(set_media_dir_handler))
        .route("/api/admin/update/status", get(update_status_handler))
        .route("/api/admin/update/check", post(update_check_handler))
        .route("/api/admin/update/apply", post(update_apply_handler))
        .route("/api/system/shutdown", post(system_shutdown_handler))
        .route("/api/system/restart", post(system_restart_handler))
        .route("/api/admin/youtube/search", post(youtube_search_handler))
        .route("/api/admin/youtube/probe", post(youtube_probe_handler))
        .route("/api/admin/youtube/preview", post(youtube_preview_handler))
        .route(
            "/api/admin/youtube/download",
            post(youtube_download_handler),
        )
        .route(
            "/api/admin/youtube/downloads",
            delete(clear_finished_downloads_handler),
        )
        .route(
            "/api/admin/youtube/downloads/{job_id}",
            delete(dismiss_download_handler),
        )
        .route(
            "/api/admin/ai/parse-metadata",
            post(ai_parse_metadata_handler),
        )
        .route("/api/admin/ai/test", post(ai_test_connection_handler))
        .route(
            "/api/admin/ai/logs",
            get(ai_logs_list_handler).delete(ai_logs_clear_handler),
        )
        .route(
            "/api/voice/queue",
            post(voice_queue_handler).layer(DefaultBodyLimit::max(25 * 1024 * 1024)),
        )
        .route("/api/voice/text-queue", post(voice_text_queue_handler))
        .route(
            "/api/voice/confirm-download",
            post(voice_confirm_download_handler),
        )
        .route("/ws", get(ws_handler))
        .fallback(static_spa_handler)
        .layer(middleware::from_fn(cors_middleware))
        .with_state(state)
}

async fn cors_middleware(req: Request, next: Next) -> Response {
    let req_headers = req
        .headers()
        .get(header::ACCESS_CONTROL_REQUEST_HEADERS)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    let mut resp = if req.method() == Method::OPTIONS {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(req).await
    };

    let headers = resp.headers_mut();
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, PUT, PATCH, DELETE, OPTIONS"),
    );
    let allow_headers = req_headers
        .and_then(|h| HeaderValue::from_str(&h).ok())
        .unwrap_or_else(|| HeaderValue::from_static("content-type"));
    headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, allow_headers);
    resp
}

async fn health_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let all = db::list_all_settings(&state.db).await?;
    let mpv_bin = settings::resolve_binary(
        &state.app_data_dir,
        all.get("mpv_path").map(String::as_str),
        "mpv",
    );
    let ytdlp_bin = settings::resolve_binary(
        &state.app_data_dir,
        all.get("ytdlp_path").map(String::as_str),
        "yt-dlp",
    );
    let ffmpeg_bin = settings::resolve_binary(
        &state.app_data_dir,
        all.get("ffmpeg_path").map(String::as_str),
        "ffmpeg",
    );
    let port = state.effective_port().await;

    let report = settings::collect_health_report(
        &mpv_bin,
        &ytdlp_bin,
        &ffmpeg_bin,
        port,
        state.is_lan_https(),
    )
    .await;
    let runtime = state.runtime_capabilities().await;
    Ok(Json(json!({
        "status": "ok",
        "app_version": env!("CARGO_PKG_VERSION"),
        "dependencies": report,
        "runtime": runtime,
    })))
}

#[derive(Deserialize, Default)]
struct InstallDependenciesPayload {
    #[serde(default)]
    packages: Option<Vec<String>>,
}

async fn dependencies_install_handler(
    State(state): State<AppState>,
    payload: Option<Json<InstallDependenciesPayload>>,
) -> Json<Value> {
    let requested = payload.and_then(|p| p.0.packages);
    let install_state = settings::installer::start_install_missing(state, requested).await;
    Json(serde_json::to_value(install_state).unwrap_or_default())
}

async fn dependencies_install_status_handler(State(state): State<AppState>) -> Json<Value> {
    let install_state = state.install_state.read().await.clone();
    Json(serde_json::to_value(install_state).unwrap_or_default())
}

#[derive(Deserialize, Default)]
struct CheckUpdatePayload {
    #[serde(default = "default_true")]
    force: bool,
}

fn default_true() -> bool {
    true
}

async fn update_status_handler(State(state): State<AppState>) -> Json<Value> {
    let status = crate::updater::get_status(&state).await;
    Json(serde_json::to_value(status).unwrap_or_default())
}

async fn update_check_handler(
    State(state): State<AppState>,
    payload: Option<Json<CheckUpdatePayload>>,
) -> Result<Json<Value>, ApiError> {
    let force = payload.map(|p| p.0.force).unwrap_or(true);
    match crate::updater::check_for_update(&state, force).await {
        Ok(status) => Ok(Json(serde_json::to_value(status).unwrap_or_default())),
        Err(msg) => Err(ApiError::bad_request(msg)),
    }
}

async fn update_apply_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    match crate::updater::start_apply_update(state).await {
        Ok(status) => Ok(Json(serde_json::to_value(status).unwrap_or_default())),
        Err(msg) => Err(ApiError::bad_request(msg)),
    }
}

async fn state_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let snap = state.snapshot().await?;
    let mut val = serde_json::to_value(snap).unwrap_or_default();
    if let Some(obj) = val.as_object_mut() {
        obj.insert(
            "runtime".to_string(),
            serde_json::to_value(state.runtime_capabilities().await).unwrap_or_default(),
        );
    }
    Ok(Json(val))
}

async fn get_settings_handler(
    State(state): State<AppState>,
) -> Result<Json<HashMap<String, String>>, ApiError> {
    Ok(Json(db::list_all_settings(&state.db).await?))
}

async fn put_settings_handler(
    State(state): State<AppState>,
    Json(updates): Json<HashMap<String, String>>,
) -> Result<Json<HashMap<String, String>>, ApiError> {
    let mut stage_lang_changed = false;
    for (k, v) in updates {
        if k == "intermission_sec" {
            let parsed = v
                .trim()
                .parse::<u32>()
                .map_err(|_| ApiError::bad_request("intermission_sec must be an integer (0-15)"))?;
            let clamped = parsed.min(crate::state::MAX_INTERMISSION_SEC);
            db::set_setting(&state.db, &k, &clamped.to_string()).await?;
            continue;
        }
        if k == "yt_max_resolution" {
            let trimmed = v.trim();
            if !matches!(trimmed, "unlimited" | "1080" | "720" | "480" | "360") {
                return Err(ApiError::bad_request(
                    "yt_max_resolution must be one of: unlimited, 1080, 720, 480, 360",
                ));
            }
            db::set_setting(&state.db, &k, trimmed).await?;
            continue;
        }
        if k == "server_port" && state.is_setting_locked("server_port") {
            return Err(ApiError::bad_request(
                "server_port is locked by CLI flag (--port) or JOYSING_PORT",
            ));
        }
        if matches!(
            k.as_str(),
            "stage_language"
                | "server_port"
                | "mpv_path"
                | "ytdlp_path"
                | "ffmpeg_path"
                | "audio_device"
                | "ai_provider"
                | "ai_base_url"
                | "ai_api_key"
                | "ai_model"
                | "ai_stt_model"
                | "ai_stt_base_url"
                | "ai_stt_api_key"
                | "ai_metadata_schema"
                | "lan_https_enabled"
                | "auto_play_random"
                | "yt_search_filters"
                | "yt_active_filters"
        ) {
            if k == "stage_language" {
                stage_lang_changed = true;
            }
            db::set_setting(&state.db, &k, &v).await?;
        }
    }
    let all = db::list_all_settings(&state.db).await?;
    state.broadcast(ServerEvent::SettingsUpdated(all.clone()));
    if stage_lang_changed {
        state.refresh_stage_overlays().await;
    }
    Ok(Json(all))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: Option<String>,
    lang: Option<String>,
}

async fn list_songs_handler(
    State(state): State<AppState>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<Value>, ApiError> {
    let songs = db::list_songs(&state.db, query.q.as_deref(), query.lang.as_deref()).await?;
    Ok(Json(serde_json::to_value(songs).unwrap_or_default()))
}

fn default_metadata_json() -> String {
    "{}".to_string()
}

#[derive(Deserialize)]
struct UpdateSongPayload {
    title: String,
    artist: String,
    #[serde(default)]
    language: String,
    #[serde(default = "default_metadata_json")]
    metadata_json: String,
    #[serde(default)]
    artist_type: Option<String>,
}

async fn update_song_handler(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(payload): Json<UpdateSongPayload>,
) -> Result<Json<Value>, ApiError> {
    let song = db::update_song(
        &state.db,
        id,
        &payload.title,
        &payload.artist,
        &payload.language,
        &payload.metadata_json,
    )
    .await?;
    if let Some(ref artist_type) = payload.artist_type {
        let _ = db::upsert_artist_metadata(&state.db, &song.artist, artist_type, None).await;
    }
    state.broadcast(ServerEvent::LibraryUpdated);
    Ok(Json(serde_json::to_value(song).unwrap_or_default()))
}

async fn list_artists_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let artists = db::list_artists_with_stats(&state.db).await?;
    Ok(Json(serde_json::to_value(artists).unwrap_or_default()))
}

#[derive(Deserialize)]
struct UpdateArtistPayload {
    #[serde(default)]
    artist_type: String,
    #[serde(default = "default_metadata_json")]
    metadata_json: String,
}

async fn update_artist_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
    Json(payload): Json<UpdateArtistPayload>,
) -> Result<Json<Value>, ApiError> {
    db::update_artist_metadata_explicit(
        &state.db,
        &name,
        &payload.artist_type,
        &payload.metadata_json,
    )
    .await?;
    state.broadcast(ServerEvent::LibraryUpdated);
    Ok(Json(json!({ "ok": true })))
}

async fn delete_song_handler(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    let deleted_path = db::delete_song(&state.db, id).await?;
    if let Some(ref path) = deleted_path {
        let resolved = state.resolve_song_path(path).await;
        if let Err(err) = tokio::fs::remove_file(&resolved).await {
            warn!(%err, path = %resolved.display(), "failed to remove local media file");
        }
    }
    state.broadcast(ServerEvent::LibraryUpdated);
    state.broadcast_queue().await;
    Ok(Json(json!({ "deleted": deleted_path.is_some() })))
}

async fn list_singers_handler(
    State(state): State<AppState>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<Value>, ApiError> {
    let singers = db::list_singers(&state.db, query.q.as_deref()).await?;
    Ok(Json(serde_json::to_value(singers).unwrap_or_default()))
}

async fn singer_history_handler(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    let history = db::list_singer_history(&state.db, id).await?;
    Ok(Json(serde_json::to_value(history).unwrap_or_default()))
}

#[derive(Deserialize)]
struct PreferredKeyQuery {
    song_id: i64,
}

async fn preferred_key_handler(
    State(state): State<AppState>,
    Path(singer_id): Path<i64>,
    Query(q): Query<PreferredKeyQuery>,
) -> Result<Json<Value>, ApiError> {
    let key = db::get_preferred_key(&state.db, singer_id, q.song_id).await?;
    Ok(Json(json!({ "key_shift": key })))
}

#[derive(Deserialize)]
struct EnqueuePayload {
    song_id: i64,
    singer_name: String,
    key_shift: Option<i32>,
    #[serde(default)]
    insert_next: bool,
}

async fn enqueue_handler(
    State(state): State<AppState>,
    Json(payload): Json<EnqueuePayload>,
) -> Result<Json<Value>, ApiError> {
    let item = db::enqueue_song(
        &state.db,
        payload.song_id,
        &payload.singer_name,
        payload.key_shift,
        payload.insert_next,
    )
    .await?;
    state.broadcast_queue().await;
    state.start_next_if_idle().await?;
    Ok(Json(serde_json::to_value(item).unwrap_or_default()))
}

#[derive(Deserialize)]
struct MoveQueuePayload {
    action: QueueMoveAction,
}

async fn move_queue_handler(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Json(payload): Json<MoveQueuePayload>,
) -> Result<Json<Value>, ApiError> {
    db::move_queue_item(&state.db, id, payload.action).await?;
    state.broadcast_queue().await;
    Ok(Json(json!({ "ok": true })))
}

async fn remove_queue_handler(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    let removed = db::remove_queue_item(&state.db, id).await?;
    state.broadcast_queue().await;
    Ok(Json(json!({ "removed": removed })))
}

async fn toggle_pause_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    state.toggle_pause().await?;
    Ok(Json(json!({ "ok": true })))
}

async fn next_song_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    state.skip_next().await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct SeekPayload {
    position_sec: f64,
}

async fn seek_handler(
    State(state): State<AppState>,
    Json(payload): Json<SeekPayload>,
) -> Result<Json<Value>, ApiError> {
    if !payload.position_sec.is_finite() || payload.position_sec < 0.0 {
        return Err(ApiError::bad_request(
            "position_sec must be a non-negative number",
        ));
    }
    let snap = state.seek(payload.position_sec).await;
    Ok(Json(serde_json::to_value(snap).unwrap_or_default()))
}

async fn start_now_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    state.start_now().await?;
    let snap = state.playback.read().await.clone();
    Ok(Json(serde_json::to_value(snap).unwrap_or_default()))
}

#[derive(Deserialize)]
struct KeyShiftPayload {
    delta: Option<i32>,
    key_shift: Option<i32>,
}

async fn key_shift_handler(
    State(state): State<AppState>,
    Json(payload): Json<KeyShiftPayload>,
) -> Result<Json<Value>, ApiError> {
    let target = match (payload.key_shift, payload.delta) {
        (Some(k), _) => k,
        (None, Some(d)) => state.playback.read().await.key_shift + d,
        (None, None) => return Err(ApiError::bad_request("delta or key_shift is required")),
    };
    let snap = state.set_key_shift(target).await?;
    Ok(Json(serde_json::to_value(snap).unwrap_or_default()))
}

#[derive(Deserialize)]
struct StageModePayload {
    mode: StageMode,
}

async fn stage_mode_handler(
    State(state): State<AppState>,
    Json(payload): Json<StageModePayload>,
) -> Result<Json<Value>, ApiError> {
    state.set_stage_mode(payload.mode).await;
    let snap = state.playback.read().await.clone();
    Ok(Json(serde_json::to_value(snap).unwrap_or_default()))
}

#[derive(Deserialize)]
struct StageDisplayPayload {
    display_index: Option<usize>,
}

async fn stage_display_handler(
    State(state): State<AppState>,
    Json(payload): Json<StageDisplayPayload>,
) -> Result<Json<Value>, ApiError> {
    state.set_stage_display(payload.display_index).await?;
    let snap = state.playback.read().await.clone();
    Ok(Json(serde_json::to_value(snap).unwrap_or_default()))
}

#[derive(Deserialize)]
struct PlayerOnTopPayload {
    on_top: bool,
}

async fn player_on_top_handler(
    State(state): State<AppState>,
    Json(payload): Json<PlayerOnTopPayload>,
) -> Result<Json<Value>, ApiError> {
    state.set_player_on_top(payload.on_top).await?;
    let snap = state.playback.read().await.clone();
    Ok(Json(serde_json::to_value(snap).unwrap_or_default()))
}

#[derive(Deserialize)]
struct StageQrPayload {
    show: bool,
}

async fn stage_qr_handler(
    State(state): State<AppState>,
    Json(payload): Json<StageQrPayload>,
) -> Result<Json<Value>, ApiError> {
    state.set_show_stage_qr(payload.show).await?;
    let snap = state.playback.read().await.clone();
    Ok(Json(serde_json::to_value(snap).unwrap_or_default()))
}

async fn focus_stage_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    state.focus_stage().await;
    Ok(Json(json!({ "ok": true })))
}

async fn restart_stage_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let started = state.restart_stage().await;
    let snap = state.playback.read().await.clone();
    Ok(Json(json!({ "ok": started, "playback": snap })))
}

async fn list_audio_devices_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let (devices, detected) = state.detect_audio_device().await;
    let active = state.effective_audio_device().await;
    let locked = state.is_setting_locked("audio_device");
    Ok(Json(json!({
        "devices": devices,
        "active": active,
        "locked": locked,
        "detected": detected.as_ref().map(|d| d.id.as_str()),
        "detected_reason": detected.as_ref().map(|d| d.reason.as_str()),
    })))
}

#[derive(Deserialize)]
struct SetAudioDevicePayload {
    #[serde(default)]
    device: String,
}

async fn set_audio_device_handler(
    State(state): State<AppState>,
    Json(payload): Json<SetAudioDevicePayload>,
) -> Result<Json<Value>, ApiError> {
    if state.is_setting_locked("audio_device") {
        return Err(ApiError::bad_request(
            "audio_device is locked by CLI flag (--audio-device) or JOYSING_AUDIO_DEVICE",
        ));
    }
    state.set_audio_device(&payload.device).await?;
    Ok(Json(json!({ "ok": true, "active": payload.device.trim() })))
}

#[derive(Deserialize)]
struct TestAudioDevicePayload {
    #[serde(default)]
    device: Option<String>,
}

async fn test_audio_device_handler(
    State(state): State<AppState>,
    payload: Option<Json<TestAudioDevicePayload>>,
) -> Result<Json<Value>, ApiError> {
    let configured_mpv = db::get_setting(&state.db, "mpv_path").await?;
    let mpv_bin =
        settings::resolve_binary(&state.app_data_dir, configured_mpv.as_deref(), "mpv");
    let requested = payload
        .and_then(|p| p.0.device)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let target = match requested {
        Some(dev) => Some(dev),
        None => {
            let active = state.effective_audio_device().await;
            if !active.trim().is_empty() {
                Some(active)
            } else {
                let (_, detected) = state.detect_audio_device().await;
                detected.map(|d| d.id)
            }
        }
    };

    crate::mpv::devices::play_test_sound(&mpv_bin, target.as_deref())
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(json!({ "ok": true, "device": target })))
}

async fn get_storage_handler(State(state): State<AppState>) -> Json<Value> {
    let info = system::build_storage_info(&state).await;
    Json(serde_json::to_value(info).unwrap_or_default())
}

#[derive(Deserialize)]
struct SetDbDirPayload {
    new_dir: Option<String>,
    #[serde(default)]
    copy_existing: bool,
}

async fn set_db_dir_handler(
    State(state): State<AppState>,
    Json(payload): Json<SetDbDirPayload>,
) -> Result<Json<Value>, ApiError> {
    let info = system::set_db_dir(&state, payload.new_dir, payload.copy_existing)
        .await
        .map_err(ApiError::bad_request)?;
    Ok(Json(serde_json::to_value(info).unwrap_or_default()))
}

#[derive(Deserialize)]
struct SetMediaDirPayload {
    new_dir: Option<String>,
    #[serde(default)]
    move_existing: bool,
}

async fn set_media_dir_handler(
    State(state): State<AppState>,
    Json(payload): Json<SetMediaDirPayload>,
) -> Result<Json<Value>, ApiError> {
    let res = system::set_media_dir(&state, payload.new_dir, payload.move_existing)
        .await
        .map_err(ApiError::bad_request)?;
    Ok(Json(serde_json::to_value(res).unwrap_or_default()))
}

async fn system_shutdown_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    if !state.runtime_capabilities().await.allow_power_control {
        return Err(ApiError {
            status: StatusCode::FORBIDDEN,
            message: "Power control is disabled. Start with --allow-power-control to enable."
                .to_string(),
        });
    }
    let state_clone = state.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        if let Err(err) = system::shutdown_computer(Some(state_clone)).await {
            warn!(%err, "failed to initiate system shutdown");
        }
    });
    Ok(Json(json!({ "ok": true })))
}

async fn system_restart_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    if !state.runtime_capabilities().await.allow_power_control {
        return Err(ApiError {
            status: StatusCode::FORBIDDEN,
            message: "Power control is disabled. Start with --allow-power-control to enable."
                .to_string(),
        });
    }
    let state_clone = state.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        state_clone.shutdown_mpv().await;
        state_clone.db.close().await;
        std::process::exit(1);
    });
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct YoutubeSearchPayload {
    query: String,
    limit: Option<usize>,
}

async fn search_youtube_consistent(
    state: &AppState,
    query: &str,
    limit: Option<usize>,
) -> Result<Vec<downloader::YoutubeSearchResult>, ApiError> {
    let configured_ytdlp = db::get_setting(&state.db, "ytdlp_path").await?;
    let ytdlp_bin =
        settings::resolve_binary(&state.app_data_dir, configured_ytdlp.as_deref(), "yt-dlp");
    let raw_active_filters = db::get_setting(&state.db, "yt_active_filters").await?;
    let active_filters = downloader::parse_active_filters(raw_active_filters.as_deref());
    let results = downloader::search_youtube_with_filters(
        &ytdlp_bin,
        query,
        &active_filters,
        limit.unwrap_or(downloader::DEFAULT_SEARCH_LIMIT),
    )
    .await?;
    Ok(results)
}

async fn youtube_search_handler(
    State(state): State<AppState>,
    Json(payload): Json<YoutubeSearchPayload>,
) -> Result<Json<Value>, ApiError> {
    let query = payload.query.trim();
    if query.is_empty() {
        return Err(ApiError::bad_request("query cannot be empty"));
    }
    let results = search_youtube_consistent(&state, query, payload.limit).await?;
    Ok(Json(serde_json::to_value(results).unwrap_or_default()))
}

#[derive(Deserialize)]
struct YoutubeProbePayload {
    url: String,
}

async fn youtube_preview_handler(
    State(state): State<AppState>,
    Json(payload): Json<YoutubeProbePayload>,
) -> Result<Json<Value>, ApiError> {
    let url = payload.url.trim();
    if url.is_empty() {
        return Err(ApiError::bad_request("url cannot be empty"));
    }
    let configured_ytdlp = db::get_setting(&state.db, "ytdlp_path").await?;
    let ytdlp_bin =
        settings::resolve_binary(&state.app_data_dir, configured_ytdlp.as_deref(), "yt-dlp");
    let preview = downloader::preview_youtube(&ytdlp_bin, url).await?;
    Ok(Json(serde_json::to_value(preview).unwrap_or_default()))
}

async fn youtube_probe_handler(
    State(state): State<AppState>,
    Json(payload): Json<YoutubeProbePayload>,
) -> Result<Json<Value>, ApiError> {
    let url = payload.url.trim();
    if url.is_empty() {
        return Err(ApiError::bad_request("url cannot be empty"));
    }
    let configured_ytdlp = db::get_setting(&state.db, "ytdlp_path").await?;
    let ytdlp_bin =
        settings::resolve_binary(&state.app_data_dir, configured_ytdlp.as_deref(), "yt-dlp");
    let probe = downloader::probe_youtube(&ytdlp_bin, url).await?;
    Ok(Json(serde_json::to_value(probe).unwrap_or_default()))
}

#[derive(Deserialize)]
struct AiParseMetadataPayload {
    title: String,
    #[serde(default)]
    artist: String,
}

async fn ai_parse_metadata_handler(
    State(state): State<AppState>,
    Json(payload): Json<AiParseMetadataPayload>,
) -> Result<Json<Value>, ApiError> {
    if payload.title.trim().is_empty() {
        return Err(ApiError::bad_request("title cannot be empty"));
    }
    let all = db::list_all_settings(&state.db).await?;
    let config = AiConfig {
        base_url: all.get("ai_base_url").cloned().unwrap_or_default(),
        api_key: all.get("ai_api_key").cloned().unwrap_or_default(),
        model: all.get("ai_model").cloned().unwrap_or_default(),
    };
    let custom_fields = match all.get("ai_metadata_schema") {
        Some(raw) => ai::parse_custom_schema(raw),
        None => ai::default_custom_fields(),
    };
    let observer = state.ai_observer();
    let parsed = ai::parse_song_metadata(
        &config,
        &payload.title,
        &payload.artist,
        &custom_fields,
        Some(&observer),
    )
    .await?;
    if !parsed.artist.trim().is_empty() && !parsed.artist_type.trim().is_empty() {
        let _ =
            db::upsert_artist_metadata(&state.db, &parsed.artist, &parsed.artist_type, None).await;
    }
    Ok(Json(serde_json::to_value(parsed).unwrap_or_default()))
}

#[derive(Deserialize)]
struct AiTestPayload {
    #[serde(default)]
    base_url: String,
    #[serde(default)]
    api_key: String,
    #[serde(default)]
    model: String,
}

async fn ai_test_connection_handler(
    State(state): State<AppState>,
    Json(payload): Json<AiTestPayload>,
) -> Result<Json<Value>, ApiError> {
    let config = AiConfig {
        base_url: payload.base_url,
        api_key: payload.api_key,
        model: payload.model,
    };
    let observer = state.ai_observer();
    let reply = ai::test_connection(&config, Some(&observer)).await?;
    Ok(Json(json!({ "ok": true, "reply": reply })))
}

#[derive(Deserialize)]
struct AiLogsQuery {
    #[serde(default)]
    operation: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    limit: Option<i64>,
}

async fn ai_logs_list_handler(
    State(state): State<AppState>,
    Query(query): Query<AiLogsQuery>,
) -> Result<Json<Value>, ApiError> {
    let limit = query.limit.unwrap_or(100);
    let logs = db::list_ai_logs(
        &state.db,
        query.operation.as_deref(),
        query.status.as_deref(),
        limit,
    )
    .await?;
    let stats = db::get_ai_log_stats(&state.db).await?;
    Ok(Json(json!({
        "logs": logs,
        "stats": stats,
    })))
}

async fn ai_logs_clear_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    db::clear_ai_logs(&state.db).await?;
    let _ = state.events.send(ServerEvent::AiLogsCleared);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct YoutubeDownloadPayload {
    url: String,
    title: String,
    artist: String,
    #[serde(default)]
    language: String,
    #[serde(default = "default_metadata_json")]
    metadata_json: String,
    #[serde(default)]
    artist_type: Option<String>,
    #[serde(default)]
    singer_name: Option<String>,
    #[serde(default)]
    key_shift: Option<i32>,
    #[serde(default)]
    insert_next: Option<bool>,
}

async fn youtube_download_handler(
    State(state): State<AppState>,
    Json(payload): Json<YoutubeDownloadPayload>,
) -> Result<Json<Value>, ApiError> {
    let url = payload.url.trim().to_string();
    let title = payload.title.trim().to_string();
    if url.is_empty() || title.is_empty() {
        return Err(ApiError::bad_request("url and title are required"));
    }
    let artist = payload.artist.trim().to_string();
    if let Some(ref artist_type) = payload.artist_type {
        if !artist.is_empty() && !artist_type.trim().is_empty() {
            let _ = db::upsert_artist_metadata(&state.db, &artist, artist_type, None).await;
        }
    }
    let configured_ytdlp = db::get_setting(&state.db, "ytdlp_path").await?;
    let ytdlp_bin =
        settings::resolve_binary(&state.app_data_dir, configured_ytdlp.as_deref(), "yt-dlp");
    let configured_ffmpeg = db::get_setting(&state.db, "ffmpeg_path").await?;
    let ffmpeg_bin = Some(settings::resolve_binary(
        &state.app_data_dir,
        configured_ffmpeg.as_deref(),
        "ffmpeg",
    ));
    let auto_enqueue = payload
        .singer_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|singer| downloader::AutoEnqueueOptions {
            singer_name: singer.to_string(),
            key_shift: payload.key_shift,
            insert_next: payload.insert_next.unwrap_or(false),
        });
    let job = downloader::start_download_with_enqueue(
        state,
        ytdlp_bin,
        ffmpeg_bin,
        url,
        title,
        artist,
        payload.language.trim().to_string(),
        payload.metadata_json,
        auto_enqueue,
    )
    .await?;
    Ok(Json(serde_json::to_value(job).unwrap_or_default()))
}

async fn clear_finished_downloads_handler(State(state): State<AppState>) -> Json<Value> {
    let jobs = state.clear_finished_downloads().await;
    Json(serde_json::to_value(jobs).unwrap_or_default())
}

async fn dismiss_download_handler(
    State(state): State<AppState>,
    Path(job_id): Path<String>,
) -> Json<Value> {
    let jobs = state.dismiss_download_job(&job_id).await;
    Json(serde_json::to_value(jobs).unwrap_or_default())
}

async fn static_spa_handler(uri: Uri) -> Response {
    let raw_path = uri.path().trim_start_matches('/');
    let asset_path = if raw_path.is_empty() {
        "index.html"
    } else {
        raw_path
    };

    let file = FrontendAssets::get(asset_path).or_else(|| FrontendAssets::get("index.html"));
    match file {
        Some(content) => {
            let mime = mime_guess::from_path(asset_path).first_or_octet_stream();
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime.as_ref())
                .body(Body::from(content.data.into_owned()))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        None => (StatusCode::NOT_FOUND, "Frontend dist not built").into_response(),
    }
}

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, state))
}

async fn handle_ws(mut socket: WebSocket, state: AppState) {
    if let Ok(snap) = state.snapshot().await {
        if let Ok(json_text) = serde_json::to_string(&ServerEvent::StateSnapshot(snap)) {
            if socket.send(Message::Text(json_text.into())).await.is_err() {
                return;
            }
        }
    }

    let mut rx = state.events.subscribe();
    loop {
        tokio::select! {
            ev = rx.recv() => {
                match ev {
                    Ok(event) => {
                        if let Ok(json_text) = serde_json::to_string(&event) {
                            if socket.send(Message::Text(json_text.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => break,
                }
            }
            msg = socket.recv() => {
                match msg {
                    Some(Ok(Message::Close(_))) | None => break,
                    _ => {}
                }
            }
        }
    }
}

#[derive(Deserialize)]
struct VoiceTextQueuePayload {
    text: String,
    #[serde(default)]
    singer_name: Option<String>,
}

async fn voice_queue_handler(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<Json<Value>, ApiError> {
    let mut audio_bytes: Option<Vec<u8>> = None;
    let mut filename = "voice.webm".to_string();
    let mut mime_type = "audio/webm".to_string();
    let mut singer_name: Option<String> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError::bad_request(e.to_string()))?
    {
        let name = field.name().unwrap_or("").to_string();
        if name == "audio" {
            if let Some(fname) = field.file_name() {
                if !fname.trim().is_empty() {
                    filename = fname.trim().to_string();
                }
            }
            if let Some(ct) = field.content_type() {
                if !ct.trim().is_empty() {
                    mime_type = ct.trim().to_string();
                }
            }
            let bytes = field
                .bytes()
                .await
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
            if !bytes.is_empty() {
                audio_bytes = Some(bytes.to_vec());
            }
        } else if name == "singer_name" {
            let val = field
                .text()
                .await
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
            let trimmed = val.trim().to_string();
            if !trimmed.is_empty() {
                singer_name = Some(trimmed);
            }
        }
    }

    let bytes = audio_bytes.ok_or_else(|| ApiError::bad_request("audio file is required"))?;
    let all = db::list_all_settings(&state.db).await?;
    let stt_config = SttConfig::from_settings(&all);
    let observer = state.ai_observer();
    let transcript =
        ai::transcribe_audio(&stt_config, bytes, &filename, &mime_type, Some(&observer)).await?;
    process_voice_command(state, transcript, singer_name).await
}

async fn voice_text_queue_handler(
    State(state): State<AppState>,
    Json(payload): Json<VoiceTextQueuePayload>,
) -> Result<Json<Value>, ApiError> {
    let text = payload.text.trim().to_string();
    if text.is_empty() {
        return Err(ApiError::bad_request("text cannot be empty"));
    }
    process_voice_command(state, text, payload.singer_name).await
}

async fn process_voice_command(
    state: AppState,
    transcript: String,
    fallback_singer: Option<String>,
) -> Result<Json<Value>, ApiError> {
    let all = db::list_all_settings(&state.db).await?;
    let ai_config = AiConfig {
        base_url: all.get("ai_base_url").cloned().unwrap_or_default(),
        api_key: all.get("ai_api_key").cloned().unwrap_or_default(),
        model: all.get("ai_model").cloned().unwrap_or_default(),
    };
    let observer = state.ai_observer();
    let intent = ai::parse_voice_intent(&ai_config, &transcript, Some(&observer)).await?;

    let target_singer = intent
        .singer
        .clone()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            fallback_singer
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| "Guest".to_string());

    let lang = state.stage_language().await;

    if let Some(song) = db::find_song_match(&state.db, &intent.title, &intent.artist).await? {
        let item = db::enqueue_song(
            &state.db,
            song.id,
            &target_singer,
            intent.key_shift,
            intent.insert_next,
        )
        .await?;
        state.broadcast_queue().await;
        state.start_next_if_idle().await?;
        state
            .show_toast(osd::format_voice_queued_toast(
                lang,
                &song.title,
                &target_singer,
            ))
            .await;

        return Ok(Json(json!({
            "status": "queued",
            "transcript": transcript,
            "intent": intent,
            "singer_name": target_singer,
            "song": song,
            "queue_item": item,
        })));
    }

    let mut results = search_youtube_consistent(&state, &intent.youtube_query, None).await?;
    if results.is_empty() {
        return Err(ApiError::bad_request(format!(
            "No YouTube results found for \"{}\"",
            intent.youtube_query
        )));
    }

    let picked_idx =
        ai::pick_best_youtube_result(&ai_config, &intent, &results, Some(&observer)).await;
    if picked_idx > 0 && picked_idx < results.len() {
        let best = results.remove(picked_idx);
        results.insert(0, best);
    }

    Ok(Json(json!({
        "status": "needs_selection",
        "transcript": transcript,
        "intent": intent,
        "singer_name": target_singer,
        "candidates": results,
        "recommended_index": 0,
    })))
}

#[derive(Debug, Deserialize)]
struct VoiceConfirmDownloadPayload {
    url: String,
    title: String,
    #[serde(default)]
    uploader: String,
    #[serde(default)]
    intent_title: String,
    #[serde(default)]
    intent_artist: String,
    #[serde(default)]
    singer_name: Option<String>,
    #[serde(default)]
    key_shift: Option<i32>,
    #[serde(default)]
    insert_next: bool,
}

async fn voice_confirm_download_handler(
    State(state): State<AppState>,
    Json(payload): Json<VoiceConfirmDownloadPayload>,
) -> Result<Json<Value>, ApiError> {
    let url = payload.url.trim().to_string();
    if url.is_empty() {
        return Err(ApiError::bad_request("url is required"));
    }

    let all = db::list_all_settings(&state.db).await?;
    let ai_config = AiConfig {
        base_url: all.get("ai_base_url").cloned().unwrap_or_default(),
        api_key: all.get("ai_api_key").cloned().unwrap_or_default(),
        model: all.get("ai_model").cloned().unwrap_or_default(),
    };

    let configured_ytdlp = all.get("ytdlp_path").map(String::as_str);
    let ytdlp_bin = settings::resolve_binary(&state.app_data_dir, configured_ytdlp, "yt-dlp");
    let configured_ffmpeg = all.get("ffmpeg_path").map(String::as_str);
    let ffmpeg_bin = Some(settings::resolve_binary(
        &state.app_data_dir,
        configured_ffmpeg,
        "ffmpeg",
    ));

    let custom_fields = match all.get("ai_metadata_schema") {
        Some(raw) => ai::parse_custom_schema(raw),
        None => ai::default_custom_fields(),
    };
    let observer = state.ai_observer();
    let parsed_meta = if ai_config.is_configured() {
        ai::parse_song_metadata(
            &ai_config,
            &payload.title,
            &payload.uploader,
            &custom_fields,
            Some(&observer),
        )
        .await
        .ok()
    } else {
        None
    };

    let fallback_title = if payload.intent_title.trim().is_empty() {
        payload.title.trim().to_string()
    } else {
        payload.intent_title.trim().to_string()
    };

    let (dl_title, dl_artist, dl_language, dl_metadata_json) = match parsed_meta {
        Some(meta) => {
            let meta_json = serde_json::to_string(&meta.custom).unwrap_or_else(|_| "{}".into());
            (meta.title, meta.artist, meta.language, meta_json)
        }
        None => (
            fallback_title,
            payload.intent_artist.trim().to_string(),
            String::new(),
            "{}".to_string(),
        ),
    };

    let target_singer = payload
        .singer_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Guest".to_string());

    let job = downloader::start_download_with_enqueue(
        state.clone(),
        ytdlp_bin,
        ffmpeg_bin,
        url,
        dl_title.clone(),
        dl_artist,
        dl_language,
        dl_metadata_json,
        Some(AutoEnqueueOptions {
            singer_name: target_singer.clone(),
            key_shift: payload.key_shift,
            insert_next: payload.insert_next,
        }),
    )
    .await?;

    let lang = state.stage_language().await;
    state
        .show_toast(osd::format_voice_downloading_toast(lang, &dl_title))
        .await;

    Ok(Json(json!({
        "status": "downloading",
        "singer_name": target_singer,
        "download_job": job,
    })))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    use super::*;

    async fn test_app() -> (Router, AppState) {
        let pool = db::init_pool_from_dsn("sqlite::memory:").await.unwrap();
        let state = AppState::new(
            pool,
            PathBuf::from("."),
            PathBuf::from("."),
            PathBuf::from("./project-ktv.db"),
        );
        let router = build_router(state.clone());
        (router, state)
    }

    #[tokio::test]
    async fn api_queue_and_key_shift_flow() {
        let (app, state) = test_app().await;
        let song = db::insert_song(
            &state.db,
            "Moonlight",
            "Jay",
            "Mandarin",
            "{}",
            None,
            "/tmp/m.mp4",
            180,
        )
        .await
        .unwrap();

        // Enqueue via REST
        let req = Request::builder()
            .method("POST")
            .uri("/api/queue")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({ "song_id": song.id, "singer_name": "Bob", "key_shift": 1 }).to_string(),
            ))
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);

        // Song should have auto-started in PlaybackSnapshot
        assert!(state.playback.read().await.is_playing);
        assert_eq!(state.playback.read().await.key_shift, 1);

        // Adjust key via REST delta
        let key_req = Request::builder()
            .method("POST")
            .uri("/api/player/key")
            .header("content-type", "application/json")
            .body(Body::from(json!({ "delta": 2 }).to_string()))
            .unwrap();
        let key_resp = app.clone().oneshot(key_req).await.unwrap();
        assert_eq!(key_resp.status(), StatusCode::OK);
        let body = key_resp.into_body().collect().await.unwrap().to_bytes();
        let parsed: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed["key_shift"], 3);

        // Preferred key should now be saved as 3 for (Bob, Moonlight)
        let singers = db::list_singers(&state.db, Some("Bob")).await.unwrap();
        let pref = db::get_preferred_key(&state.db, singers[0].id, song.id)
            .await
            .unwrap();
        assert_eq!(pref, Some(3));
    }

    #[tokio::test]
    async fn cors_allows_tauri_webview_origin() {
        let (app, _state) = test_app().await;

        let preflight = Request::builder()
            .method("OPTIONS")
            .uri("/api/queue")
            .header("origin", "http://tauri.localhost")
            .header("access-control-request-method", "POST")
            .header("access-control-request-headers", "content-type")
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(preflight).await.unwrap();
        assert_eq!(resp.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            resp.headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .unwrap(),
            "*"
        );
        assert_eq!(
            resp.headers()
                .get(header::ACCESS_CONTROL_ALLOW_HEADERS)
                .unwrap(),
            "content-type"
        );

        let get_req = Request::builder()
            .method("GET")
            .uri("/api/songs")
            .header("origin", "http://tauri.localhost")
            .body(Body::empty())
            .unwrap();
        let get_resp = app.oneshot(get_req).await.unwrap();
        assert_eq!(get_resp.status(), StatusCode::OK);
        assert_eq!(
            get_resp
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .unwrap(),
            "*"
        );
    }

    #[tokio::test]
    async fn headless_storage_and_power_control_guards() {
        let (app, state) = test_app().await;

        let storage_req = Request::builder()
            .method("GET")
            .uri("/api/admin/storage")
            .body(Body::empty())
            .unwrap();
        let storage_resp = app.clone().oneshot(storage_req).await.unwrap();
        assert_eq!(storage_resp.status(), StatusCode::OK);
        let body = storage_resp.into_body().collect().await.unwrap().to_bytes();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert!(json.get("active_db_dir").is_some());
        assert!(json.get("active_media_dir").is_some());

        // Power control disabled by default in headless mode
        state
            .configure_runtime(crate::cli::HeadlessConfig::default(), true, 8080)
            .await;

        let shutdown_req = Request::builder()
            .method("POST")
            .uri("/api/system/shutdown")
            .body(Body::empty())
            .unwrap();
        let shutdown_resp = app.clone().oneshot(shutdown_req).await.unwrap();
        assert_eq!(shutdown_resp.status(), StatusCode::FORBIDDEN);

        let restart_req = Request::builder()
            .method("POST")
            .uri("/api/system/restart")
            .body(Body::empty())
            .unwrap();
        let restart_resp = app.clone().oneshot(restart_req).await.unwrap();
        assert_eq!(restart_resp.status(), StatusCode::FORBIDDEN);
    }
}
