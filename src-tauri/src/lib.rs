pub mod db;
pub mod downloader;
pub mod mpv;
pub mod osd;
pub mod server;
pub mod settings;

use tauri::Manager;
use tracing_subscriber::EnvFilter;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env())
        .init();

    tauri::Builder::default()
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data directory");
            let db_path = app_data_dir.join("project-ktv.db");

            tauri::async_runtime::spawn(async move {
                let pool = db::init_pool(&db_path)
                    .await
                    .expect("failed to initialize SQLite database");

                let router = server::build_router(server::ServerState { db: pool });
                let listener = tokio::net::TcpListener::bind("0.0.0.0:8080")
                    .await
                    .expect("failed to bind Axum LAN server on port 8080");
                axum::serve(listener, router)
                    .await
                    .expect("Axum server exited unexpectedly");
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Project KTV");
}
