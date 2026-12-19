use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::sync::{broadcast, Mutex, RwLock};
use tracing::warn;

use crate::cli::{HeadlessConfig, MpvVoMode, RuntimeCapabilities};
use crate::db::{self, clamp_key_shift, DbError, PlayOutcome, QueueItemView};
use crate::mpv::{
    self, MpvEvent, MpvHandle, MpvLaunchOptions, StageDisplay, StageMode, DEFAULT_PLAYER_GEOMETRY,
};
use crate::osd::{self, layer, StageLanguage, OVERLAY_RES_X, OVERLAY_RES_Y};
use crate::settings::{self, installer::DependencyInstallState, HealthReport};

pub const DEFAULT_INTERMISSION_SEC: u32 = 5;
pub const MAX_INTERMISSION_SEC: u32 = 15;
const UP_NEXT_WINDOW_SEC: f64 = 20.0;
const INTRO_CARD_DURATION_MS: u64 = 6000;
const TOAST_DURATION_MS: u64 = 2500;

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackPhase {
    #[default]
    Idle,
    Loading,
    Playing,
    Paused,
    Intermission,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackSnapshot {
    #[serde(default)]
    pub phase: PlaybackPhase,
    pub is_playing: bool,
    pub is_paused: bool,
    pub position_sec: f64,
    pub duration_sec: f64,
    pub key_shift: i32,
    pub current_item: Option<QueueItemView>,
    #[serde(default)]
    pub next_item: Option<QueueItemView>,
    #[serde(default)]
    pub intermission_remaining_sec: Option<u32>,
    #[serde(default)]
    pub stage_mode: StageMode,
    #[serde(default)]
    pub stage_display_index: Option<usize>,
    #[serde(default)]
    pub displays: Vec<StageDisplay>,
    #[serde(default = "default_true")]
    pub player_on_top: bool,
    #[serde(default = "default_true")]
    pub show_stage_qr: bool,
    #[serde(default)]
    pub stage_open: bool,
}

impl Default for PlaybackSnapshot {
    fn default() -> Self {
        Self {
            phase: PlaybackPhase::Idle,
            is_playing: false,
            is_paused: false,
            position_sec: 0.0,
            duration_sec: 0.0,
            key_shift: 0,
            current_item: None,
            next_item: None,
            intermission_remaining_sec: None,
            stage_mode: StageMode::Fullscreen,
            stage_display_index: None,
            displays: Vec::new(),
            player_on_top: true,
            show_stage_qr: true,
            stage_open: false,
        }
    }
}

fn default_metadata_json() -> String {
    "{}".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadJobView {
    pub job_id: String,
    pub url: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub language: String,
    #[serde(default = "default_metadata_json")]
    pub metadata_json: String,
    pub status: String,
    pub percent: f64,
    pub speed: String,
    pub eta: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StateSnapshot {
    pub playback: PlaybackSnapshot,
    pub queue: Vec<QueueItemView>,
    pub downloads: Vec<DownloadJobView>,
    pub settings: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", content = "payload")]
pub enum ServerEvent {
    #[serde(rename = "state:snapshot")]
    StateSnapshot(StateSnapshot),
    #[serde(rename = "player:status")]
    PlayerStatus(PlaybackSnapshot),
    #[serde(rename = "queue:updated")]
    QueueUpdated(Vec<QueueItemView>),
    #[serde(rename = "download:progress")]
    DownloadProgress(DownloadJobView),
    #[serde(rename = "downloads:updated")]
    DownloadsUpdated(Vec<DownloadJobView>),
    #[serde(rename = "library:updated")]
    LibraryUpdated,
    #[serde(rename = "settings:updated")]
    SettingsUpdated(HashMap<String, String>),
    #[serde(rename = "dependencies:install_progress")]
    DependenciesInstallProgress(DependencyInstallState),
    #[serde(rename = "dependencies:health")]
    DependenciesHealth(HealthReport),
    #[serde(rename = "ai:log_added")]
    AiLogAdded(db::AiLog),
    #[serde(rename = "ai:logs_cleared")]
    AiLogsCleared,
}

#[derive(Default)]
struct StageRuntime {
    playback_gen: u64,
    toast_gen: u64,
    up_next_visible: bool,
    splash_url: Option<String>,
    splash_path: Option<PathBuf>,
    auto_random_queue_id: Option<i64>,
    last_played_song_id: Option<i64>,
}

#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub mpv: Arc<RwLock<Option<MpvHandle>>>,
    mpv_spawn_lock: Arc<Mutex<()>>,
    pub playback: Arc<RwLock<PlaybackSnapshot>>,
    runtime: Arc<RwLock<StageRuntime>>,
    pub downloads: Arc<RwLock<Vec<DownloadJobView>>>,
    pub install_state: Arc<RwLock<DependencyInstallState>>,
    pub events: broadcast::Sender<ServerEvent>,
    pub app_data_dir: PathBuf,
    pub base_dir: PathBuf,
    pub db_path: PathBuf,
    pub initial_geometry: Arc<RwLock<String>>,
    lan_https: Arc<AtomicBool>,
    pub capabilities: Arc<RwLock<RuntimeCapabilities>>,
    pub headless_config: Arc<RwLock<HeadlessConfig>>,
    pub updater: Arc<RwLock<crate::updater::SelfUpdateState>>,
    active_port: Arc<RwLock<u16>>,
}

impl AppState {
    pub fn ai_observer(&self) -> crate::ai::AiObserver {
        crate::ai::AiObserver {
            db: self.db.clone(),
            events: self.events.clone(),
        }
    }

    pub fn new(db: SqlitePool, app_data_dir: PathBuf, base_dir: PathBuf, db_path: PathBuf) -> Self {
        let (events, _) = broadcast::channel(256);
        Self {
            db,
            mpv: Arc::new(RwLock::new(None)),
            mpv_spawn_lock: Arc::new(Mutex::new(())),
            playback: Arc::new(RwLock::new(PlaybackSnapshot::default())),
            runtime: Arc::new(RwLock::new(StageRuntime::default())),
            downloads: Arc::new(RwLock::new(Vec::new())),
            install_state: Arc::new(RwLock::new(DependencyInstallState::default())),
            events,
            app_data_dir,
            base_dir,
            db_path,
            initial_geometry: Arc::new(RwLock::new(DEFAULT_PLAYER_GEOMETRY.to_string())),
            lan_https: Arc::new(AtomicBool::new(false)),
            capabilities: Arc::new(RwLock::new(RuntimeCapabilities::default())),
            headless_config: Arc::new(RwLock::new(HeadlessConfig::default())),
            updater: Arc::new(RwLock::new(crate::updater::SelfUpdateState::default())),
            active_port: Arc::new(RwLock::new(8080)),
        }
    }

    pub async fn configure_runtime(&self, config: HeadlessConfig, headless: bool, port: u16) {
        let caps = config.to_capabilities(headless);
        *self.capabilities.write().await = caps;
        *self.headless_config.write().await = config;
        *self.active_port.write().await = port;
        let initial_updater = crate::updater::build_initial_state(self).await;
        *self.updater.write().await = initial_updater;
    }

    pub async fn runtime_capabilities(&self) -> RuntimeCapabilities {
        self.capabilities.read().await.clone()
    }

    pub fn is_setting_locked(&self, key: &str) -> bool {
        if let Ok(caps) = self.capabilities.try_read() {
            return caps.locked_settings.iter().any(|k| k == key);
        }
        false
    }

    pub async fn effective_port(&self) -> u16 {
        if let Some(p) = self.headless_config.read().await.port {
            return p;
        }
        db::get_setting(&self.db, "server_port")
            .await
            .ok()
            .flatten()
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(*self.active_port.read().await)
    }

    pub async fn effective_audio_device(&self) -> String {
        if let Some(ref dev) = self.headless_config.read().await.audio_device {
            return dev.clone();
        }
        db::get_setting(&self.db, "audio_device")
            .await
            .ok()
            .flatten()
            .unwrap_or_default()
    }

    pub async fn effective_drm_connector(&self) -> Option<String> {
        if let Some(ref conn) = self.headless_config.read().await.drm_connector {
            return Some(conn.clone());
        }
        let pb = self.playback.read().await;
        pb.stage_display_index
            .and_then(|idx| pb.displays.iter().find(|d| d.index == idx))
            .map(|d| d.name.clone())
    }

    pub async fn detect_audio_device(&self) -> (Vec<crate::mpv::devices::AudioDevice>, Option<crate::mpv::devices::DetectedAudioDevice>) {
        let configured_mpv = db::get_setting(&self.db, "mpv_path").await.ok().flatten();
        let mpv_bin =
            settings::resolve_binary(&self.app_data_dir, configured_mpv.as_deref(), "mpv");
        let mut devices = crate::mpv::devices::list_audio_devices(&mpv_bin).await;
        let connector_details = crate::mpv::devices::list_drm_connector_details();
        let displays: Vec<StageDisplay> = connector_details
            .iter()
            .enumerate()
            .map(|(index, info)| StageDisplay {
                index,
                name: info.name.clone(),
                width: info.width,
                height: info.height,
                is_primary: index == 0,
            })
            .collect();
        crate::mpv::devices::enrich_audio_devices(&mut devices, &connector_details);
        let detected = crate::mpv::devices::detect_preferred_audio_device(&devices, &displays);
        (devices, detected)
    }

    pub async fn build_mpv_launch_options(&self) -> MpvLaunchOptions {
        let caps = self.capabilities.read().await.clone();
        let cfg = self.headless_config.read().await.clone();
        let vo_override = match cfg.mpv_vo {
            MpvVoMode::Drm => Some("drm".to_string()),
            MpvVoMode::GpuDrm => Some("gpu-drm".to_string()),
            MpvVoMode::Auto => None,
        };
        let drm_connector = if caps.drm_stage {
            self.effective_drm_connector().await
        } else {
            None
        };
        let audio_device = {
            let dev = self.effective_audio_device().await;
            if dev.trim().is_empty() {
                let (_, detected) = self.detect_audio_device().await;
                detected.map(|d| d.id)
            } else {
                Some(dev)
            }
        };
        MpvLaunchOptions {
            input_terminal_no: caps.headless,
            drm_stage: caps.drm_stage,
            vo_override,
            drm_connector,
            audio_device,
            extra_args: cfg.mpv_args,
        }
    }

    pub fn set_lan_https(&self, enabled: bool) {
        self.lan_https.store(enabled, Ordering::Relaxed);
    }

    pub fn is_lan_https(&self) -> bool {
        self.lan_https.load(Ordering::Relaxed)
    }

    pub async fn effective_media_dir(&self) -> PathBuf {
        if let Some(ref dir) = self.headless_config.read().await.media_dir {
            return dir.clone();
        }
        let configured = db::get_setting(&self.db, "media_dir").await.ok().flatten();
        settings::resolve_media_dir(&self.base_dir, configured.as_deref())
    }

    pub async fn resolve_song_path(&self, stored_path: &str) -> PathBuf {
        let media_dir = self.effective_media_dir().await;
        settings::resolve_song_file_path(&media_dir, stored_path)
    }

    pub async fn attach_mpv(&self, handle: MpvHandle) {
        self.spawn_mpv_listener(&handle);
        *self.mpv.write().await = Some(handle);
    }

    pub async fn dismiss_download_job(&self, job_id: &str) -> Vec<DownloadJobView> {
        let snapshot = {
            let mut jobs = self.downloads.write().await;
            jobs.retain(|job| job.status == "downloading" || job.job_id != job_id);
            jobs.clone()
        };
        let _ = self
            .events
            .send(ServerEvent::DownloadsUpdated(snapshot.clone()));
        snapshot
    }

    pub async fn clear_finished_downloads(&self) -> Vec<DownloadJobView> {
        let snapshot = {
            let mut jobs = self.downloads.write().await;
            jobs.retain(|job| job.status == "downloading");
            jobs.clone()
        };
        let _ = self
            .events
            .send(ServerEvent::DownloadsUpdated(snapshot.clone()));
        snapshot
    }

    fn spawn_mpv_listener(&self, handle: &MpvHandle) {
        let mut rx = handle.subscribe();
        let state = self.clone();
        tokio::spawn(async move {
            while let Ok(ev) = rx.recv().await {
                state.handle_mpv_event(ev).await;
            }
        });
    }

    /// Ensures an active `mpv` subprocess is running, spawning one on demand if closed.
    pub async fn ensure_mpv(&self) -> Option<MpvHandle> {
        if let Some(handle) = self.mpv.read().await.as_ref() {
            return Some(handle.clone());
        }

        let _guard = self.mpv_spawn_lock.lock().await;
        if let Some(handle) = self.mpv.read().await.as_ref() {
            return Some(handle.clone());
        }

        let configured_mpv = db::get_setting(&self.db, "mpv_path").await.ok().flatten();
        let mpv_bin =
            settings::resolve_binary(&self.app_data_dir, configured_mpv.as_deref(), "mpv");
        let launch_opts = self.build_mpv_launch_options().await;

        match mpv::spawn_mpv_actor_with_options(&mpv_bin, &launch_opts).await {
            Ok(handle) => {
                self.spawn_mpv_listener(&handle);
                *self.mpv.write().await = Some(handle.clone());
                Some(handle)
            }
            Err(err) => {
                warn!(%err, "failed to respawn mpv Stage process");
                None
            }
        }
    }

    /// Gracefully shuts down the active `mpv` subprocess if running.
    pub async fn shutdown_mpv(&self) {
        let handle = self.mpv.write().await.take();
        if let Some(mpv) = handle {
            mpv.shutdown().await;
        }
    }

    /// Re-scans DRM connectors (in headless DRM mode), restarts `mpv`, and restores idle splash or active playback.
    pub async fn restart_stage(&self) -> bool {
        self.shutdown_mpv().await;
        if self.capabilities.read().await.drm_stage {
            let displays = mpv::devices::list_drm_connectors();
            self.set_displays(displays).await;
        }
        let spawned = self.ensure_mpv().await.is_some();
        if spawned {
            let current = self.playback.read().await.current_item.clone();
            if let Some(item) = current {
                self.play_queue_item(item).await;
            } else {
                self.enter_idle_stage().await;
            }
        } else {
            self.broadcast_player().await;
        }
        spawned
    }

    /// Updates the configured audio output device and applies it to `mpv` if running.
    pub async fn set_audio_device(&self, device: &str) -> Result<(), DbError> {
        let trimmed = device.trim();
        db::set_setting(&self.db, "audio_device", trimmed).await?;
        let target = if trimmed.is_empty() {
            let (_, detected) = self.detect_audio_device().await;
            detected.map(|d| d.id).unwrap_or_default()
        } else {
            trimmed.to_string()
        };
        if let Some(mpv) = self.mpv.read().await.as_ref() {
            let _ = mpv.set_audio_device(target).await;
        }
        if let Ok(all) = db::list_all_settings(&self.db).await {
            self.broadcast(ServerEvent::SettingsUpdated(all));
        }
        Ok(())
    }

    pub async fn stage_language(&self) -> StageLanguage {
        match db::get_setting(&self.db, "stage_language").await {
            Ok(Some(code)) => StageLanguage::from_code(&code),
            _ => StageLanguage::En,
        }
    }

    pub async fn intermission_duration_sec(&self) -> u32 {
        db::get_setting(&self.db, "intermission_sec")
            .await
            .ok()
            .flatten()
            .and_then(|s| s.parse::<u32>().ok())
            .map(|v| v.min(MAX_INTERMISSION_SEC))
            .unwrap_or(DEFAULT_INTERMISSION_SEC)
    }

    async fn lan_url(&self) -> String {
        let port = self.effective_port().await;
        settings::detect_lan_urls_with_scheme(port, self.is_lan_https())
            .into_iter()
            .next()
            .unwrap_or_else(|| {
                let scheme = if self.is_lan_https() { "https" } else { "http" };
                format!("{scheme}://127.0.0.1:{port}")
            })
    }

    async fn ensure_splash_png(&self) -> Option<(PathBuf, String)> {
        let url = self.lan_url().await;
        {
            let rt = self.runtime.read().await;
            if rt.splash_url.as_deref() == Some(url.as_str()) {
                if let Some(ref path) = rt.splash_path {
                    if path.exists() {
                        return Some((path.clone(), url));
                    }
                }
            }
        }

        let target = self.app_data_dir.join("stage").join("idle_splash.png");
        let url_clone = url.clone();
        let generated = tokio::task::spawn_blocking(move || {
            mpv::splash::generate_idle_splash_png(&url_clone, &target)
        })
        .await;

        match generated {
            Ok(Ok(path)) => {
                let mut rt = self.runtime.write().await;
                rt.splash_url = Some(url.clone());
                rt.splash_path = Some(path.clone());
                Some((path, url))
            }
            Ok(Err(err)) => {
                warn!(%err, "failed to generate KTV idle splash PNG");
                None
            }
            Err(err) => {
                warn!(%err, "idle splash generation task panicked");
                None
            }
        }
    }

    pub async fn snapshot(&self) -> Result<StateSnapshot, DbError> {
        let playback = self.playback.read().await.clone();
        let queue = db::list_queue(&self.db).await?;
        let downloads = self.downloads.read().await.clone();
        let settings = db::list_all_settings(&self.db).await?;
        Ok(StateSnapshot {
            playback,
            queue,
            downloads,
            settings,
        })
    }

    pub fn broadcast(&self, event: ServerEvent) {
        let _ = self.events.send(event);
    }

    pub async fn broadcast_queue(&self) {
        if let Ok(queue) = db::list_queue(&self.db).await {
            let next_queued = queue.iter().find(|i| i.status == "queued").cloned();
            let (phase, should_refresh_up_next) = {
                let mut pb = self.playback.write().await;
                pb.next_item = next_queued.clone();
                let rt = self.runtime.read().await;
                (pb.phase, rt.up_next_visible)
            };
            self.broadcast(ServerEvent::QueueUpdated(queue));
            self.broadcast_player().await;

            if phase == PlaybackPhase::Idle {
                self.render_idle_text_overlay().await;
            } else if should_refresh_up_next {
                self.sync_up_next_overlay(true).await;
            }
        }
    }

    pub async fn broadcast_player(&self) {
        let snap = self.playback.read().await.clone();
        self.broadcast(ServerEvent::PlayerStatus(snap));
    }

    pub async fn set_initial_geometry(&self, geometry: String) {
        *self.initial_geometry.write().await = geometry;
    }

    pub async fn set_displays(&self, displays: Vec<StageDisplay>) {
        self.playback.write().await.displays = displays;
    }

    pub async fn set_initial_stage_display(&self, display_index: Option<usize>) {
        self.playback.write().await.stage_display_index = display_index;
    }

    pub async fn set_initial_player_on_top(&self, on_top: bool) {
        self.playback.write().await.player_on_top = on_top;
    }

    pub async fn set_initial_show_stage_qr(&self, show: bool) {
        self.playback.write().await.show_stage_qr = show;
    }

    pub async fn set_stage_mode(&self, mode: StageMode) {
        {
            let mut pb = self.playback.write().await;
            pb.stage_mode = mode;
        }
        self.sync_mpv_stage_window(false, true, false).await;
        self.broadcast_player().await;
    }

    pub async fn set_stage_display(&self, display_index: Option<usize>) -> Result<(), DbError> {
        {
            let mut pb = self.playback.write().await;
            pb.stage_display_index = display_index;
        }
        let val = display_index.map(|idx| idx.to_string()).unwrap_or_default();
        db::set_setting(&self.db, "stage_display_index", &val).await?;
        if self.capabilities.read().await.drm_stage {
            self.restart_stage().await;
        } else {
            self.sync_mpv_stage_window(false, true, true).await;
        }
        self.broadcast_player().await;
        Ok(())
    }

    pub async fn set_player_on_top(&self, on_top: bool) -> Result<(), DbError> {
        {
            let mut pb = self.playback.write().await;
            pb.player_on_top = on_top;
        }
        db::set_setting(
            &self.db,
            "player_on_top",
            if on_top { "true" } else { "false" },
        )
        .await?;
        self.sync_mpv_stage_window(false, false, false).await;
        self.broadcast_player().await;
        Ok(())
    }

    pub async fn set_show_stage_qr(&self, show: bool) -> Result<(), DbError> {
        {
            let mut pb = self.playback.write().await;
            pb.show_stage_qr = show;
        }
        db::set_setting(
            &self.db,
            "show_stage_qr",
            if show { "true" } else { "false" },
        )
        .await?;
        self.sync_qr_badge_overlay().await;
        self.broadcast_player().await;
        Ok(())
    }

    async fn sync_qr_badge_overlay(&self) {
        let Some(mpv) = self.mpv.read().await.as_ref().cloned() else {
            return;
        };
        let (show, phase) = {
            let pb = self.playback.read().await;
            (pb.show_stage_qr, pb.phase)
        };
        let is_active_playback = matches!(
            phase,
            PlaybackPhase::Loading | PlaybackPhase::Playing | PlaybackPhase::Paused
        );
        if show && is_active_playback {
            let lang = self.stage_language().await;
            let url = self.lan_url().await;
            if let Some(data) = osd::build_qr_badge_overlay(lang, &url) {
                let _ = mpv
                    .set_overlay(layer::QR_BADGE, data, OVERLAY_RES_X, OVERLAY_RES_Y, 14)
                    .await;
            }
        } else {
            let _ = mpv.clear_overlay(layer::QR_BADGE).await;
        }
    }

    pub async fn sync_mpv_stage_window(
        &self,
        apply_geometry: bool,
        unminimize: bool,
        retarget_fullscreen: bool,
    ) {
        if self.capabilities.read().await.drm_stage {
            return;
        }
        let (mode, player_on_top, is_playing, display_index) = {
            let pb = self.playback.read().await;
            (
                pb.stage_mode,
                pb.player_on_top,
                pb.is_playing,
                pb.stage_display_index,
            )
        };
        let fullscreen = mode == StageMode::Fullscreen;
        let ontop = !fullscreen && player_on_top && is_playing;
        let geometry = if apply_geometry && !fullscreen {
            Some(self.initial_geometry.read().await.clone())
        } else {
            None
        };
        if let Some(mpv) = self.mpv.read().await.as_ref() {
            if let Err(err) = mpv
                .apply_stage_window(
                    fullscreen,
                    ontop,
                    display_index,
                    geometry,
                    unminimize,
                    retarget_fullscreen,
                )
                .await
            {
                warn!(%err, "failed to apply stage window mode");
            }
        }
    }

    pub async fn focus_stage(&self) {
        if self.ensure_mpv().await.is_none() {
            return;
        }
        self.sync_mpv_stage_window(false, true, false).await;
        let needs_pulse = {
            let pb = self.playback.read().await;
            pb.stage_mode == StageMode::Windowed && !(pb.player_on_top && pb.is_playing)
        };
        if needs_pulse {
            if let Some(mpv) = self.mpv.read().await.as_ref() {
                let _ = mpv.set_ontop(true).await;
                let state = self.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    state.sync_mpv_stage_window(false, false, false).await;
                });
            }
        }
    }

    async fn bump_generation(&self) -> u64 {
        let mut rt = self.runtime.write().await;
        rt.playback_gen = rt.playback_gen.wrapping_add(1);
        rt.up_next_visible = false;
        rt.playback_gen
    }

    pub async fn show_toast(&self, text: String) {
        let Some(mpv) = self.mpv.read().await.as_ref().cloned() else {
            return;
        };
        let gen = {
            let mut rt = self.runtime.write().await;
            rt.toast_gen = rt.toast_gen.wrapping_add(1);
            rt.toast_gen
        };
        let data = osd::build_toast_overlay(&text);
        let _ = mpv
            .set_overlay(layer::TOAST, data, OVERLAY_RES_X, OVERLAY_RES_Y, 40)
            .await;

        let state = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(TOAST_DURATION_MS)).await;
            if state.runtime.read().await.toast_gen == gen {
                if let Some(mpv) = state.mpv.read().await.as_ref() {
                    let _ = mpv.clear_overlay(layer::TOAST).await;
                }
            }
        });
    }

    async fn render_idle_text_overlay(&self) {
        let Some(mpv) = self.mpv.read().await.as_ref().cloned() else {
            return;
        };
        let lang = self.stage_language().await;
        let url = self.lan_url().await;
        let queue_count = db::list_queue(&self.db)
            .await
            .map(|q| q.iter().filter(|i| i.status == "queued").count())
            .unwrap_or(0);
        let data = osd::build_idle_overlay(lang, &url, queue_count);
        let _ = mpv
            .set_overlay(layer::IDLE, data, OVERLAY_RES_X, OVERLAY_RES_Y, 10)
            .await;
    }

    /// Loads the branded QR idle splash image and localized ASS overlay onto `mpv`.
    pub async fn enter_idle_stage(&self) {
        self.bump_generation().await;
        let next_queued = db::list_queue(&self.db)
            .await
            .ok()
            .and_then(|q| q.into_iter().find(|i| i.status == "queued"));

        {
            let mut pb = self.playback.write().await;
            pb.phase = PlaybackPhase::Idle;
            pb.is_playing = false;
            pb.is_paused = false;
            pb.position_sec = 0.0;
            pb.duration_sec = 0.0;
            pb.key_shift = 0;
            pb.current_item = None;
            pb.next_item = next_queued;
            pb.intermission_remaining_sec = None;
        }

        if let Some(mpv) = self.mpv.read().await.as_ref().cloned() {
            for id in [
                layer::INTRO_CARD,
                layer::CORNER_BADGE,
                layer::UP_NEXT,
                layer::INTERMISSION,
                layer::QR_BADGE,
            ] {
                let _ = mpv.clear_overlay(id).await;
            }
            if let Some((splash_path, _)) = self.ensure_splash_png().await {
                let _ = mpv
                    .load_splash(splash_path.to_string_lossy().to_string())
                    .await;
            } else {
                let _ = mpv.stop().await;
            }
            self.render_idle_text_overlay().await;
        }

        self.sync_mpv_stage_window(false, false, false).await;
        self.broadcast_player().await;
    }

    async fn sync_up_next_overlay(&self, should_show: bool) {
        let Some(mpv) = self.mpv.read().await.as_ref().cloned() else {
            return;
        };
        if !should_show {
            let mut rt = self.runtime.write().await;
            if rt.up_next_visible {
                rt.up_next_visible = false;
                drop(rt);
                let _ = mpv.clear_overlay(layer::UP_NEXT).await;
            }
            return;
        }

        let next_item = self.playback.read().await.next_item.clone();
        if let Some(next) = next_item {
            let lang = self.stage_language().await;
            let data = osd::build_up_next_overlay(
                lang,
                &next.song_title,
                &next.singer_name,
                next.key_shift,
            );
            self.runtime.write().await.up_next_visible = true;
            let _ = mpv
                .set_overlay(layer::UP_NEXT, data, OVERLAY_RES_X, OVERLAY_RES_Y, 20)
                .await;
        } else {
            let mut rt = self.runtime.write().await;
            if rt.up_next_visible {
                rt.up_next_visible = false;
                drop(rt);
                let _ = mpv.clear_overlay(layer::UP_NEXT).await;
            }
        }
    }

    /// Refreshes active Stage ASS overlays immediately (e.g. when `stage_language` changes).
    pub async fn refresh_stage_overlays(&self) {
        let snap = self.playback.read().await.clone();
        let Some(mpv) = self.mpv.read().await.as_ref().cloned() else {
            return;
        };
        let lang = self.stage_language().await;

        match snap.phase {
            PlaybackPhase::Idle => {
                self.render_idle_text_overlay().await;
            }
            PlaybackPhase::Intermission => {
                if let (Some(next), Some(rem)) = (snap.next_item, snap.intermission_remaining_sec) {
                    let data = osd::build_intermission_overlay(
                        lang,
                        &next.song_title,
                        &next.song_artist,
                        &next.singer_name,
                        next.key_shift,
                        rem,
                    );
                    let _ = mpv
                        .set_overlay(layer::INTERMISSION, data, OVERLAY_RES_X, OVERLAY_RES_Y, 30)
                        .await;
                }
            }
            PlaybackPhase::Loading | PlaybackPhase::Playing | PlaybackPhase::Paused => {
                if let Some(item) = snap.current_item {
                    let badge =
                        osd::build_corner_badge_overlay(lang, &item.singer_name, snap.key_shift);
                    let _ = mpv
                        .set_overlay(layer::CORNER_BADGE, badge, OVERLAY_RES_X, OVERLAY_RES_Y, 15)
                        .await;
                }
                if self.runtime.read().await.up_next_visible {
                    self.sync_up_next_overlay(true).await;
                }
                self.sync_qr_badge_overlay().await;
            }
        }
    }

    /// Starts the next queued song if the player is currently `Idle`,
    /// or immediately interrupts an auto-played random song.
    pub async fn start_next_if_idle(&self) -> Result<(), DbError> {
        let is_playing_auto_random = {
            let pb = self.playback.read().await;
            let rt = self.runtime.read().await;
            pb.is_playing
                && rt.auto_random_queue_id.is_some()
                && pb.current_item.as_ref().map(|i| i.id) == rt.auto_random_queue_id
        };
        if is_playing_auto_random {
            return self.skip_next().await;
        }
        if self.playback.read().await.phase != PlaybackPhase::Idle {
            return Ok(());
        }
        self.pop_and_play_next().await
    }

    async fn auto_play_random_enabled(&self) -> bool {
        db::get_setting(&self.db, "auto_play_random")
            .await
            .ok()
            .flatten()
            .map(|v| v != "false")
            .unwrap_or(true)
    }

    async fn try_enqueue_random_song(&self) -> Result<bool, DbError> {
        if !self.auto_play_random_enabled().await {
            return Ok(false);
        }
        let songs = db::list_songs(&self.db, None, None).await?;
        if songs.is_empty() {
            return Ok(false);
        }
        let last_id = self.runtime.read().await.last_played_song_id;
        let candidates: Vec<_> = if songs.len() > 1 {
            songs.iter().filter(|s| Some(s.id) != last_id).collect()
        } else {
            songs.iter().collect()
        };
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos() as usize;
        let chosen = candidates[nanos % candidates.len()];
        let item = db::enqueue_song(&self.db, chosen.id, "Auto DJ", Some(0), false).await?;
        self.runtime.write().await.auto_random_queue_id = Some(item.id);
        Ok(true)
    }

    /// Immediately starts the next queued song (skips any active intermission countdown).
    pub async fn start_now(&self) -> Result<(), DbError> {
        let phase = self.playback.read().await.phase;
        if matches!(phase, PlaybackPhase::Idle | PlaybackPhase::Intermission) {
            return self.pop_and_play_next().await;
        }
        Ok(())
    }

    async fn pop_and_play_next(&self) -> Result<(), DbError> {
        let item = match db::pop_next_queued(&self.db).await? {
            Some(item) => item,
            None => {
                if self.try_enqueue_random_song().await? {
                    match db::pop_next_queued(&self.db).await? {
                        Some(item) => item,
                        None => {
                            self.enter_idle_stage().await;
                            return Ok(());
                        }
                    }
                } else {
                    self.enter_idle_stage().await;
                    return Ok(());
                }
            }
        };
        self.play_queue_item(item).await;
        Ok(())
    }

    async fn play_queue_item(&self, item: QueueItemView) {
        let gen = self.bump_generation().await;
        {
            let mut rt = self.runtime.write().await;
            rt.last_played_song_id = Some(item.song_id);
            if rt.auto_random_queue_id != Some(item.id) {
                rt.auto_random_queue_id = None;
            }
        }
        let next_queued = db::list_queue(&self.db)
            .await
            .ok()
            .and_then(|q| q.into_iter().find(|i| i.status == "queued"));

        {
            let mut pb = self.playback.write().await;
            pb.phase = PlaybackPhase::Loading;
            pb.is_playing = true;
            pb.is_paused = false;
            pb.position_sec = 0.0;
            pb.duration_sec = 0.0;
            pb.key_shift = item.key_shift;
            pb.current_item = Some(item.clone());
            pb.next_item = next_queued;
            pb.intermission_remaining_sec = None;
        }

        let lang = self.stage_language().await;
        if let Some(mpv) = self.ensure_mpv().await {
            for id in [layer::IDLE, layer::UP_NEXT, layer::INTERMISSION] {
                let _ = mpv.clear_overlay(id).await;
            }
            let resolved_path = self.resolve_song_path(&item.file_path).await;
            if let Err(err) = mpv
                .load_song(resolved_path.to_string_lossy().to_string(), item.key_shift)
                .await
            {
                warn!(%err, "failed to load song into mpv");
            }

            // Show 6s Song Intro Card + persistent Corner Badge
            let intro = osd::build_intro_card_overlay(
                lang,
                &item.song_title,
                &item.song_artist,
                &item.singer_name,
                item.key_shift,
            );
            let badge = osd::build_corner_badge_overlay(lang, &item.singer_name, item.key_shift);
            let _ = mpv
                .set_overlay(layer::INTRO_CARD, intro, OVERLAY_RES_X, OVERLAY_RES_Y, 25)
                .await;
            let _ = mpv
                .set_overlay(layer::CORNER_BADGE, badge, OVERLAY_RES_X, OVERLAY_RES_Y, 15)
                .await;
            self.sync_qr_badge_overlay().await;

            // Schedule Intro Card auto-dismiss after 6 seconds
            let state = self.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(INTRO_CARD_DURATION_MS)).await;
                if state.runtime.read().await.playback_gen == gen {
                    if let Some(mpv) = state.mpv.read().await.as_ref() {
                        let _ = mpv.clear_overlay(layer::INTRO_CARD).await;
                    }
                }
            });
        }

        self.sync_mpv_stage_window(false, true, false).await;
        self.broadcast_queue().await;
        self.broadcast_player().await;
    }

    async fn begin_intermission_or_idle(&self) {
        let next_queued = db::list_queue(&self.db)
            .await
            .ok()
            .and_then(|q| q.into_iter().find(|i| i.status == "queued"));

        let Some(next) = next_queued else {
            if self.try_enqueue_random_song().await.unwrap_or(false) {
                let _ = self.pop_and_play_next().await;
                return;
            }
            self.enter_idle_stage().await;
            return;
        };

        let countdown = self.intermission_duration_sec().await;
        if countdown == 0 {
            let _ = self.pop_and_play_next().await;
            return;
        }

        let gen = self.bump_generation().await;
        {
            let mut pb = self.playback.write().await;
            pb.phase = PlaybackPhase::Intermission;
            pb.is_playing = false;
            pb.is_paused = false;
            pb.position_sec = 0.0;
            pb.duration_sec = 0.0;
            pb.key_shift = 0;
            pb.current_item = None;
            pb.next_item = Some(next.clone());
            pb.intermission_remaining_sec = Some(countdown);
        }

        if let Some(mpv) = self.mpv.read().await.as_ref().cloned() {
            for id in [
                layer::IDLE,
                layer::INTRO_CARD,
                layer::CORNER_BADGE,
                layer::UP_NEXT,
                layer::QR_BADGE,
            ] {
                let _ = mpv.clear_overlay(id).await;
            }
            if let Some((splash_path, _)) = self.ensure_splash_png().await {
                let _ = mpv
                    .load_splash(splash_path.to_string_lossy().to_string())
                    .await;
            }
        }

        self.sync_mpv_stage_window(false, false, false).await;
        self.broadcast_queue().await;

        let state = self.clone();
        tokio::spawn(async move {
            for remaining in (1..=countdown).rev() {
                if state.runtime.read().await.playback_gen != gen {
                    return;
                }

                let current_next = db::list_queue(&state.db)
                    .await
                    .ok()
                    .and_then(|q| q.into_iter().find(|i| i.status == "queued"));

                let Some(next_item) = current_next else {
                    state.enter_idle_stage().await;
                    return;
                };

                {
                    let mut pb = state.playback.write().await;
                    pb.next_item = Some(next_item.clone());
                    pb.intermission_remaining_sec = Some(remaining);
                }

                let lang = state.stage_language().await;
                let data = osd::build_intermission_overlay(
                    lang,
                    &next_item.song_title,
                    &next_item.song_artist,
                    &next_item.singer_name,
                    next_item.key_shift,
                    remaining,
                );
                if let Some(mpv) = state.mpv.read().await.as_ref() {
                    let _ = mpv
                        .set_overlay(layer::INTERMISSION, data, OVERLAY_RES_X, OVERLAY_RES_Y, 30)
                        .await;
                }
                state.broadcast_player().await;

                tokio::time::sleep(Duration::from_secs(1)).await;
            }

            if state.runtime.read().await.playback_gen == gen {
                let _ = state.pop_and_play_next().await;
            }
        });
    }

    pub async fn toggle_pause(&self) -> Result<(), DbError> {
        let phase = self.playback.read().await.phase;
        if matches!(phase, PlaybackPhase::Idle | PlaybackPhase::Intermission) {
            return self.start_now().await;
        }
        if let Some(mpv) = self.mpv.read().await.as_ref() {
            let _ = mpv.toggle_pause().await;
        } else {
            let mut pb = self.playback.write().await;
            if pb.is_playing {
                pb.is_paused = !pb.is_paused;
                pb.phase = if pb.is_paused {
                    PlaybackPhase::Paused
                } else {
                    PlaybackPhase::Playing
                };
            }
        }
        self.broadcast_player().await;
        Ok(())
    }

    pub async fn seek(&self, position_sec: f64) -> PlaybackSnapshot {
        let clamped = {
            let mut pb = self.playback.write().await;
            if !pb.is_playing {
                return pb.clone();
            }
            let max_pos = if pb.duration_sec > 0.0 {
                pb.duration_sec
            } else {
                position_sec.max(0.0)
            };
            let pos = position_sec.clamp(0.0, max_pos);
            pb.position_sec = pos;
            pos
        };

        if let Some(mpv) = self.mpv.read().await.as_ref() {
            let _ = mpv.seek(clamped).await;
        }

        let show_up_next = {
            let pb = self.playback.read().await;
            pb.duration_sec > (UP_NEXT_WINDOW_SEC + 5.0)
                && (pb.duration_sec - clamped) <= UP_NEXT_WINDOW_SEC
        };
        self.sync_up_next_overlay(show_up_next).await;

        let snap = self.playback.read().await.clone();
        self.broadcast(ServerEvent::PlayerStatus(snap.clone()));
        snap
    }

    pub async fn skip_next(&self) -> Result<(), DbError> {
        let (phase, current_id) = {
            let pb = self.playback.read().await;
            (pb.phase, pb.current_item.as_ref().map(|item| item.id))
        };

        if phase == PlaybackPhase::Intermission {
            return self.start_now().await;
        }

        self.bump_generation().await;

        {
            let mut pb = self.playback.write().await;
            pb.phase = PlaybackPhase::Idle;
            pb.is_playing = false;
            pb.is_paused = false;
            pb.position_sec = 0.0;
            pb.duration_sec = 0.0;
            pb.key_shift = 0;
            pb.current_item = None;
            pb.intermission_remaining_sec = None;
        }

        if let Some(id) = current_id {
            db::finish_playing_item(&self.db, id, PlayOutcome::Skipped).await?;
        }

        self.pop_and_play_next().await?;
        self.broadcast_queue().await;
        self.broadcast_player().await;
        Ok(())
    }

    pub async fn set_key_shift(&self, target: i32) -> Result<PlaybackSnapshot, DbError> {
        let clamped = clamp_key_shift(target);
        let updated_item = db::update_playing_key_shift(&self.db, clamped).await?;

        let snap = {
            let mut pb = self.playback.write().await;
            pb.key_shift = clamped;
            if let Some(item) = updated_item {
                pb.current_item = Some(item);
            }
            pb.clone()
        };

        let lang = self.stage_language().await;
        if let Some(mpv) = self.mpv.read().await.as_ref().cloned() {
            let _ = mpv.set_key_shift(clamped).await;
            if let Some(ref item) = snap.current_item {
                let badge = osd::build_corner_badge_overlay(lang, &item.singer_name, clamped);
                let _ = mpv
                    .set_overlay(layer::CORNER_BADGE, badge, OVERLAY_RES_X, OVERLAY_RES_Y, 15)
                    .await;
            }
        }
        self.show_toast(osd::format_key_label(lang, clamped)).await;

        self.broadcast(ServerEvent::PlayerStatus(snap.clone()));
        self.broadcast_queue().await;
        Ok(snap)
    }

    async fn handle_mpv_event(&self, ev: MpvEvent) {
        match ev {
            MpvEvent::Connected => {
                self.playback.write().await.stage_open = true;
                self.sync_mpv_stage_window(true, false, false).await;
                if self.playback.read().await.phase == PlaybackPhase::Idle {
                    self.enter_idle_stage().await;
                } else {
                    self.broadcast_player().await;
                }
            }
            MpvEvent::FileLoaded => {
                let transitioned = {
                    let mut pb = self.playback.write().await;
                    if pb.phase == PlaybackPhase::Loading {
                        pb.phase = if pb.is_paused {
                            PlaybackPhase::Paused
                        } else {
                            PlaybackPhase::Playing
                        };
                        true
                    } else {
                        false
                    }
                };
                if transitioned {
                    self.broadcast_player().await;
                }
            }
            MpvEvent::FullscreenChanged { fullscreen } => {
                let new_mode = if fullscreen {
                    StageMode::Fullscreen
                } else {
                    StageMode::Windowed
                };
                let changed = {
                    let mut pb = self.playback.write().await;
                    if pb.stage_mode != new_mode {
                        pb.stage_mode = new_mode;
                        true
                    } else {
                        false
                    }
                };
                if changed {
                    self.broadcast_player().await;
                }
            }
            MpvEvent::Disconnected => {
                self.bump_generation().await;
                *self.mpv.write().await = None;
                let interrupted_id = {
                    let mut pb = self.playback.write().await;
                    pb.stage_open = false;
                    pb.phase = PlaybackPhase::Idle;
                    pb.intermission_remaining_sec = None;
                    let id = if pb.is_playing {
                        pb.current_item.as_ref().map(|i| i.id)
                    } else {
                        None
                    };
                    if pb.is_playing {
                        pb.is_playing = false;
                        pb.is_paused = false;
                        pb.position_sec = 0.0;
                        pb.duration_sec = 0.0;
                        pb.key_shift = 0;
                        pb.current_item = None;
                    }
                    id
                };
                if let Some(id) = interrupted_id {
                    let _ = db::finish_playing_item(&self.db, id, PlayOutcome::Skipped).await;
                    self.broadcast_queue().await;
                }
                self.broadcast_player().await;
            }
            MpvEvent::EndFile { reason } if reason == "eof" || reason == "error" => {
                let (was_playing, current_id) = {
                    let mut pb = self.playback.write().await;
                    if !pb.is_playing {
                        // Ignore EOF from idle splash or already-stopped state
                        return;
                    }
                    let id = pb.current_item.as_ref().map(|i| i.id);
                    pb.phase = PlaybackPhase::Idle;
                    pb.is_playing = false;
                    pb.is_paused = false;
                    pb.position_sec = 0.0;
                    pb.duration_sec = 0.0;
                    pb.key_shift = 0;
                    pb.current_item = None;
                    (true, id)
                };
                if was_playing {
                    if reason == "error" {
                        warn!("mpv reported playback error; skipping to next queued song");
                    }
                    if let Some(id) = current_id {
                        let outcome = if reason == "eof" {
                            PlayOutcome::Completed
                        } else {
                            PlayOutcome::Skipped
                        };
                        let _ = db::finish_playing_item(&self.db, id, outcome).await;
                    }
                    self.begin_intermission_or_idle().await;
                }
            }
            MpvEvent::PauseChanged { paused } => {
                let changed = {
                    let mut pb = self.playback.write().await;
                    if !pb.is_playing || pb.is_paused == paused {
                        false
                    } else {
                        pb.is_paused = paused;
                        pb.phase = if paused {
                            PlaybackPhase::Paused
                        } else {
                            PlaybackPhase::Playing
                        };
                        true
                    }
                };
                if changed {
                    let lang = self.stage_language().await;
                    self.show_toast(osd::format_pause_toast(lang, paused).to_string())
                        .await;
                    self.broadcast_player().await;
                }
            }
            MpvEvent::TimePosChanged { position_sec } => {
                let (should_broadcast, show_up_next) = {
                    let mut pb = self.playback.write().await;
                    if !pb.is_playing {
                        return;
                    }
                    let broadcast = (pb.position_sec - position_sec).abs() >= 0.5;
                    if broadcast {
                        pb.position_sec = position_sec;
                    }
                    let up_next = pb.duration_sec > (UP_NEXT_WINDOW_SEC + 5.0)
                        && (pb.duration_sec - position_sec) <= UP_NEXT_WINDOW_SEC;
                    (broadcast, up_next)
                };
                if should_broadcast {
                    self.broadcast_player().await;
                }
                let currently_visible = self.runtime.read().await.up_next_visible;
                if show_up_next != currently_visible {
                    self.sync_up_next_overlay(show_up_next).await;
                }
            }
            MpvEvent::DurationChanged { duration_sec } => {
                let updated = {
                    let mut pb = self.playback.write().await;
                    if !pb.is_playing {
                        false
                    } else {
                        pb.duration_sec = duration_sec;
                        true
                    }
                };
                if updated {
                    self.broadcast_player().await;
                }
            }
            _ => {}
        }
    }
}
