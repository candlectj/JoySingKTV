pub mod ai;
pub mod db;
pub mod downloader;
pub mod mpv;
pub mod osd;
pub mod server;
pub mod settings;
pub mod state;

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use serde::Serialize;
use tauri::Manager;
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;

#[derive(Clone, Default)]
struct SharedAppState(Arc<OnceLock<state::AppState>>);

#[derive(Debug, Clone, Serialize)]
struct StorageInfo {
    base_dir: String,
    default_db_dir: String,
    active_db_dir: String,
    configured_db_dir: Option<String>,
    default_media_dir: String,
    active_media_dir: String,
    is_debug: bool,
    restart_required: bool,
}

#[derive(Debug, Clone, Serialize)]
struct MediaUpdateResult {
    storage: StorageInfo,
    moved_count: usize,
    skipped_count: usize,
    failed: Vec<String>,
}

async fn build_storage_info(app_state: &state::AppState) -> StorageInfo {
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

fn require_app_state<'a>(
    shared: &'a tauri::State<'a, SharedAppState>,
) -> Result<state::AppState, String> {
    shared
        .0
        .get()
        .cloned()
        .ok_or_else(|| "App state is still initializing".to_string())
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

#[tauri::command]
async fn get_storage_info(shared: tauri::State<'_, SharedAppState>) -> Result<StorageInfo, String> {
    let app_state = require_app_state(&shared)?;
    Ok(build_storage_info(&app_state).await)
}

#[tauri::command]
async fn set_db_dir(
    shared: tauri::State<'_, SharedAppState>,
    new_dir: Option<String>,
    copy_existing: bool,
) -> Result<StorageInfo, String> {
    let app_state = require_app_state(&shared)?;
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

    Ok(build_storage_info(&app_state).await)
}

#[tauri::command]
async fn set_media_dir(
    shared: tauri::State<'_, SharedAppState>,
    new_dir: Option<String>,
    move_existing: bool,
) -> Result<MediaUpdateResult, String> {
    let app_state = require_app_state(&shared)?;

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
        app_state.broadcast(state::ServerEvent::SettingsUpdated(all));
    }
    app_state.broadcast(state::ServerEvent::LibraryUpdated);

    Ok(MediaUpdateResult {
        storage: build_storage_info(&app_state).await,
        moved_count,
        skipped_count,
        failed,
    })
}

#[tauri::command]
async fn prepare_for_update(shared: tauri::State<'_, SharedAppState>) -> Result<(), String> {
    if let Some(app_state) = shared.0.get().cloned() {
        app_state.shutdown_mpv().await;
    }
    Ok(())
}

#[tauri::command]
async fn restart_app(
    app: tauri::AppHandle,
    shared: tauri::State<'_, SharedAppState>,
) -> Result<(), String> {
    if let Some(app_state) = shared.0.get().cloned() {
        app_state.shutdown_mpv().await;
    }
    app.restart();
}

#[tauri::command]
async fn shutdown_computer(shared: tauri::State<'_, SharedAppState>) -> Result<(), String> {
    if let Some(app_state) = shared.0.get().cloned() {
        app_state.shutdown_mpv().await;
        app_state.db.close().await;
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

fn collect_stage_displays(app: &tauri::App) -> Vec<mpv::StageDisplay> {
    let primary_name = app
        .primary_monitor()
        .ok()
        .flatten()
        .and_then(|m| m.name().cloned());

    let Ok(monitors) = app.available_monitors() else {
        return Vec::new();
    };

    monitors
        .into_iter()
        .enumerate()
        .map(|(index, m)| {
            let size = m.size();
            let raw_name = m.name().cloned().unwrap_or_default();
            let is_primary = primary_name
                .as_deref()
                .map(|p| !p.is_empty() && p == raw_name)
                .unwrap_or(index == 0);
            let clean_name = if raw_name.trim().is_empty() {
                format!("Display {}", index + 1)
            } else {
                raw_name.trim_start_matches(r"\\.\").to_string()
            };
            mpv::StageDisplay {
                index,
                name: clean_name,
                width: size.width,
                height: size.height,
                is_primary,
            }
        })
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env())
        .init();

    let shared_state = SharedAppState::default();
    let shared_for_setup = shared_state.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(shared_state)
        .invoke_handler(tauri::generate_handler![
            get_storage_info,
            set_db_dir,
            set_media_dir,
            prepare_for_update,
            restart_app,
            shutdown_computer
        ])
        .setup(move |app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data directory");
            let base_dir = settings::resolve_portable_base_dir(&app_data_dir);
            let bootstrap = settings::load_bootstrap_config(&base_dir);
            let db_dir = settings::resolve_db_dir(&base_dir, &bootstrap);
            let db_path = settings::db_file_path(&db_dir);

            let displays = collect_stage_displays(app);
            let initial_geometry = app
                .primary_monitor()
                .ok()
                .flatten()
                .map(|m| {
                    let size = m.size();
                    mpv::compute_initial_player_geometry(size.width, size.height)
                })
                .unwrap_or_else(|| mpv::DEFAULT_PLAYER_GEOMETRY.to_string());

            let shared_for_task = shared_for_setup.clone();
            tauri::async_runtime::spawn(async move {
                let pool = db::init_pool(&db_path)
                    .await
                    .expect("failed to initialize SQLite database");

                if let Err(err) = db::recover_interrupted_playing(&pool).await {
                    warn!(%err, "failed to recover interrupted playing queue items");
                }

                let app_state = state::AppState::new(
                    pool.clone(),
                    app_data_dir.clone(),
                    base_dir.clone(),
                    db_path.clone(),
                );
                let _ = shared_for_task.0.set(app_state.clone());
                app_state.set_initial_geometry(initial_geometry).await;
                app_state.set_displays(displays.clone()).await;

                let player_on_top = match db::get_setting(&pool, "player_on_top").await {
                    Ok(Some(val)) => val == "true",
                    _ => {
                        let _ = db::set_setting(&pool, "player_on_top", "true").await;
                        true
                    }
                };
                app_state.set_initial_player_on_top(player_on_top).await;

                let show_stage_qr = match db::get_setting(&pool, "show_stage_qr").await {
                    Ok(Some(val)) => val == "true",
                    _ => {
                        let _ = db::set_setting(&pool, "show_stage_qr", "true").await;
                        true
                    }
                };
                app_state.set_initial_show_stage_qr(show_stage_qr).await;

                let saved_display = db::get_setting(&pool, "stage_display_index")
                    .await
                    .ok()
                    .flatten()
                    .and_then(|s| s.parse::<usize>().ok())
                    .filter(|&idx| idx < displays.len());
                app_state.set_initial_stage_display(saved_display).await;

                if db::get_setting(&pool, "intermission_sec")
                    .await
                    .ok()
                    .flatten()
                    .is_none()
                {
                    let _ = db::set_setting(
                        &pool,
                        "intermission_sec",
                        &state::DEFAULT_INTERMISSION_SEC.to_string(),
                    )
                    .await;
                }

                if db::get_setting(&pool, "yt_max_resolution")
                    .await
                    .ok()
                    .flatten()
                    .is_none()
                {
                    let _ = db::set_setting(&pool, "yt_max_resolution", "720").await;
                }

                let configured_mpv = db::get_setting(&pool, "mpv_path").await.ok().flatten();
                let mpv_bin =
                    settings::resolve_binary(&app_data_dir, configured_mpv.as_deref(), "mpv");

                match mpv::spawn_mpv_actor(&mpv_bin).await {
                    Ok(handle) => {
                        app_state.attach_mpv(handle).await;
                    }
                    Err(err) => {
                        warn!(%err, "mpv could not be started on launch; check Admin health status");
                    }
                }

                let port = db::get_setting(&pool, "server_port")
                    .await
                    .ok()
                    .flatten()
                    .and_then(|s| s.parse::<u16>().ok())
                    .unwrap_or(8080);

                let lan_https_enabled = db::get_setting(&pool, "lan_https_enabled")
                    .await
                    .ok()
                    .flatten()
                    .map(|v| v == "true")
                    .unwrap_or(false);

                let router = server::build_router(app_state.clone());
                if lan_https_enabled {
                    let _ = rustls::crypto::ring::default_provider().install_default();
                    match settings::ensure_lan_tls_cert(&app_data_dir) {
                        Ok((cert_path, key_path)) => {
                            match axum_server::tls_rustls::RustlsConfig::from_pem_file(
                                &cert_path, &key_path,
                            )
                            .await
                            {
                                Ok(tls_config) => {
                                    app_state.set_lan_https(true);
                                    let https_port = settings::lan_https_port(port);
                                    let https_addr: std::net::SocketAddr =
                                        format!("0.0.0.0:{https_port}")
                                            .parse()
                                            .expect("valid HTTPS socket addr");
                                    let https_router = router.clone();
                                    info!(%https_addr, "Axum LAN HTTPS server listening");
                                    tokio::spawn(async move {
                                        if let Err(err) = axum_server::bind_rustls(
                                            https_addr, tls_config,
                                        )
                                        .serve(https_router.into_make_service())
                                        .await
                                        {
                                            warn!(%err, "Axum LAN HTTPS server exited");
                                        }
                                    });
                                }
                                Err(err) => {
                                    warn!(%err, "failed to load LAN TLS config; falling back to HTTP");
                                }
                            }
                        }
                        Err(err) => {
                            warn!(%err, "failed to generate LAN TLS certificate; falling back to HTTP");
                        }
                    }
                }

                let addr = format!("0.0.0.0:{port}");
                let listener = tokio::net::TcpListener::bind(&addr)
                    .await
                    .expect("failed to bind Axum LAN server");
                info!(%addr, "Axum LAN server listening");
                axum::serve(listener, router)
                    .await
                    .expect("Axum server exited unexpectedly");
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building JoySing");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.state::<SharedAppState>().0.get().cloned() {
                tauri::async_runtime::block_on(state.shutdown_mpv());
            }
        }
    });
}
