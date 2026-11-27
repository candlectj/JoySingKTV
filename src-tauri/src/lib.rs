pub mod ai;
pub mod db;
pub mod downloader;
pub mod mpv;
pub mod osd;
pub mod server;
pub mod settings;
pub mod state;

use std::sync::{Arc, OnceLock};

use tauri::Manager;
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;

#[derive(Clone, Default)]
struct SharedAppState(Arc<OnceLock<state::AppState>>);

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
        .manage(shared_state)
        .setup(move |app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data directory");
            let db_path = app_data_dir.join("project-ktv.db");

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

                let app_state = state::AppState::new(pool.clone(), app_data_dir.clone());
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

                let mpv_bin = db::get_setting(&pool, "mpv_path")
                    .await
                    .ok()
                    .flatten()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| "mpv".to_string());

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

                let router = server::build_router(app_state);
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
        .expect("error while building Project KTV");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.state::<SharedAppState>().0.get().cloned() {
                tauri::async_runtime::block_on(state.shutdown_mpv());
            }
        }
    });
}
