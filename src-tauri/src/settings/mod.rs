pub mod installer;

use std::net::UdpSocket;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BinaryHealth {
    pub name: String,
    pub available: bool,
    pub version: Option<String>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HealthReport {
    pub mpv: BinaryHealth,
    pub rubberband_supported: bool,
    pub yt_dlp: BinaryHealth,
    pub ffmpeg: BinaryHealth,
    pub lan_urls: Vec<String>,
}

/// Returns the default media directory for downloaded karaoke videos.
pub fn default_media_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("media")
}

/// Returns the app-managed binary directory (`<app_data_dir>/bin`).
pub fn bin_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("bin")
}

/// Returns the expected path of an app-managed binary if it has been installed into `bin_dir`.
pub fn managed_binary_path(app_data_dir: &Path, name: &str) -> Option<PathBuf> {
    let dir = bin_dir(app_data_dir);
    let candidates: Vec<PathBuf> = match name {
        "mpv" => {
            #[cfg(windows)]
            {
                vec![dir.join("mpv.exe")]
            }
            #[cfg(target_os = "macos")]
            {
                vec![dir.join("mpv.app/Contents/MacOS/mpv"), dir.join("mpv")]
            }
            #[cfg(not(any(windows, target_os = "macos")))]
            {
                vec![dir.join("mpv")]
            }
        }
        "yt-dlp" => {
            #[cfg(windows)]
            {
                vec![dir.join("yt-dlp.exe")]
            }
            #[cfg(not(windows))]
            {
                vec![dir.join("yt-dlp")]
            }
        }
        "ffmpeg" => {
            #[cfg(windows)]
            {
                vec![dir.join("ffmpeg.exe")]
            }
            #[cfg(not(windows))]
            {
                vec![dir.join("ffmpeg")]
            }
        }
        _ => Vec::new(),
    };

    candidates.into_iter().find(|p| p.is_file())
}

/// Resolves the executable path for a dependency:
/// 1. Explicit user-configured path (if non-empty)
/// 2. App-managed binary in `<app_data_dir>/bin`
/// 3. Bare command name on `PATH`
pub fn resolve_binary(app_data_dir: &Path, configured: Option<&str>, name: &str) -> String {
    if let Some(val) = configured {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Some(managed) = managed_binary_path(app_data_dir, name) {
        return managed.to_string_lossy().to_string();
    }
    name.to_string()
}

/// Configures a `tokio::process::Command` to suppress console windows on Windows.
pub fn apply_no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

async fn probe_binary(bin: &str, args: &[&str], name: &str) -> BinaryHealth {
    let mut cmd = Command::new(bin);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    match cmd.output().await {
        Ok(output) if output.status.success() => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let first_line = stdout.lines().next().unwrap_or("").trim().to_string();
            BinaryHealth {
                name: name.to_string(),
                available: true,
                version: if first_line.is_empty() {
                    None
                } else {
                    Some(first_line)
                },
                detail: None,
            }
        }
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            BinaryHealth {
                name: name.to_string(),
                available: false,
                version: None,
                detail: Some(if stderr.is_empty() {
                    format!("exited with {}", output.status)
                } else {
                    stderr
                }),
            }
        }
        Err(err) => BinaryHealth {
            name: name.to_string(),
            available: false,
            version: None,
            detail: Some(err.to_string()),
        },
    }
}

async fn check_mpv_rubberband(mpv_bin: &str) -> bool {
    let mut cmd = Command::new(mpv_bin);
    cmd.args(["--af=help"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    if let Ok(output) = cmd.output().await {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return stdout.contains("rubberband") || stderr.contains("rubberband");
    }
    false
}

/// Detects the primary non-loopback LAN IPv4 address for mobile QR code URLs.
pub fn detect_lan_urls(port: u16) -> Vec<String> {
    let mut urls = Vec::new();
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                let ip = addr.ip();
                if !ip.is_loopback() {
                    urls.push(format!("http://{ip}:{port}"));
                }
            }
        }
    }
    if urls.is_empty() {
        urls.push(format!("http://127.0.0.1:{port}"));
    }
    urls
}

pub async fn collect_health_report(
    mpv_bin: &str,
    ytdlp_bin: &str,
    ffmpeg_bin: &str,
    port: u16,
) -> HealthReport {
    let (mpv, yt_dlp, ffmpeg, rubberband_supported) = tokio::join!(
        probe_binary(mpv_bin, &["--version"], "mpv"),
        probe_binary(ytdlp_bin, &["--version"], "yt-dlp"),
        probe_binary(ffmpeg_bin, &["-version"], "ffmpeg"),
        check_mpv_rubberband(mpv_bin),
    );
    HealthReport {
        mpv,
        rubberband_supported,
        yt_dlp,
        ffmpeg,
        lan_urls: detect_lan_urls(port),
    }
}
