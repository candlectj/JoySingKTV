use std::path::{Path, PathBuf};

use clap::{Parser, ValueEnum};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum MpvVoMode {
    #[default]
    Auto,
    GpuDrm,
    Drm,
}

#[derive(Debug, Clone, Parser)]
#[command(
    name = "joysing-headless",
    version,
    about = "JoySing karaoke server & direct HDMI (KMS/DRM) stage player"
)]
pub struct HeadlessConfig {
    /// Run in headless server mode (used by the desktop binary).
    #[arg(long, default_value_t = false, hide = true)]
    pub headless: bool,

    /// HTTP server port (overrides SQLite server_port setting).
    #[arg(long, env = "JOYSING_PORT")]
    pub port: Option<u16>,

    /// Interface IP address to bind the HTTP/HTTPS server to.
    #[arg(long, env = "JOYSING_BIND", default_value = "0.0.0.0")]
    pub bind: String,

    /// Base directory for config.json, SQLite database, and default media folder.
    #[arg(long, env = "JOYSING_DATA_DIR")]
    pub data_dir: Option<PathBuf>,

    /// Media directory for downloaded karaoke videos (overrides SQLite media_dir setting).
    #[arg(long, env = "JOYSING_MEDIA_DIR")]
    pub media_dir: Option<PathBuf>,

    /// DRM HDMI connector name (e.g. HDMI-A-1) for headless Linux KMS/DRM output.
    #[arg(long, env = "JOYSING_DRM_CONNECTOR")]
    pub drm_connector: Option<String>,

    /// Audio output device passed to mpv (e.g. alsa/hdmi:CARD=vc4hdmi0,DEV=0).
    #[arg(long, env = "JOYSING_AUDIO_DEVICE")]
    pub audio_device: Option<String>,

    /// mpv video output mode: auto (gpu-drm when no DISPLAY/WAYLAND_DISPLAY on Linux), gpu-drm, or drm.
    #[arg(long, env = "JOYSING_MPV_VO", value_enum, default_value_t = MpvVoMode::Auto)]
    pub mpv_vo: MpvVoMode,

    /// Extra arguments passed through to mpv (repeatable, or comma-separated via JOYSING_MPV_ARGS).
    #[arg(
        long = "mpv-arg",
        env = "JOYSING_MPV_ARGS",
        value_delimiter = ',',
        allow_hyphen_values = true
    )]
    pub mpv_args: Vec<String>,

    /// Allow remote Shutdown / Restart actions via the LAN web API.
    #[arg(long, env = "JOYSING_ALLOW_POWER_CONTROL", default_value_t = false)]
    pub allow_power_control: bool,

    /// Allow on-demand self-updates from GitHub Releases in headless mode.
    #[arg(
        long,
        env = "JOYSING_ALLOW_SELF_UPDATE",
        default_value_t = true,
        action = clap::ArgAction::Set
    )]
    pub allow_self_update: bool,

    /// GitHub repository (`owner/repo`) used for headless release checks and updates.
    #[arg(long, env = "JOYSING_REPO")]
    pub release_repo: Option<String>,
}

impl Default for HeadlessConfig {
    fn default() -> Self {
        Self {
            headless: false,
            port: None,
            bind: "0.0.0.0".to_string(),
            data_dir: None,
            media_dir: None,
            drm_connector: None,
            audio_device: None,
            mpv_vo: MpvVoMode::Auto,
            mpv_args: Vec::new(),
            allow_power_control: false,
            allow_self_update: true,
            release_repo: None,
        }
    }
}

impl HeadlessConfig {
    /// Parses headless CLI arguments from an arbitrary iterator (useful in unit tests).
    pub fn try_parse_from_iter<I, T>(iter: I) -> Result<Self, clap::Error>
    where
        I: IntoIterator<Item = T>,
        T: Into<std::ffi::OsString> + Clone,
    {
        <Self as Parser>::try_parse_from(iter)
    }

    /// Resolves the effective data directory using XDG defaults when `--data-dir` is omitted.
    pub fn resolve_data_dir(&self) -> PathBuf {
        if let Some(ref dir) = self.data_dir {
            return dir.clone();
        }
        default_headless_data_dir()
    }

    /// Determines whether headless KMS/DRM output should be enabled for `mpv`.
    pub fn use_drm_stage(&self) -> bool {
        match self.mpv_vo {
            MpvVoMode::Drm | MpvVoMode::GpuDrm => true,
            MpvVoMode::Auto => {
                #[cfg(target_os = "linux")]
                {
                    let has_display = std::env::var_os("DISPLAY")
                        .map(|v| !v.is_empty())
                        .unwrap_or(false);
                    let has_wayland = std::env::var_os("WAYLAND_DISPLAY")
                        .map(|v| !v.is_empty())
                        .unwrap_or(false);
                    !has_display && !has_wayland
                }
                #[cfg(not(target_os = "linux"))]
                {
                    false
                }
            }
        }
    }

    /// Returns the CLI-locked settings keys so the Web UI can display read-only badges.
    pub fn locked_settings(&self) -> Vec<String> {
        let mut locked = Vec::new();
        if self.port.is_some() {
            locked.push("server_port".to_string());
        }
        if self.media_dir.is_some() {
            locked.push("media_dir".to_string());
        }
        if self.drm_connector.is_some() {
            locked.push("drm_connector".to_string());
        }
        if self.audio_device.is_some() {
            locked.push("audio_device".to_string());
        }
        locked
    }

    /// Converts this config into `RuntimeCapabilities` exposed by `/api/health` and `/api/state`.
    pub fn to_capabilities(&self, headless: bool) -> RuntimeCapabilities {
        let self_update_writable = headless
            && cfg!(target_os = "linux")
            && crate::updater::current_arch_slug().is_some()
            && std::env::current_exe()
                .map(|exe| crate::updater::is_exe_dir_writable(&exe))
                .unwrap_or(false);
        RuntimeCapabilities {
            headless,
            drm_stage: headless && self.use_drm_stage(),
            allow_power_control: self.allow_power_control,
            allow_self_update: headless && self.allow_self_update,
            self_update_writable,
            locked_settings: self.locked_settings(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RuntimeCapabilities {
    pub headless: bool,
    pub drm_stage: bool,
    pub allow_power_control: bool,
    #[serde(default)]
    pub allow_self_update: bool,
    #[serde(default)]
    pub self_update_writable: bool,
    #[serde(default)]
    pub locked_settings: Vec<String>,
}

/// Returns the default data directory for headless runs:
/// `$XDG_DATA_HOME/joysing`, else `$HOME/.local/share/joysing`, else current directory `./joysing-data`.
pub fn default_headless_data_dir() -> PathBuf {
    if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(xdg).join("joysing");
    }
    if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
        return Path::new(&home).join(".local").join("share").join("joysing");
    }
    if let Some(appdata) = std::env::var_os("APPDATA").filter(|v| !v.is_empty()) {
        return Path::new(&appdata).join("joysing");
    }
    PathBuf::from("joysing-data")
}

/// Checks if raw CLI args contain `--headless`.
pub fn has_headless_flag() -> bool {
    std::env::args_os().skip(1).any(|a| a == "--headless")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cli_flags_and_locked_settings() {
        let cfg = HeadlessConfig::try_parse_from_iter([
            "joysing-headless",
            "--port",
            "8090",
            "--bind",
            "127.0.0.1",
            "--data-dir",
            "/var/lib/joysing",
            "--media-dir",
            "/mnt/music",
            "--drm-connector",
            "HDMI-A-1",
            "--audio-device",
            "alsa/hdmi:CARD=vc4hdmi0,DEV=0",
            "--mpv-vo",
            "drm",
            "--mpv-arg",
            "--hwdec=v4l2m2m-copy",
            "--mpv-arg",
            "--framedrop=vo",
            "--allow-power-control",
        ])
        .unwrap();

        assert_eq!(cfg.port, Some(8090));
        assert_eq!(cfg.bind, "127.0.0.1");
        assert_eq!(cfg.data_dir, Some(PathBuf::from("/var/lib/joysing")));
        assert_eq!(cfg.media_dir, Some(PathBuf::from("/mnt/music")));
        assert_eq!(cfg.drm_connector.as_deref(), Some("HDMI-A-1"));
        assert_eq!(
            cfg.audio_device.as_deref(),
            Some("alsa/hdmi:CARD=vc4hdmi0,DEV=0")
        );
        assert_eq!(cfg.mpv_vo, MpvVoMode::Drm);
        assert_eq!(cfg.mpv_args, vec!["--hwdec=v4l2m2m-copy", "--framedrop=vo"]);
        assert!(cfg.allow_power_control);
        assert!(cfg.use_drm_stage());
        assert_eq!(
            cfg.locked_settings(),
            vec!["server_port", "media_dir", "drm_connector", "audio_device"]
        );
    }

    #[test]
    fn default_config_disables_power_control() {
        let cfg = HeadlessConfig::try_parse_from_iter(["joysing-headless"]).unwrap();
        assert!(!cfg.allow_power_control);
        assert_eq!(cfg.port, None);
        assert_eq!(cfg.bind, "0.0.0.0");
        assert!(cfg.locked_settings().is_empty());
    }
}
