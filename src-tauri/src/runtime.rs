use std::net::SocketAddr;
use std::path::PathBuf;

use sqlx::SqlitePool;
use tracing::{info, warn};

use crate::cli::HeadlessConfig;
use crate::{db, mpv, server, settings, state};

pub struct BackendInitParams {
    pub app_data_dir: PathBuf,
    pub base_dir: PathBuf,
    pub db_path: PathBuf,
    pub displays: Vec<mpv::StageDisplay>,
    pub initial_geometry: String,
    pub headless: bool,
    pub config: HeadlessConfig,
}

/// Initializes SQLite, `AppState`, optional `mpv` Stage process, and optional LAN HTTPS listener.
/// Returns the initialized `AppState` and the `(bind_ip, port)` for the primary HTTP listener.
pub async fn init_backend(params: BackendInitParams) -> (state::AppState, SocketAddr) {
    if let Err(err) = std::fs::create_dir_all(&params.base_dir) {
        warn!(%err, dir = %params.base_dir.display(), "failed to create base directory");
    }
    if let Err(err) = std::fs::create_dir_all(&params.app_data_dir) {
        warn!(%err, dir = %params.app_data_dir.display(), "failed to create app data directory");
    }

    let pool: SqlitePool = db::init_pool(&params.db_path)
        .await
        .expect("failed to initialize SQLite database");

    if let Err(err) = db::recover_interrupted_playing(&pool).await {
        warn!(%err, "failed to recover interrupted playing queue items");
    }

    let app_state = state::AppState::new(
        pool.clone(),
        params.app_data_dir.clone(),
        params.base_dir.clone(),
        params.db_path.clone(),
    );

    let resolved_port = match params.config.port {
        Some(p) => p,
        None => db::get_setting(&pool, "server_port")
            .await
            .ok()
            .flatten()
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(8080),
    };

    app_state
        .configure_runtime(params.config.clone(), params.headless, resolved_port)
        .await;
    app_state.set_initial_geometry(params.initial_geometry).await;
    app_state.set_displays(params.displays.clone()).await;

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
        .filter(|&idx| idx < params.displays.len());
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
        settings::resolve_binary(&params.app_data_dir, configured_mpv.as_deref(), "mpv");
    let launch_opts = app_state.build_mpv_launch_options().await;

    match mpv::spawn_mpv_actor_with_options(&mpv_bin, &launch_opts).await {
        Ok(handle) => {
            app_state.attach_mpv(handle).await;
        }
        Err(err) => {
            warn!(%err, "mpv could not be started on launch; server will continue and retry lazily");
        }
    }

    let lan_https_enabled = db::get_setting(&pool, "lan_https_enabled")
        .await
        .ok()
        .flatten()
        .map(|v| v == "true")
        .unwrap_or(false);

    if lan_https_enabled {
        let _ = rustls::crypto::ring::default_provider().install_default();
        match settings::ensure_lan_tls_cert(&params.app_data_dir) {
            Ok((cert_path, key_path)) => {
                match axum_server::tls_rustls::RustlsConfig::from_pem_file(&cert_path, &key_path)
                    .await
                {
                    Ok(tls_config) => {
                        app_state.set_lan_https(true);
                        let https_port = settings::lan_https_port(resolved_port);
                        let https_addr: SocketAddr =
                            format!("{}:{https_port}", params.config.bind)
                                .parse()
                                .expect("valid HTTPS socket addr");
                        let https_router = server::build_router(app_state.clone());
                        info!(%https_addr, "Axum LAN HTTPS server listening");
                        tokio::spawn(async move {
                            if let Err(err) = axum_server::bind_rustls(https_addr, tls_config)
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

    let bind_addr: SocketAddr = format!("{}:{resolved_port}", params.config.bind)
        .parse()
        .unwrap_or_else(|_| SocketAddr::from(([0, 0, 0, 0], resolved_port)));

    (app_state, bind_addr)
}

/// Runs the Axum HTTP/WebSocket server on `bind_addr`.
pub async fn serve_http(app_state: state::AppState, bind_addr: SocketAddr) {
    let router = server::build_router(app_state);
    let listener = tokio::net::TcpListener::bind(bind_addr)
        .await
        .expect("failed to bind Axum LAN server");
    info!(%bind_addr, "Axum LAN server listening");
    axum::serve(listener, router)
        .await
        .expect("Axum server exited unexpectedly");
}

/// Entry point for running JoySing headlessly (either from `joysing-headless` or `project-ktv --headless`).
pub fn run_headless(config: HeadlessConfig) {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .try_init();

    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("failed to build Tokio runtime");

    rt.block_on(async move {
        let base_dir = config.resolve_data_dir();
        let app_data_dir = base_dir.clone();
        let bootstrap = settings::load_bootstrap_config(&base_dir);
        let db_dir = settings::resolve_db_dir(&base_dir, &bootstrap);
        let db_path = settings::db_file_path(&db_dir);

        let drm_stage = config.use_drm_stage();
        let displays = if drm_stage {
            mpv::devices::list_drm_connectors()
        } else {
            Vec::new()
        };

        let (app_state, bind_addr) = init_backend(BackendInitParams {
            app_data_dir,
            base_dir: base_dir.clone(),
            db_path: db_path.clone(),
            displays,
            initial_geometry: mpv::DEFAULT_PLAYER_GEOMETRY.to_string(),
            headless: true,
            config,
        })
        .await;

        let lan_urls =
            settings::detect_lan_urls_with_scheme(bind_addr.port(), app_state.is_lan_https());
        info!(
            data_dir = %base_dir.display(),
            db_path = %db_path.display(),
            drm_stage,
            %bind_addr,
            ?lan_urls,
            "JoySing headless server started"
        );

        let router = server::build_router(app_state.clone());
        let listener = tokio::net::TcpListener::bind(bind_addr)
            .await
            .expect("failed to bind Axum LAN server");

        let shutdown_state = app_state.clone();
        axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                wait_for_shutdown_signal().await;
                info!("shutdown signal received; stopping server");
            })
            .await
            .expect("Axum headless server exited unexpectedly");

        info!("stopping mpv and closing database");
        let _ = tokio::time::timeout(
            std::time::Duration::from_secs(3),
            shutdown_state.shutdown_mpv(),
        )
        .await;
        let _ = tokio::time::timeout(std::time::Duration::from_secs(2), shutdown_state.db.close())
            .await;
        info!("JoySing headless server stopped cleanly");
    });
}

async fn wait_for_shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut sig) => {
                sig.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}
