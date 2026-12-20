use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Utc;
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tar::Archive;
use tokio::sync::Mutex;
use tracing::{error, info, warn};

use crate::state::AppState;

pub const DEFAULT_RELEASE_REPO: &str = "candlectj/JoySingKTV";
pub const RESTART_EXIT_CODE: i32 = 42;
const CHECK_CACHE_TTL: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum HeadlessUpdatePhase {
    #[default]
    Idle,
    Checking,
    Available,
    UpToDate,
    Downloading,
    Verifying,
    Installing,
    Restarting,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PendingReleaseAsset {
    pub version: String,
    pub tag_name: String,
    pub asset_name: String,
    pub tarball_url: String,
    pub sha256_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SelfUpdateState {
    pub supported: bool,
    pub enabled: bool,
    pub writable: bool,
    pub repo: String,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_notes: Option<String>,
    pub published_at: Option<String>,
    pub asset_name: Option<String>,
    pub status: HeadlessUpdatePhase,
    pub progress_percent: u8,
    pub error: Option<String>,
    pub checked_at: Option<String>,
    pub backup_exists: bool,
    #[serde(skip)]
    pub pending_asset: Option<PendingReleaseAsset>,
    #[serde(skip)]
    pub last_check_instant: Option<Instant>,
}

impl Default for SelfUpdateState {
    fn default() -> Self {
        Self {
            supported: false,
            enabled: false,
            writable: false,
            repo: DEFAULT_RELEASE_REPO.to_string(),
            current_version: env!("CARGO_PKG_VERSION").to_string(),
            latest_version: None,
            release_notes: None,
            published_at: None,
            asset_name: None,
            status: HeadlessUpdatePhase::Idle,
            progress_percent: 0,
            error: None,
            checked_at: None,
            backup_exists: false,
            pending_asset: None,
            last_check_instant: None,
        }
    }
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

/// Returns the release architecture slug used in `release.yml`.
pub fn current_arch_slug() -> Option<&'static str> {
    match std::env::consts::ARCH {
        "x86_64" => Some("x86_64"),
        "aarch64" => Some("aarch64"),
        _ => None,
    }
}

/// Returns the expected tarball filename for the current Linux architecture.
pub fn expected_asset_name() -> Option<String> {
    let arch = current_arch_slug()?;
    Some(format!("joysing-headless-linux-{arch}.tar.gz"))
}

/// Resolves the backup path alongside the running binary.
pub fn backup_path_for(exe_path: &Path) -> PathBuf {
    let mut name = exe_path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_else(|| "joysing-headless".into());
    name.push(".bak");
    exe_path.with_file_name(name)
}

/// Checks whether the directory containing the current executable is writable.
pub fn is_exe_dir_writable(exe_path: &Path) -> bool {
    exe_path
        .parent()
        .map(crate::settings::is_dir_writable)
        .unwrap_or(false)
}

/// Parses a semver-like string (with optional leading `v`) into `(major, minor, patch)`.
pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

/// Returns `true` if `candidate` is strictly newer than `current`.
pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(c), Some(n)) => n > c,
        _ => false,
    }
}

/// Parses the first 64-char hex SHA-256 digest from a `.sha256` checksum file.
pub fn parse_sha256_file(contents: &str) -> Option<String> {
    let first_token = contents.split_whitespace().next()?;
    let lower = first_token.trim().to_ascii_lowercase();
    if lower.len() == 64 && lower.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(lower)
    } else {
        None
    }
}

/// Computes the lowercase hex SHA-256 digest for `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

/// Extracts the `joysing-headless` binary from a `.tar.gz` release archive file into `dest`.
pub fn extract_headless_binary_from_file(tarball_path: &Path, dest: &Path) -> Result<(), String> {
    let file = std::fs::File::open(tarball_path)
        .map_err(|e| format!("Failed to open release tarball: {e}"))?;
    let decoder = GzDecoder::new(std::io::BufReader::new(file));
    let mut archive = Archive::new(decoder);
    let entries = archive
        .entries()
        .map_err(|e| format!("Failed to read release tarball: {e}"))?;

    for entry in entries {
        let mut entry = entry.map_err(|e| format!("Failed to read tarball entry: {e}"))?;
        let path = entry
            .path()
            .map_err(|e| format!("Invalid path in tarball: {e}"))?;
        let is_bin = path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n == "joysing-headless")
            .unwrap_or(false);
        if is_bin {
            let mut out = std::fs::File::create(dest)
                .map_err(|e| format!("Failed to create staging binary: {e}"))?;
            std::io::copy(&mut entry, &mut out)
                .map_err(|e| format!("Failed to extract binary from tarball: {e}"))?;
            out.sync_all()
                .map_err(|e| format!("Failed to flush staging binary: {e}"))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let perms = std::fs::Permissions::from_mode(0o755);
                std::fs::set_permissions(dest, perms)
                    .map_err(|e| format!("Failed to chmod staging binary: {e}"))?;
            }
            return Ok(());
        }
    }

    Err("Release archive does not contain joysing-headless binary".to_string())
}

fn build_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: std::sync::OnceLock<Result<reqwest::Client, String>> =
        std::sync::OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(format!("joysing-headless/{}", env!("CARGO_PKG_VERSION")))
                .timeout(Duration::from_secs(120))
                .build()
                .map_err(|e| format!("Failed to build HTTP client: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// Initializes a `SelfUpdateState` snapshot from runtime capabilities and executable permissions.
pub async fn build_initial_state(state: &AppState) -> SelfUpdateState {
    let caps = state.runtime_capabilities().await;
    let cfg = state.headless_config.read().await.clone();
    let repo = cfg
        .release_repo
        .filter(|r| !r.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_RELEASE_REPO.to_string());
    let supported = caps.headless && cfg!(target_os = "linux") && current_arch_slug().is_some();
    let (writable, backup_exists) = match std::env::current_exe() {
        Ok(exe) => (
            supported && is_exe_dir_writable(&exe),
            backup_path_for(&exe).exists(),
        ),
        Err(_) => (false, false),
    };

    SelfUpdateState {
        supported,
        enabled: caps.allow_self_update,
        writable,
        repo,
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        latest_version: None,
        release_notes: None,
        published_at: None,
        asset_name: expected_asset_name(),
        status: HeadlessUpdatePhase::Idle,
        progress_percent: 0,
        error: None,
        checked_at: None,
        backup_exists,
        pending_asset: None,
        last_check_instant: None,
    }
}

/// Returns the current update status snapshot, refreshing metadata flags.
pub async fn get_status(state: &AppState) -> SelfUpdateState {
    let mut snap = state.updater.read().await.clone();
    let caps = state.runtime_capabilities().await;
    let cfg = state.headless_config.read().await.clone();
    snap.repo = cfg
        .release_repo
        .filter(|r| !r.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_RELEASE_REPO.to_string());
    snap.supported = caps.headless && cfg!(target_os = "linux") && current_arch_slug().is_some();
    snap.enabled = caps.allow_self_update;
    snap.current_version = env!("CARGO_PKG_VERSION").to_string();
    if let Ok(exe) = std::env::current_exe() {
        snap.writable = snap.supported && is_exe_dir_writable(&exe);
        snap.backup_exists = backup_path_for(&exe).exists();
    } else {
        snap.writable = false;
        snap.backup_exists = false;
    }
    snap
}

/// Checks GitHub Releases for a newer headless build.
/// When `force` is `false`, returns the cached result if checked within the last 15 minutes.
pub async fn check_for_update(state: &AppState, force: bool) -> Result<SelfUpdateState, String> {
    let current = get_status(state).await;
    if !current.supported {
        return Ok(current);
    }

    if matches!(
        current.status,
        HeadlessUpdatePhase::Downloading
            | HeadlessUpdatePhase::Verifying
            | HeadlessUpdatePhase::Installing
            | HeadlessUpdatePhase::Restarting
    ) {
        return Ok(current);
    }

    if !force {
        if let Some(last) = current.last_check_instant {
            if last.elapsed() < CHECK_CACHE_TTL
                && matches!(
                    current.status,
                    HeadlessUpdatePhase::Available | HeadlessUpdatePhase::UpToDate
                )
            {
                return Ok(current);
            }
        }
    }

    let asset_name = expected_asset_name()
        .ok_or_else(|| format!("Unsupported architecture: {}", std::env::consts::ARCH))?;
    let sha_name = format!("{asset_name}.sha256");

    {
        let mut guard = state.updater.write().await;
        guard.status = HeadlessUpdatePhase::Checking;
        guard.error = None;
        guard.repo = current.repo.clone();
        guard.supported = current.supported;
        guard.enabled = current.enabled;
        guard.writable = current.writable;
        guard.asset_name = Some(asset_name.clone());
    }

    let client = build_http_client()?;
    let url = format!("https://api.github.com/repos/{}/releases/latest", current.repo);

    let resp = match client.get(&url).send().await {
        Ok(r) => r,
        Err(e) => {
            let msg = format!("Failed to reach GitHub Releases: {e}");
            let mut guard = state.updater.write().await;
            guard.status = HeadlessUpdatePhase::Error;
            guard.error = Some(msg.clone());
            guard.checked_at = Some(Utc::now().to_rfc3339());
            guard.last_check_instant = Some(Instant::now());
            return Err(msg);
        }
    };

    if !resp.status().is_success() {
        let msg = format!("GitHub Releases returned HTTP {}", resp.status());
        let mut guard = state.updater.write().await;
        guard.status = HeadlessUpdatePhase::Error;
        guard.error = Some(msg.clone());
        guard.checked_at = Some(Utc::now().to_rfc3339());
        guard.last_check_instant = Some(Instant::now());
        return Err(msg);
    }

    let release: GithubRelease = match resp.json().await {
        Ok(r) => r,
        Err(e) => {
            let msg = format!("Failed to parse release metadata: {e}");
            let mut guard = state.updater.write().await;
            guard.status = HeadlessUpdatePhase::Error;
            guard.error = Some(msg.clone());
            guard.checked_at = Some(Utc::now().to_rfc3339());
            guard.last_check_instant = Some(Instant::now());
            return Err(msg);
        }
    };

    if release.draft || release.prerelease {
        let mut guard = state.updater.write().await;
        guard.status = HeadlessUpdatePhase::UpToDate;
        guard.latest_version = Some(env!("CARGO_PKG_VERSION").to_string());
        guard.pending_asset = None;
        guard.checked_at = Some(Utc::now().to_rfc3339());
        guard.last_check_instant = Some(Instant::now());
        return Ok(guard.clone());
    }

    let latest_version = release.tag_name.trim_start_matches(['v', 'V']).to_string();
    let is_newer = is_newer_version(env!("CARGO_PKG_VERSION"), &latest_version);

    let mut guard = state.updater.write().await;
    guard.current_version = env!("CARGO_PKG_VERSION").to_string();
    guard.latest_version = Some(latest_version.clone());
    guard.release_notes = release.body;
    guard.published_at = release.published_at;
    guard.checked_at = Some(Utc::now().to_rfc3339());
    guard.last_check_instant = Some(Instant::now());
    guard.progress_percent = 0;

    if !is_newer {
        guard.status = HeadlessUpdatePhase::UpToDate;
        guard.pending_asset = None;
        guard.error = None;
        return Ok(guard.clone());
    }

    let tarball_asset = release.assets.iter().find(|a| a.name == asset_name);
    let sha_asset = release.assets.iter().find(|a| a.name == sha_name);

    match (tarball_asset, sha_asset) {
        (Some(tar), Some(sha)) => {
            guard.status = HeadlessUpdatePhase::Available;
            guard.error = None;
            guard.pending_asset = Some(PendingReleaseAsset {
                version: latest_version,
                tag_name: release.tag_name,
                asset_name,
                tarball_url: tar.browser_download_url.clone(),
                sha256_url: sha.browser_download_url.clone(),
            });
            Ok(guard.clone())
        }
        (None, _) => {
            let msg = format!(
                "Release v{latest_version} is missing expected asset {asset_name}"
            );
            guard.status = HeadlessUpdatePhase::Error;
            guard.error = Some(msg.clone());
            guard.pending_asset = None;
            Err(msg)
        }
        (_, None) => {
            let msg = format!(
                "Release v{latest_version} is missing checksum asset {sha_name}"
            );
            guard.status = HeadlessUpdatePhase::Error;
            guard.error = Some(msg.clone());
            guard.pending_asset = None;
            Err(msg)
        }
    }
}

/// Starts the asynchronous download, SHA-256 verification, atomic binary swap, and exit-for-restart flow.
pub async fn start_apply_update(state: AppState) -> Result<SelfUpdateState, String> {
    static APPLY_LOCK: std::sync::OnceLock<Arc<Mutex<()>>> = std::sync::OnceLock::new();
    let lock = APPLY_LOCK.get_or_init(|| Arc::new(Mutex::new(()))).clone();
    let apply_guard = lock
        .try_lock_owned()
        .map_err(|_| "An update is already in progress".to_string())?;

    let status = get_status(&state).await;
    if !status.supported {
        return Err("Self-update is only supported in Linux headless mode".to_string());
    }
    if !status.enabled {
        return Err(
            "Self-update is disabled (JOYSING_ALLOW_SELF_UPDATE=false)".to_string(),
        );
    }
    if !status.writable {
        return Err(
            "Binary directory is not writable by this user; reinstall with scripts/install-headless.sh"
                .to_string(),
        );
    }
    if matches!(
        status.status,
        HeadlessUpdatePhase::Downloading
            | HeadlessUpdatePhase::Verifying
            | HeadlessUpdatePhase::Installing
            | HeadlessUpdatePhase::Restarting
    ) {
        return Ok(status);
    }

    let pending = match status.pending_asset.clone() {
        Some(p) => p,
        None => {
            let checked = check_for_update(&state, true).await?;
            checked
                .pending_asset
                .ok_or_else(|| "No newer release is available to install".to_string())?
        }
    };

    {
        let mut guard = state.updater.write().await;
        guard.status = HeadlessUpdatePhase::Downloading;
        guard.progress_percent = 5;
        guard.error = None;
    }

    let snapshot = state.updater.read().await.clone();
    let state_bg = state.clone();
    tokio::spawn(async move {
        let _apply_guard = apply_guard;
        if let Err(err) = run_apply_pipeline(&state_bg, pending).await {
            error!("Headless self-update failed: {err}");
            let mut guard = state_bg.updater.write().await;
            guard.status = HeadlessUpdatePhase::Error;
            guard.error = Some(err);
            guard.progress_percent = 0;
        }
    });

    Ok(snapshot)
}

async fn run_apply_pipeline(state: &AppState, pending: PendingReleaseAsset) -> Result<(), String> {
    let exe_path = std::env::current_exe()
        .map_err(|e| format!("Failed to locate current executable: {e}"))?;
    let exe_dir = exe_path
        .parent()
        .ok_or_else(|| "Current executable has no parent directory".to_string())?
        .to_path_buf();

    let client = build_http_client()?;

    // 1. Download SHA-256 checksum file
    info!("Downloading checksum {}", pending.sha256_url);
    let sha_text = client
        .get(&pending.sha256_url)
        .send()
        .await
        .map_err(|e| format!("Failed to download checksum file: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Checksum download HTTP error: {e}"))?
        .text()
        .await
        .map_err(|e| format!("Failed to read checksum file: {e}"))?;
    let expected_sha = parse_sha256_file(&sha_text)
        .ok_or_else(|| "Invalid SHA-256 checksum file format".to_string())?;

    {
        let mut guard = state.updater.write().await;
        guard.progress_percent = 15;
    }

    // 2. Stream release tarball to disk while hashing SHA-256
    info!("Downloading release tarball {}", pending.tarball_url);
    let mut resp = client
        .get(&pending.tarball_url)
        .send()
        .await
        .map_err(|e| format!("Failed to download release tarball: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Tarball download HTTP error: {e}"))?;

    let tarball_path = exe_dir.join(format!(".joysing-update-{}.tar.gz", uuid::Uuid::new_v4()));
    let mut tarball_file = std::fs::File::create(&tarball_path)
        .map_err(|e| format!("Failed to create temp tarball file: {e}"))?;
    let mut hasher = Sha256::new();
    let total_len = resp.content_length();
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 15;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| {
            let _ = std::fs::remove_file(&tarball_path);
            format!("Error reading release stream: {e}")
        })?
    {
        use std::io::Write;
        if let Err(e) = tarball_file.write_all(&chunk) {
            let _ = std::fs::remove_file(&tarball_path);
            return Err(format!("Failed to write temp tarball: {e}"));
        }
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;
        if let Some(total) = total_len.filter(|&t| t > 0) {
            let pct = (15u64 + ((downloaded * 60) / total).min(60)) as u8;
            if pct != last_pct {
                last_pct = pct;
                let mut guard = state.updater.write().await;
                guard.progress_percent = pct;
            }
        }
    }
    drop(tarball_file);

    // 3. Verify SHA-256
    {
        let mut guard = state.updater.write().await;
        guard.status = HeadlessUpdatePhase::Verifying;
        guard.progress_percent = 80;
    }
    let digest = hasher.finalize();
    let mut actual_sha = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut actual_sha, "{byte:02x}");
    }
    if actual_sha != expected_sha {
        let _ = std::fs::remove_file(&tarball_path);
        return Err(format!(
            "SHA-256 mismatch (expected {expected_sha}, got {actual_sha})"
        ));
    }
    info!("Verified SHA-256 for {}", pending.asset_name);

    // 4. Extract new binary into same directory for atomic rename
    {
        let mut guard = state.updater.write().await;
        guard.status = HeadlessUpdatePhase::Installing;
        guard.progress_percent = 88;
    }

    let stage_path = exe_dir.join(format!(".joysing-headless.new-{}", uuid::Uuid::new_v4()));
    let tarball_for_extract = tarball_path.clone();
    let stage_for_extract = stage_path.clone();
    let extract_res = tokio::task::spawn_blocking(move || {
        extract_headless_binary_from_file(&tarball_for_extract, &stage_for_extract)
    })
    .await;
    let _ = std::fs::remove_file(&tarball_path);
    extract_res.map_err(|e| format!("Extraction task panicked: {e}"))??;

    // 5. Shut down mpv cleanly before replacing the binary
    state.shutdown_mpv().await;

    // 6. Keep backup of previous binary and atomically swap
    let backup_path = backup_path_for(&exe_path);
    if let Err(e) = std::fs::copy(&exe_path, &backup_path) {
        warn!("Could not write backup binary {:?}: {e}", backup_path);
    }

    if let Err(e) = std::fs::rename(&stage_path, &exe_path) {
        let _ = std::fs::remove_file(&stage_path);
        return Err(format!("Failed to replace binary {:?}: {e}", exe_path));
    }

    {
        let mut guard = state.updater.write().await;
        guard.status = HeadlessUpdatePhase::Restarting;
        guard.progress_percent = 100;
        guard.backup_exists = backup_path.exists();
    }

    info!(
        "Successfully installed JoySing v{}; exiting with code {} for systemd restart",
        pending.version, RESTART_EXIT_CODE
    );
    tokio::time::sleep(Duration::from_millis(600)).await;
    std::process::exit(RESTART_EXIT_CODE);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_v_prefix() {
        assert!(is_newer_version("0.5.0", "v0.5.1"));
        assert!(is_newer_version("0.5.0", "0.6.0"));
        assert!(is_newer_version("0.5.0", "1.0.0"));
        assert!(!is_newer_version("0.5.0", "v0.5.0"));
        assert!(!is_newer_version("0.6.0", "0.5.9"));
    }

    #[test]
    fn parses_sha256_file_formats() {
        let digest = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
        assert_eq!(
            parse_sha256_file(&format!("{digest}  joysing-headless-linux-x86_64.tar.gz\n")),
            Some(digest.to_string())
        );
        assert_eq!(
            parse_sha256_file(&digest.to_ascii_uppercase()),
            Some(digest.to_string())
        );
        assert_eq!(parse_sha256_file("not-a-hash"), None);
    }

    #[test]
    fn sha256_hex_matches_empty_bytes() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn backup_path_appends_bak() {
        let exe = PathBuf::from("/var/lib/joysing/bin/joysing-headless");
        assert_eq!(
            backup_path_for(&exe),
            PathBuf::from("/var/lib/joysing/bin/joysing-headless.bak")
        );
    }
}
