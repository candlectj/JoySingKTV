use std::fs::{self, File};
use std::io::{self, Read};
use std::path::Path;
#[cfg(windows)]
use std::path::PathBuf;
use std::time::{Duration, Instant};

use reqwest::Client;
use serde::{Deserialize, Serialize};
#[cfg(windows)]
use serde_json::Value;
use thiserror::Error;
use tracing::{info, warn};

use crate::db;
use crate::settings::{self, bin_dir, HealthReport};
use crate::state::{AppState, ServerEvent};

#[derive(Debug, Error)]
pub enum InstallError {
    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),
    #[error("I/O error: {0}")]
    Io(#[from] io::Error),
    #[error("archive extraction failed: {0}")]
    Extract(String),
    #[error("download source unavailable: {0}")]
    Source(String),
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InstallPackageStatus {
    Pending,
    Downloading,
    Extracting,
    Installed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstallPackageProgress {
    pub name: String,
    pub status: InstallPackageStatus,
    pub percent: f64,
    pub detail: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DependencyInstallState {
    pub in_progress: bool,
    pub packages: Vec<InstallPackageProgress>,
}

pub fn missing_packages_from_health(health: &HealthReport) -> Vec<String> {
    let mut missing = Vec::new();
    if !health.mpv.available || !health.rubberband_supported {
        missing.push("mpv".to_string());
    }
    if !health.yt_dlp.available {
        missing.push("yt-dlp".to_string());
    }
    if !health.ffmpeg.available {
        missing.push("ffmpeg".to_string());
    }
    missing
}

pub async fn start_install_missing(
    state: AppState,
    requested: Option<Vec<String>>,
) -> DependencyInstallState {
    {
        let current = state.install_state.read().await;
        if current.in_progress {
            return current.clone();
        }
    }

    let targets: Vec<String> = match requested {
        Some(list) if !list.is_empty() => list
            .into_iter()
            .filter(|name| matches!(name.as_str(), "mpv" | "yt-dlp" | "ffmpeg"))
            .collect(),
        _ => {
            let report = collect_current_health(&state).await;
            missing_packages_from_health(&report)
        }
    };

    if targets.is_empty() {
        let empty = DependencyInstallState {
            in_progress: false,
            packages: Vec::new(),
        };
        *state.install_state.write().await = empty.clone();
        return empty;
    }

    let initial = DependencyInstallState {
        in_progress: true,
        packages: targets
            .iter()
            .map(|name| InstallPackageProgress {
                name: name.clone(),
                status: InstallPackageStatus::Pending,
                percent: 0.0,
                detail: None,
                error: None,
            })
            .collect(),
    };

    *state.install_state.write().await = initial.clone();
    let _ = state
        .events
        .send(ServerEvent::DependenciesInstallProgress(initial.clone()));

    let state_clone = state.clone();
    tokio::spawn(async move {
        run_install_pipeline(state_clone, targets).await;
    });

    initial
}

async fn collect_current_health(state: &AppState) -> HealthReport {
    let all = db::list_all_settings(&state.db).await.unwrap_or_default();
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
    let port = all
        .get("server_port")
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(8080);

    settings::collect_health_report(
        &mpv_bin,
        &ytdlp_bin,
        &ffmpeg_bin,
        port,
        state.is_lan_https(),
    )
    .await
}

async fn update_package_progress(
    state: &AppState,
    name: &str,
    status: InstallPackageStatus,
    percent: f64,
    detail: Option<String>,
    error: Option<String>,
) {
    let snapshot = {
        let mut guard = state.install_state.write().await;
        if let Some(pkg) = guard.packages.iter_mut().find(|p| p.name == name) {
            pkg.status = status;
            pkg.percent = percent;
            pkg.detail = detail;
            pkg.error = error;
        }
        guard.clone()
    };
    let _ = state
        .events
        .send(ServerEvent::DependenciesInstallProgress(snapshot));
}

async fn run_install_pipeline(state: AppState, targets: Vec<String>) {
    let dir = bin_dir(&state.app_data_dir);
    if let Err(err) = tokio::fs::create_dir_all(&dir).await {
        warn!(%err, "failed to create app bin directory");
    }

    let client = Client::builder()
        .user_agent("JoySing-KTV/0.1")
        .timeout(Duration::from_secs(600))
        .build()
        .unwrap_or_else(|_| Client::new());

    let mut mpv_installed = false;

    for pkg in &targets {
        let result = match pkg.as_str() {
            "yt-dlp" => install_yt_dlp(&state, &client, &dir).await,
            "ffmpeg" => install_ffmpeg(&state, &client, &dir).await,
            "mpv" => install_mpv(&state, &client, &dir).await,
            _ => Err(InstallError::Source(format!("unknown package: {pkg}"))),
        };

        match result {
            Ok(()) => {
                // Clear any stale custom path override so `resolve_binary` picks `app_data/bin`
                let setting_key = match pkg.as_str() {
                    "mpv" => Some("mpv_path"),
                    "yt-dlp" => Some("ytdlp_path"),
                    "ffmpeg" => Some("ffmpeg_path"),
                    _ => None,
                };
                if let Some(key) = setting_key {
                    let _ = db::set_setting(&state.db, key, "").await;
                }
                if pkg == "mpv" {
                    mpv_installed = true;
                }
                update_package_progress(
                    &state,
                    pkg,
                    InstallPackageStatus::Installed,
                    100.0,
                    None,
                    None,
                )
                .await;
                info!(package = %pkg, "dependency installed successfully");
            }
            Err(err) => {
                warn!(package = %pkg, %err, "dependency installation failed");
                update_package_progress(
                    &state,
                    pkg,
                    InstallPackageStatus::Failed,
                    0.0,
                    None,
                    Some(err.to_string()),
                )
                .await;
            }
        }
    }

    if mpv_installed {
        state.shutdown_mpv().await;
        let _ = state.ensure_mpv().await;
    }

    let report = collect_current_health(&state).await;
    let _ = state.events.send(ServerEvent::DependenciesHealth(report));

    let final_state = {
        let mut guard = state.install_state.write().await;
        guard.in_progress = false;
        guard.clone()
    };
    let _ = state
        .events
        .send(ServerEvent::DependenciesInstallProgress(final_state));
}

async fn download_to_file(
    state: &AppState,
    client: &Client,
    pkg_name: &str,
    url: &str,
    dest: &Path,
) -> Result<(), InstallError> {
    update_package_progress(
        state,
        pkg_name,
        InstallPackageStatus::Downloading,
        0.0,
        None,
        None,
    )
    .await;

    let mut resp = client.get(url).send().await?.error_for_status()?;
    let total = resp.content_length().unwrap_or(0);
    let tmp_path = dest.with_extension("download.tmp");
    let mut file = tokio::fs::File::create(&tmp_path).await?;
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    let mut last_pct: f64 = -1.0;

    while let Some(chunk) = resp.chunk().await? {
        tokio::io::AsyncWriteExt::write_all(&mut file, &chunk).await?;
        downloaded += chunk.len() as u64;
        if total > 0 {
            let pct = ((downloaded as f64 / total as f64) * 100.0).min(100.0);
            if (pct - last_pct >= 2.0) || last_emit.elapsed() >= Duration::from_millis(250) {
                last_pct = pct;
                last_emit = Instant::now();
                update_package_progress(
                    state,
                    pkg_name,
                    InstallPackageStatus::Downloading,
                    pct,
                    None,
                    None,
                )
                .await;
            }
        }
    }

    tokio::io::AsyncWriteExt::flush(&mut file).await?;
    drop(file);
    if dest.exists() {
        let _ = tokio::fs::remove_file(dest).await;
    }
    tokio::fs::rename(&tmp_path, dest).await?;
    Ok(())
}

#[cfg(unix)]
fn set_executable(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = fs::metadata(path)?.permissions();
    perms.set_mode(0o755);
    fs::set_permissions(path, perms)
}

#[cfg(not(unix))]
fn set_executable(_path: &Path) -> io::Result<()> {
    Ok(())
}

async fn install_yt_dlp(
    state: &AppState,
    client: &Client,
    bin_dir: &Path,
) -> Result<(), InstallError> {
    #[cfg(windows)]
    let (url, filename) = (
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
        "yt-dlp.exe",
    );
    #[cfg(target_os = "macos")]
    let (url, filename) = (
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos",
        "yt-dlp",
    );
    #[cfg(all(not(any(windows, target_os = "macos")), target_arch = "aarch64"))]
    let (url, filename) = (
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64",
        "yt-dlp",
    );
    #[cfg(all(not(any(windows, target_os = "macos")), not(target_arch = "aarch64")))]
    let (url, filename) = (
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux",
        "yt-dlp",
    );

    let dest = bin_dir.join(filename);
    download_to_file(state, client, "yt-dlp", url, &dest).await?;
    set_executable(&dest)?;
    Ok(())
}

async fn install_ffmpeg(
    state: &AppState,
    client: &Client,
    bin_dir: &Path,
) -> Result<(), InstallError> {
    #[cfg(windows)]
    {
        let url =
            "https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip";
        let archive_path = bin_dir.join("ffmpeg-win64.zip");
        download_to_file(state, client, "ffmpeg", url, &archive_path).await?;

        update_package_progress(
            state,
            "ffmpeg",
            InstallPackageStatus::Extracting,
            100.0,
            None,
            None,
        )
        .await;

        let dest_exe = bin_dir.join("ffmpeg.exe");
        let archive_clone = archive_path.clone();
        let dest_clone = dest_exe.clone();
        tokio::task::spawn_blocking(move || {
            extract_zip_binary(&archive_clone, "ffmpeg.exe", &dest_clone)
        })
        .await
        .map_err(|e| InstallError::Extract(e.to_string()))??;
        let _ = tokio::fs::remove_file(&archive_path).await;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let url = "https://evermeet.cx/ffmpeg/getrelease/zip";
        let archive_path = bin_dir.join("ffmpeg-macos.zip");
        download_to_file(state, client, "ffmpeg", url, &archive_path).await?;

        update_package_progress(
            state,
            "ffmpeg",
            InstallPackageStatus::Extracting,
            100.0,
            None,
            None,
        )
        .await;

        let dest_bin = bin_dir.join("ffmpeg");
        let archive_clone = archive_path.clone();
        let dest_clone = dest_bin.clone();
        tokio::task::spawn_blocking(move || {
            extract_zip_binary(&archive_clone, "ffmpeg", &dest_clone)
        })
        .await
        .map_err(|e| InstallError::Extract(e.to_string()))??;
        set_executable(&dest_bin)?;
        let _ = tokio::fs::remove_file(&archive_path).await;
        Ok(())
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        #[cfg(target_arch = "aarch64")]
        let (url, archive_name) = (
            "https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-linuxarm64-gpl.tar.xz",
            "ffmpeg-linuxarm64.tar.xz",
        );
        #[cfg(not(target_arch = "aarch64"))]
        let (url, archive_name) = (
            "https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-linux64-gpl.tar.xz",
            "ffmpeg-linux64.tar.xz",
        );
        let archive_path = bin_dir.join(archive_name);
        download_to_file(state, client, "ffmpeg", url, &archive_path).await?;

        update_package_progress(
            state,
            "ffmpeg",
            InstallPackageStatus::Extracting,
            100.0,
            None,
            None,
        )
        .await;

        let dest_bin = bin_dir.join("ffmpeg");
        let archive_clone = archive_path.clone();
        let dest_clone = dest_bin.clone();
        tokio::task::spawn_blocking(move || {
            extract_tar_xz_binary(&archive_clone, "ffmpeg", &dest_clone)
        })
        .await
        .map_err(|e| InstallError::Extract(e.to_string()))??;
        set_executable(&dest_bin)?;
        let _ = tokio::fs::remove_file(&archive_path).await;
        Ok(())
    }
}

async fn install_mpv(
    state: &AppState,
    client: &Client,
    bin_dir: &Path,
) -> Result<(), InstallError> {
    #[cfg(windows)]
    {
        let release_url =
            "https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest";
        let release_json: Value = client
            .get(release_url)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;

        let asset_url = release_json
            .get("assets")
            .and_then(|v| v.as_array())
            .and_then(|assets| {
                assets.iter().find_map(|asset| {
                    let name = asset.get("name")?.as_str()?;
                    if name.starts_with("mpv-x86_64-")
                        && name.ends_with(".7z")
                        && !name.contains("-dev-")
                    {
                        asset
                            .get("browser_download_url")
                            .and_then(|u| u.as_str())
                            .map(ToString::to_string)
                    } else {
                        None
                    }
                })
            })
            .ok_or_else(|| {
                InstallError::Source(
                    "could not locate mpv-x86_64 .7z asset in latest release".into(),
                )
            })?;

        let archive_path = bin_dir.join("mpv-win64.7z");
        download_to_file(state, client, "mpv", &asset_url, &archive_path).await?;

        update_package_progress(
            state,
            "mpv",
            InstallPackageStatus::Extracting,
            100.0,
            None,
            None,
        )
        .await;

        let extract_dir = bin_dir.join("mpv-extract-tmp");
        let archive_clone = archive_path.clone();
        let extract_clone = extract_dir.clone();
        let bin_clone = bin_dir.to_path_buf();
        tokio::task::spawn_blocking(move || -> Result<(), InstallError> {
            if extract_clone.exists() {
                let _ = fs::remove_dir_all(&extract_clone);
            }
            fs::create_dir_all(&extract_clone)?;
            sevenz_rust::decompress_file(&archive_clone, &extract_clone)
                .map_err(|e| InstallError::Extract(e.to_string()))?;

            let mpv_exe = find_file_recursive(&extract_clone, "mpv.exe").ok_or_else(|| {
                InstallError::Extract("mpv.exe not found inside downloaded archive".into())
            })?;
            let mpv_parent = mpv_exe.parent().unwrap_or(&extract_clone);
            let target_exe = bin_clone.join("mpv.exe");
            if target_exe.exists() {
                let _ = fs::remove_file(&target_exe);
            }
            fs::copy(&mpv_exe, &target_exe)?;

            // Copy any accompanying DLLs if present alongside mpv.exe
            if let Ok(entries) = fs::read_dir(mpv_parent) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_file()
                        && path
                            .extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.eq_ignore_ascii_case("dll"))
                            .unwrap_or(false)
                    {
                        if let Some(fname) = path.file_name() {
                            let _ = fs::copy(&path, bin_clone.join(fname));
                        }
                    }
                }
            }

            let _ = fs::remove_dir_all(&extract_clone);
            Ok(())
        })
        .await
        .map_err(|e| InstallError::Extract(e.to_string()))??;

        let _ = tokio::fs::remove_file(&archive_path).await;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let url = "https://laboratory.stolendata.net/~djinn/mpv_osx/mpv-latest.tar.gz";
        let archive_path = bin_dir.join("mpv-macos.tar.gz");
        download_to_file(state, client, "mpv", url, &archive_path).await?;

        update_package_progress(
            state,
            "mpv",
            InstallPackageStatus::Extracting,
            100.0,
            None,
            None,
        )
        .await;

        let archive_clone = archive_path.clone();
        let bin_clone = bin_dir.to_path_buf();
        tokio::task::spawn_blocking(move || -> Result<(), InstallError> {
            let file = File::open(&archive_clone)?;
            let gz = flate2::read::GzDecoder::new(file);
            let mut tar = tar::Archive::new(gz);
            tar.unpack(&bin_clone)
                .map_err(|e| InstallError::Extract(e.to_string()))?;
            let mpv_bin = bin_clone.join("mpv.app/Contents/MacOS/mpv");
            if !mpv_bin.is_file() {
                return Err(InstallError::Extract(
                    "mpv.app/Contents/MacOS/mpv not found in archive".into(),
                ));
            }
            set_executable(&mpv_bin)?;
            Ok(())
        })
        .await
        .map_err(|e| InstallError::Extract(e.to_string()))??;

        let _ = tokio::fs::remove_file(&archive_path).await;
        Ok(())
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (client, bin_dir);
        update_package_progress(
            state,
            "mpv",
            InstallPackageStatus::Downloading,
            50.0,
            Some("Using system package manager".into()),
            None,
        )
        .await;

        let candidates: &[(&str, &[&str], &str)] = &[
            (
                "apt-get",
                &["install", "-y", "mpv"],
                "sudo apt install -y mpv",
            ),
            ("dnf", &["install", "-y", "mpv"], "sudo dnf install -y mpv"),
            (
                "pacman",
                &["-S", "--noconfirm", "mpv"],
                "sudo pacman -S mpv",
            ),
        ];

        for (mgr, args, manual_cmd) in candidates {
            let has_mgr = tokio::process::Command::new("which")
                .arg(mgr)
                .output()
                .await
                .map(|o| o.status.success())
                .unwrap_or(false);
            if !has_mgr {
                continue;
            }

            let mut cmd = tokio::process::Command::new("pkexec");
            cmd.arg(mgr).args(*args);
            match cmd.output().await {
                Ok(out) if out.status.success() => return Ok(()),
                Ok(out) => {
                    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    return Err(InstallError::Source(format!(
                        "Please run `{manual_cmd}` in a terminal ({stderr})"
                    )));
                }
                Err(_) => {
                    return Err(InstallError::Source(format!(
                        "Please run `{manual_cmd}` in a terminal to install mpv"
                    )));
                }
            }
        }

        Err(InstallError::Source(
            "Install mpv with your distribution package manager (e.g. `sudo apt install -y mpv`)"
                .into(),
        ))
    }
}

#[cfg(any(windows, target_os = "macos"))]
fn extract_zip_binary(
    archive_path: &Path,
    binary_filename: &str,
    dest: &Path,
) -> Result<(), InstallError> {
    let file = File::open(archive_path)?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| InstallError::Extract(e.to_string()))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| InstallError::Extract(e.to_string()))?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name();
        let file_name = Path::new(name)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("");
        if file_name == binary_filename {
            let mut out = File::create(dest)?;
            io::copy(&mut entry, &mut out)?;
            return Ok(());
        }
    }

    Err(InstallError::Extract(format!(
        "{binary_filename} not found inside zip archive"
    )))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn extract_tar_xz_binary(
    archive_path: &Path,
    binary_filename: &str,
    dest: &Path,
) -> Result<(), InstallError> {
    let file = File::open(archive_path)?;
    let xz = xz2::read::XzDecoder::new(file);
    let mut archive = tar::Archive::new(xz);
    let entries = archive
        .entries()
        .map_err(|e| InstallError::Extract(e.to_string()))?;

    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| InstallError::Extract(e.to_string()))?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let path = entry
            .path()
            .map_err(|e| InstallError::Extract(e.to_string()))?;
        let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if file_name == binary_filename {
            let mut out = File::create(dest)?;
            io::copy(&mut entry, &mut out)?;
            return Ok(());
        }
    }

    Err(InstallError::Extract(format!(
        "{binary_filename} not found inside tar.xz archive"
    )))
}

#[cfg(windows)]
fn find_file_recursive(root: &Path, target_name: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if path
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.eq_ignore_ascii_case(target_name))
                .unwrap_or(false)
            {
                return Some(path);
            }
        } else if path.is_dir() {
            if let Some(found) = find_file_recursive(&path, target_name) {
                return Some(found);
            }
        }
    }
    None
}

// Keep `Read` imported cleanly for future/platform variants.
#[allow(dead_code)]
fn _ensure_read_trait<R: Read>(_r: R) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::BinaryHealth;

    #[test]
    fn missing_packages_detects_missing_and_missing_rubberband() {
        let report = HealthReport {
            mpv: BinaryHealth {
                name: "mpv".into(),
                available: true,
                version: Some("0.38.0".into()),
                detail: None,
            },
            rubberband_supported: false,
            yt_dlp: BinaryHealth {
                name: "yt-dlp".into(),
                available: false,
                version: None,
                detail: Some("not found".into()),
            },
            ffmpeg: BinaryHealth {
                name: "ffmpeg".into(),
                available: true,
                version: Some("7.0".into()),
                detail: None,
            },
            lan_urls: vec![],
        };

        assert_eq!(
            missing_packages_from_health(&report),
            vec!["mpv".to_string(), "yt-dlp".to_string()]
        );
    }

    #[test]
    fn missing_packages_returns_empty_when_all_ready() {
        let report = HealthReport {
            mpv: BinaryHealth {
                name: "mpv".into(),
                available: true,
                version: Some("0.38.0".into()),
                detail: None,
            },
            rubberband_supported: true,
            yt_dlp: BinaryHealth {
                name: "yt-dlp".into(),
                available: true,
                version: Some("2025.01".into()),
                detail: None,
            },
            ffmpeg: BinaryHealth {
                name: "ffmpeg".into(),
                available: true,
                version: Some("7.0".into()),
                detail: None,
            },
            lan_urls: vec![],
        };

        assert!(missing_packages_from_health(&report).is_empty());
    }
}
