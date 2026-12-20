pub mod ai;
pub mod cli;
pub mod db;
pub mod downloader;
pub mod mpv;
pub mod osd;
pub mod runtime;
pub mod server;
pub mod settings;
pub mod state;
pub mod system;
pub mod updater;

#[cfg(feature = "desktop")]
mod desktop {
    use std::sync::{Arc, OnceLock};

    use tauri::Manager;
    use tracing_subscriber::EnvFilter;

    use crate::cli::HeadlessConfig;
    use crate::mpv;
    use crate::runtime::{self, BackendInitParams};
    use crate::settings;
    use crate::state;
    use crate::system::{self, MediaUpdateResult, StorageInfo};

    #[derive(Clone, Default)]
    struct SharedAppState(Arc<OnceLock<state::AppState>>);

    fn require_app_state<'a>(
        shared: &'a tauri::State<'a, SharedAppState>,
    ) -> Result<state::AppState, String> {
        shared
            .0
            .get()
            .cloned()
            .ok_or_else(|| "App state is still initializing".to_string())
    }

    #[tauri::command]
    async fn get_storage_info(
        shared: tauri::State<'_, SharedAppState>,
    ) -> Result<StorageInfo, String> {
        let app_state = require_app_state(&shared)?;
        Ok(system::build_storage_info(&app_state).await)
    }

    #[tauri::command]
    async fn set_db_dir(
        shared: tauri::State<'_, SharedAppState>,
        new_dir: Option<String>,
        copy_existing: bool,
    ) -> Result<StorageInfo, String> {
        let app_state = require_app_state(&shared)?;
        system::set_db_dir(&app_state, new_dir, copy_existing).await
    }

    #[tauri::command]
    async fn set_media_dir(
        shared: tauri::State<'_, SharedAppState>,
        new_dir: Option<String>,
        move_existing: bool,
    ) -> Result<MediaUpdateResult, String> {
        let app_state = require_app_state(&shared)?;
        system::set_media_dir(&app_state, new_dir, move_existing).await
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
        let app_state = shared.0.get().cloned();
        system::shutdown_computer(app_state).await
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

    pub fn run() {
        let _ = tracing_subscriber::fmt()
            .with_env_filter(EnvFilter::from_default_env())
            .try_init();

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
                    let (app_state, bind_addr) = runtime::init_backend(BackendInitParams {
                        app_data_dir,
                        base_dir,
                        db_path,
                        displays,
                        initial_geometry,
                        headless: false,
                        config: HeadlessConfig {
                            allow_power_control: true,
                            ..Default::default()
                        },
                    })
                    .await;
                    let _ = shared_for_task.0.set(app_state.clone());
                    runtime::serve_http(app_state, bind_addr).await;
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
}

#[cfg(feature = "desktop")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    desktop::run();
}
