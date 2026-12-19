use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::db;
use crate::settings;
use crate::state::{AppState, ServerEvent};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageInfo {
    pub base_dir: String,
    pub default_db_dir: String,
    pub active_db_dir: String,
    pub configured_db_dir: Option<String>,
    pub default_media_dir: String,
    pub active_media_dir: String,
    pub is_debug: bool,
    pub restart_required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaUpdateResult {
    pub storage: StorageInfo,
    pub moved_count: usize,
    pub skipped_count: usize,
    pub failed: Vec<String>,
}

pub async fn build_storage_info(app_state: &AppState) -> StorageInfo {
    let bootstrap = settings::load_bootstrap_config(&app_state.base_dir);
    let active_db_dir = app_state
        .db_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| app_state.base_dir.clone());
    let pending_db_dir = settings::resolve_db_dir(&app_state.base_dir, &bootstrap);
    let active_media_dir = app_state.effective_media_dir().await;

    StorageInfo {
        base_dir: app_state.base_dir.to_string_lossy().to_string(),
        default_db_dir: app_state.base_dir.to_string_lossy().to_string(),
        active_db_dir: active_db_dir.to_string_lossy().to_string(),
        configured_db_dir: bootstrap.db_dir,
        default_media_dir: settings::default_media_dir(&app_state.base_dir)
            .to_string_lossy()
            .to_string(),
        active_media_dir: active_media_dir.to_string_lossy().to_string(),
        is_debug: cfg!(debug_assertions),
        restart_required: pending_db_dir != active_db_dir,
    }
}

async fn move_file_cross_device(src: &Path, dst: &Path) -> std::io::Result<()> {
    if let Some(parent) = dst.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    match tokio::fs::rename(src, dst).await {
        Ok(()) => Ok(()),
        Err(_) => {
            tokio::fs::copy(src, dst).await?;
            tokio::fs::remove_file(src).await?;
            Ok(())
        }
    }
}

pub async fn set_db_dir(
    app_state: &AppState,
    new_dir: Option<String>,
    copy_existing: bool,
) -> Result<StorageInfo, String> {
    let trimmed = new_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);

    let configured_db_dir = match trimmed {
        Some(ref dir) if *dir != app_state.base_dir => {
            if !settings::is_dir_writable(dir) {
                return Err(format!("Directory is not writable: {}", dir.display()));
            }
            Some(dir.to_string_lossy().to_string())
        }
        _ => None,
    };

    let target_dir = configured_db_dir
        .as_deref()
        .map(PathBuf::from)
        .unwrap_or_else(|| app_state.base_dir.clone());
    let target_db_file = settings::db_file_path(&target_dir);

    if copy_existing && target_db_file != app_state.db_path && !target_db_file.exists() {
        db::vacuum_into(&app_state.db, &target_db_file)
            .await
            .map_err(|e| format!("Failed to copy database: {e}"))?;
    }

    let cfg = settings::BootstrapConfig {
        db_dir: configured_db_dir,
    };
    settings::save_bootstrap_config(&app_state.base_dir, &cfg)
        .map_err(|e| format!("Failed to save config.json: {e}"))?;

    Ok(build_storage_info(app_state).await)
}

pub async fn set_media_dir(
    app_state: &AppState,
    new_dir: Option<String>,
    move_existing: bool,
) -> Result<MediaUpdateResult, String> {
    if app_state.is_setting_locked("media_dir") {
        return Err(
            "media_dir is locked by CLI flag (--media-dir) or JOYSING_MEDIA_DIR.".to_string(),
        );
    }

    if move_existing {
        if app_state.playback.read().await.current_item.is_some() {
            return Err(
                "Stop playback before moving media files so no video is locked.".to_string(),
            );
        }
        if app_state
            .downloads
            .read()
            .await
            .iter()
            .any(|j| j.status == "downloading")
        {
            return Err(
                "Wait for active downloads to finish before moving media files.".to_string(),
            );
        }
    }

    let old_media_dir = app_state.effective_media_dir().await;
    let default_media = settings::default_media_dir(&app_state.base_dir);
    let trimmed = new_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);

    let setting_value = match trimmed {
        Some(ref dir) if *dir != default_media => {
            if !settings::is_dir_writable(dir) {
                return Err(format!("Directory is not writable: {}", dir.display()));
            }
            dir.to_string_lossy().to_string()
        }
        _ => String::new(),
    };

    let target_media_dir = if setting_value.is_empty() {
        default_media
    } else {
        PathBuf::from(&setting_value)
    };
    tokio::fs::create_dir_all(&target_media_dir)
        .await
        .map_err(|e| format!("Failed to create media directory: {e}"))?;

    let mut moved_count = 0usize;
    let mut skipped_count = 0usize;
    let mut failed = Vec::new();

    if move_existing && old_media_dir != target_media_dir {
        let songs = db::list_songs(&app_state.db, None, None)
            .await
            .map_err(|e| e.to_string())?;
        for song in songs {
            let src = settings::resolve_song_file_path(&old_media_dir, &song.file_path);
            if !src.exists() {
                skipped_count += 1;
                continue;
            }
            let rel_path = if let Ok(rel) = src.strip_prefix(&old_media_dir) {
                rel.to_path_buf()
            } else if !Path::new(&song.file_path).is_absolute() {
                PathBuf::from(&song.file_path)
            } else if let Some(name) = src.file_name() {
                PathBuf::from(name)
            } else {
                skipped_count += 1;
                continue;
            };

            let dst = target_media_dir.join(&rel_path);
            if dst == src {
                skipped_count += 1;
                continue;
            }
            if dst.exists() {
                failed.push(format!("{}: destination already exists", song.title));
                continue;
            }

            match move_file_cross_device(&src, &dst).await {
                Ok(()) => {
                    let rel_str = rel_path.to_string_lossy().to_string();
                    if let Err(err) =
                        db::update_song_file_path(&app_state.db, song.id, &rel_str).await
                    {
                        failed.push(format!("{}: DB update failed ({err})", song.title));
                    } else {
                        moved_count += 1;
                    }
                }
                Err(err) => {
                    failed.push(format!("{}: {err}", song.title));
                }
            }
        }
    }

    db::set_setting(&app_state.db, "media_dir", &setting_value)
        .await
        .map_err(|e| e.to_string())?;
    if let Ok(all) = db::list_all_settings(&app_state.db).await {
        app_state.broadcast(ServerEvent::SettingsUpdated(all));
    }
    app_state.broadcast(ServerEvent::LibraryUpdated);

    Ok(MediaUpdateResult {
        storage: build_storage_info(app_state).await,
        moved_count,
        skipped_count,
        failed,
    })
}

pub async fn shutdown_computer(app_state: Option<AppState>) -> Result<(), String> {
    if let Some(state) = app_state {
        state.shutdown_mpv().await;
        state.db.close().await;
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("shutdown")
            .args(["/s", "/t", "0"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to initiate Windows shutdown: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("osascript")
            .args(["-e", "tell app \"System Events\" to shut down"])
            .spawn()
            .map_err(|e| format!("Failed to initiate macOS shutdown: {e}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("systemctl")
            .arg("poweroff")
            .spawn()
            .or_else(|_| {
                std::process::Command::new("shutdown")
                    .args(["-h", "now"])
                    .spawn()
            })
            .map_err(|e| format!("Failed to initiate Linux shutdown: {e}"))?;
    }

    Ok(())
}
