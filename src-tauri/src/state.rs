use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::sync::{broadcast, Mutex, RwLock};
use tracing::warn;

use crate::db::{self, clamp_key_shift, DbError, PlayOutcome, QueueItemView};
use crate::mpv::{self, MpvEvent, MpvHandle, StageMode, DEFAULT_PLAYER_GEOMETRY};
use crate::osd::{self, StageLanguage};

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackSnapshot {
    pub is_playing: bool,
    pub is_paused: bool,
    pub position_sec: f64,
    pub duration_sec: f64,
    pub key_shift: i32,
    pub current_item: Option<QueueItemView>,
    #[serde(default)]
    pub stage_mode: StageMode,
    #[serde(default = "default_true")]
    pub player_on_top: bool,
    #[serde(default)]
    pub stage_open: bool,
}

impl Default for PlaybackSnapshot {
    fn default() -> Self {
        Self {
            is_playing: false,
            is_paused: false,
            position_sec: 0.0,
            duration_sec: 0.0,
            key_shift: 0,
            current_item: None,
            stage_mode: StageMode::Windowed,
            player_on_top: true,
            stage_open: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadJobView {
    pub job_id: String,
    pub url: String,
    pub title: String,
    pub artist: String,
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
    #[serde(rename = "library:updated")]
    LibraryUpdated,
    #[serde(rename = "settings:updated")]
    SettingsUpdated(HashMap<String, String>),
}

#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub mpv: Arc<RwLock<Option<MpvHandle>>>,
    mpv_spawn_lock: Arc<Mutex<()>>,
    pub playback: Arc<RwLock<PlaybackSnapshot>>,
    pub downloads: Arc<RwLock<Vec<DownloadJobView>>>,
    pub events: broadcast::Sender<ServerEvent>,
    pub app_data_dir: PathBuf,
    pub initial_geometry: Arc<RwLock<String>>,
}

impl AppState {
    pub fn new(db: SqlitePool, app_data_dir: PathBuf) -> Self {
        let (events, _) = broadcast::channel(256);
        Self {
            db,
            mpv: Arc::new(RwLock::new(None)),
            mpv_spawn_lock: Arc::new(Mutex::new(())),
            playback: Arc::new(RwLock::new(PlaybackSnapshot::default())),
            downloads: Arc::new(RwLock::new(Vec::new())),
            events,
            app_data_dir,
            initial_geometry: Arc::new(RwLock::new(DEFAULT_PLAYER_GEOMETRY.to_string())),
        }
    }

    pub async fn attach_mpv(&self, handle: MpvHandle) {
        self.spawn_mpv_listener(&handle);
        *self.mpv.write().await = Some(handle);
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

        let mpv_bin = db::get_setting(&self.db, "mpv_path")
            .await
            .ok()
            .flatten()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "mpv".to_string());

        match mpv::spawn_mpv_actor(&mpv_bin).await {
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

    pub async fn stage_language(&self) -> StageLanguage {
        match db::get_setting(&self.db, "stage_language").await {
            Ok(Some(code)) => StageLanguage::from_code(&code),
            _ => StageLanguage::En,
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
            self.broadcast(ServerEvent::QueueUpdated(queue));
        }
    }

    pub async fn broadcast_player(&self) {
        let snap = self.playback.read().await.clone();
        self.broadcast(ServerEvent::PlayerStatus(snap));
    }

    pub async fn set_initial_geometry(&self, geometry: String) {
        *self.initial_geometry.write().await = geometry;
    }

    pub async fn set_initial_player_on_top(&self, on_top: bool) {
        self.playback.write().await.player_on_top = on_top;
    }

    pub async fn set_stage_mode(&self, mode: StageMode) {
        {
            let mut pb = self.playback.write().await;
            pb.stage_mode = mode;
        }
        self.sync_mpv_stage_window(false, true).await;
        self.broadcast_player().await;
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
        self.sync_mpv_stage_window(false, false).await;
        self.broadcast_player().await;
        Ok(())
    }

    pub async fn sync_mpv_stage_window(&self, apply_geometry: bool, unminimize: bool) {
        let (mode, player_on_top, is_playing) = {
            let pb = self.playback.read().await;
            (pb.stage_mode, pb.player_on_top, pb.is_playing)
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
                .apply_stage_window(fullscreen, ontop, geometry, unminimize)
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
        self.sync_mpv_stage_window(false, true).await;
        let needs_pulse = {
            let pb = self.playback.read().await;
            pb.stage_mode == StageMode::Windowed && !(pb.player_on_top && pb.is_playing)
        };
        if needs_pulse {
            if let Some(mpv) = self.mpv.read().await.as_ref() {
                let _ = mpv.set_ontop(true).await;
                let state = self.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
                    state.sync_mpv_stage_window(false, false).await;
                });
            }
        }
    }

    /// Starts the next queued song if nothing is currently playing.
    pub async fn start_next_if_idle(&self) -> Result<(), DbError> {
        let Some(item) = db::pop_next_queued(&self.db).await? else {
            return Ok(());
        };

        let lang = self.stage_language().await;
        let osd_text =
            osd::format_now_playing(lang, &item.song_title, &item.singer_name, item.key_shift);

        {
            let mut pb = self.playback.write().await;
            pb.is_playing = true;
            pb.is_paused = false;
            pb.position_sec = 0.0;
            pb.duration_sec = 0.0;
            pb.key_shift = item.key_shift;
            pb.current_item = Some(item.clone());
        }

        if let Some(mpv) = self.ensure_mpv().await {
            if let Err(err) = mpv
                .load_file(item.file_path.clone(), item.key_shift, Some(osd_text))
                .await
            {
                warn!(%err, "failed to load file into mpv");
            }
        }

        self.sync_mpv_stage_window(false, true).await;
        self.broadcast_queue().await;
        self.broadcast_player().await;
        Ok(())
    }

    pub async fn toggle_pause(&self) -> Result<(), DbError> {
        let is_playing = self.playback.read().await.is_playing;
        if !is_playing {
            return self.start_next_if_idle().await;
        }
        if let Some(mpv) = self.mpv.read().await.as_ref() {
            let _ = mpv.toggle_pause().await;
        } else {
            let mut pb = self.playback.write().await;
            if pb.is_playing {
                pb.is_paused = !pb.is_paused;
            }
        }
        self.broadcast_player().await;
        Ok(())
    }

    pub async fn skip_next(&self) -> Result<(), DbError> {
        let current_id = {
            let mut pb = self.playback.write().await;
            let id = pb.current_item.as_ref().map(|item| item.id);
            pb.is_playing = false;
            pb.is_paused = false;
            pb.position_sec = 0.0;
            pb.duration_sec = 0.0;
            pb.key_shift = 0;
            pb.current_item = None;
            id
        };

        if let Some(id) = current_id {
            db::finish_playing_item(&self.db, id, PlayOutcome::Skipped).await?;
        }

        if let Some(mpv) = self.mpv.read().await.as_ref() {
            let _ = mpv.stop().await;
        }

        self.start_next_if_idle().await?;
        self.sync_mpv_stage_window(false, false).await;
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
        let osd_text = osd::format_key_label(lang, clamped);
        if let Some(mpv) = self.mpv.read().await.as_ref() {
            let _ = mpv.set_key_shift(clamped, Some(osd_text)).await;
        }

        self.broadcast(ServerEvent::PlayerStatus(snap.clone()));
        self.broadcast_queue().await;
        Ok(snap)
    }

    async fn handle_mpv_event(&self, ev: MpvEvent) {
        match ev {
            MpvEvent::Connected => {
                self.playback.write().await.stage_open = true;
                self.sync_mpv_stage_window(true, false).await;
                self.broadcast_player().await;
            }
            MpvEvent::Disconnected => {
                *self.mpv.write().await = None;
                let interrupted_id = {
                    let mut pb = self.playback.write().await;
                    pb.stage_open = false;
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
            MpvEvent::EndFile { reason } if reason == "eof" => {
                let current_id = {
                    let mut pb = self.playback.write().await;
                    let id = pb.current_item.as_ref().map(|i| i.id);
                    pb.is_playing = false;
                    pb.is_paused = false;
                    pb.position_sec = 0.0;
                    pb.duration_sec = 0.0;
                    pb.key_shift = 0;
                    pb.current_item = None;
                    id
                };
                if let Some(id) = current_id {
                    let _ = db::finish_playing_item(&self.db, id, PlayOutcome::Completed).await;
                }
                let _ = self.start_next_if_idle().await;
                if !self.playback.read().await.is_playing {
                    let lang = self.stage_language().await;
                    if let Some(mpv) = self.mpv.read().await.as_ref() {
                        let _ = mpv.show_osd(osd::format_idle(lang).to_string(), 4000).await;
                    }
                    self.sync_mpv_stage_window(false, false).await;
                    self.broadcast_queue().await;
                    self.broadcast_player().await;
                }
            }
            MpvEvent::PauseChanged { paused } => {
                self.playback.write().await.is_paused = paused;
                self.broadcast_player().await;
            }
            MpvEvent::TimePosChanged { position_sec } => {
                let mut pb = self.playback.write().await;
                if (pb.position_sec - position_sec).abs() >= 0.8 {
                    pb.position_sec = position_sec;
                    drop(pb);
                    self.broadcast_player().await;
                }
            }
            MpvEvent::DurationChanged { duration_sec } => {
                self.playback.write().await.duration_sec = duration_sec;
                self.broadcast_player().await;
            }
            _ => {}
        }
    }
}
