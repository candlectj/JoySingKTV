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
pub fn default_media_dir(base_dir: &Path) -> PathBuf {
    base_dir.join("media")
}

/// Resolves the effective media directory: configured path if non-empty, otherwise `default_media_dir(base_dir)`.
pub fn resolve_media_dir(base_dir: &Path, configured: Option<&str>) -> PathBuf {
    if let Some(val) = configured {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    default_media_dir(base_dir)
}

/// Resolves a song's stored `file_path` (relative to `media_dir` or legacy absolute) into an actual `PathBuf`.
pub fn resolve_song_file_path(media_dir: &Path, stored_path: &str) -> PathBuf {
    let path = Path::new(stored_path);
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        media_dir.join(path)
    }
}

pub const DB_FILE_NAME: &str = "project-ktv.db";
const BOOTSTRAP_CONFIG_NAME: &str = "config.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct BootstrapConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub db_dir: Option<String>,
}

/// Resolves the directory containing the executable, unwrapping macOS `.app/Contents/MacOS` bundles.
fn executable_host_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.to_path_buf();
    #[cfg(target_os = "macos")]
    {
        if dir.file_name().and_then(|n| n.to_str()) == Some("MacOS") {
            if let Some(contents) = dir.parent() {
                if contents.file_name().and_then(|n| n.to_str()) == Some("Contents") {
                    if let Some(app_bundle) = contents.parent() {
                        if app_bundle.extension().and_then(|e| e.to_str()) == Some("app") {
                            if let Some(parent) = app_bundle.parent() {
                                return Some(parent.to_path_buf());
                            }
                        }
                    }
                }
            }
        }
    }
    Some(dir)
}

/// Probes whether `dir` is writable by creating and removing a small temporary file.
pub fn is_dir_writable(dir: &Path) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(format!(".joysing-write-test-{}", std::process::id()));
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// Resolves the portable base directory for `config.json`, default DB, and default media.
/// In debug builds (`cargo tauri dev`), uses `app_data_dir` so `cargo clean` never wipes dev data.
/// In release builds, defaults to the executable's directory, falling back to `app_data_dir` if not writable.
pub fn resolve_portable_base_dir(app_data_dir: &Path) -> PathBuf {
    if cfg!(debug_assertions) {
        return app_data_dir.to_path_buf();
    }
    if let Some(exe_dir) = executable_host_dir() {
        if is_dir_writable(&exe_dir) {
            return exe_dir;
        }
    }
    app_data_dir.to_path_buf()
}

pub fn bootstrap_config_path(base_dir: &Path) -> PathBuf {
    base_dir.join(BOOTSTRAP_CONFIG_NAME)
}

pub fn load_bootstrap_config(base_dir: &Path) -> BootstrapConfig {
    let path = bootstrap_config_path(base_dir);
    let Ok(bytes) = std::fs::read(&path) else {
        return BootstrapConfig::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

/// Atomically writes `config.json` via a temp file + rename.
pub fn save_bootstrap_config(base_dir: &Path, cfg: &BootstrapConfig) -> std::io::Result<()> {
    std::fs::create_dir_all(base_dir)?;
    let target = bootstrap_config_path(base_dir);
    let tmp = base_dir.join(format!("{BOOTSTRAP_CONFIG_NAME}.tmp"));
    let data = serde_json::to_vec_pretty(cfg)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    std::fs::write(&tmp, data)?;
    std::fs::rename(&tmp, &target)?;
    Ok(())
}

pub fn resolve_db_dir(base_dir: &Path, cfg: &BootstrapConfig) -> PathBuf {
    if let Some(custom) = cfg.db_dir.as_deref() {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    base_dir.to_path_buf()
}

pub fn db_file_path(db_dir: &Path) -> PathBuf {
    db_dir.join(DB_FILE_NAME)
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

/// Extracts a concise version token from a binary's `--version` first line while preserving
/// the full line in `BinaryHealth::detail`.
pub fn extract_short_version(name: &str, raw_line: &str) -> String {
    let trimmed = raw_line.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    match name {
        "mpv" => {
            // e.g. "mpv v0.42.0-38-gbcde6b93c Copyright © 2000-2026 mpv/MPlayer/mplayer2 projects"
            let token = trimmed
                .strip_prefix("mpv ")
                .unwrap_or(trimmed)
                .split_whitespace()
                .next()
                .unwrap_or(trimmed);
            // Strip git commit suffix like "-38-gbcde6b93c" when present after semver
            if let Some(idx) = token.find("-g") {
                let prefix = &token[..idx];
                if let Some(dash) = prefix.rfind('-') {
                    if prefix[dash + 1..].chars().all(|c| c.is_ascii_digit()) {
                        return prefix[..dash].to_string();
                    }
                }
            }
            token.to_string()
        }
        "ffmpeg" => {
            // e.g. "ffmpeg version N-129308-g17de9f8597-20261126 Copyright (c)..."
            // or "ffmpeg version 7.1.1 Copyright (c)..."
            let token = trimmed
                .strip_prefix("ffmpeg version ")
                .unwrap_or(trimmed)
                .split_whitespace()
                .next()
                .unwrap_or(trimmed);
            if let Some(rest) = token.strip_prefix("N-") {
                if let Some((build_num, _)) = rest.split_once('-') {
                    return format!("N-{build_num}");
                }
            }
            token.to_string()
        }
        _ => trimmed
            .split_whitespace()
            .next()
            .unwrap_or(trimmed)
            .to_string(),
    }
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
            let short = extract_short_version(name, &first_line);
            BinaryHealth {
                name: name.to_string(),
                available: true,
                version: if short.is_empty() { None } else { Some(short) },
                detail: if first_line.is_empty() {
                    None
                } else {
                    Some(first_line)
                },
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
    detect_lan_urls_with_scheme(port, false)
}

pub fn lan_https_port(http_port: u16) -> u16 {
    http_port.checked_add(1).unwrap_or(8443)
}

pub fn detect_lan_urls_with_scheme(port: u16, https: bool) -> Vec<String> {
    let scheme = if https { "https" } else { "http" };
    let effective_port = if https { lan_https_port(port) } else { port };
    let mut urls = Vec::new();
    let probe_targets = [
        "8.8.8.8:80",
        "192.168.1.1:80",
        "10.0.0.1:80",
        "172.16.0.1:80",
        "224.0.0.251:5353",
    ];
    for target in probe_targets {
        if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
            if socket.connect(target).is_ok() {
                if let Ok(addr) = socket.local_addr() {
                    let ip = addr.ip();
                    if ip.is_ipv4() && !ip.is_loopback() && !ip.is_unspecified() {
                        let url = format!("{scheme}://{ip}:{effective_port}");
                        if !urls.contains(&url) {
                            urls.push(url);
                        }
                        break;
                    }
                }
            }
        }
    }
    if urls.is_empty() {
        urls.push(format!("{scheme}://127.0.0.1:{effective_port}"));
    }
    urls
}

/// Ensures a persistent self-signed TLS certificate/key pair exists in `app_data_dir` for LAN HTTPS.
pub fn ensure_lan_tls_cert(app_data_dir: &Path) -> Result<(PathBuf, PathBuf), std::io::Error> {
    let cert_path = app_data_dir.join("lan-cert.pem");
    let key_path = app_data_dir.join("lan-key.pem");
    if cert_path.exists() && key_path.exists() {
        return Ok((cert_path, key_path));
    }

    std::fs::create_dir_all(app_data_dir)?;
    let mut sans = vec!["localhost".to_string(), "127.0.0.1".to_string()];
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                let ip = addr.ip();
                if !ip.is_loopback() {
                    sans.push(ip.to_string());
                }
            }
        }
    }

    let certified = rcgen::generate_simple_self_signed(sans)
        .map_err(|e| std::io::Error::other(e.to_string()))?;
    std::fs::write(&cert_path, certified.cert.pem())?;
    std::fs::write(&key_path, certified.key_pair.serialize_pem())?;
    Ok((cert_path, key_path))
}

pub async fn collect_health_report(
    mpv_bin: &str,
    ytdlp_bin: &str,
    ffmpeg_bin: &str,
    port: u16,
    https: bool,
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
        lan_urls: detect_lan_urls_with_scheme(port, https),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bootstrap_config_roundtrip_and_default() {
        let dir = std::env::temp_dir().join(format!("joysing-cfg-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);

        assert_eq!(load_bootstrap_config(&dir), BootstrapConfig::default());

        let cfg = BootstrapConfig {
            db_dir: Some("D:\\KTV\\db".to_string()),
        };
        save_bootstrap_config(&dir, &cfg).unwrap();
        assert_eq!(load_bootstrap_config(&dir), cfg);
        assert_eq!(resolve_db_dir(&dir, &cfg), PathBuf::from("D:\\KTV\\db"));

        let default_cfg = BootstrapConfig { db_dir: None };
        assert_eq!(resolve_db_dir(&dir, &default_cfg), dir);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_relative_and_absolute_song_paths() {
        let media = PathBuf::from("D:\\JoySing\\media");
        assert_eq!(
            resolve_song_file_path(&media, "abc-123.mp4"),
            media.join("abc-123.mp4")
        );

        #[cfg(windows)]
        let abs = "C:\\OldMedia\\abc-123.mp4";
        #[cfg(not(windows))]
        let abs = "/tmp/OldMedia/abc-123.mp4";

        assert_eq!(resolve_song_file_path(&media, abs), PathBuf::from(abs));
    }

    #[test]
    fn extracts_concise_binary_versions() {
        assert_eq!(
            extract_short_version(
                "mpv",
                "mpv v0.42.0-38-gbcde6b93c Copyright © 2000-2026 mpv/MPlayer/mplayer2 projects"
            ),
            "v0.42.0"
        );
        assert_eq!(
            extract_short_version(
                "ffmpeg",
                "ffmpeg version N-129308-g17de9f8597-20261126 Copyright (c) 2000-2026"
            ),
            "N-129308"
        );
        assert_eq!(
            extract_short_version("ffmpeg", "ffmpeg version 7.1.1 Copyright (c)"),
            "7.1.1"
        );
        assert_eq!(extract_short_version("yt-dlp", "2026.11.23"), "2026.11.23");
    }
}
