use std::path::Path;
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use tokio::process::Command;

use super::StageDisplay;
use crate::settings;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AudioDevice {
    pub id: String,
    pub description: String,
}

/// Parses the output of `mpv --audio-device=help` into structured `AudioDevice` entries.
pub fn parse_audio_devices(stdout: &str) -> Vec<AudioDevice> {
    let mut devices = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('\'') {
            continue;
        }
        let Some(end_quote) = trimmed[1..].find('\'') else {
            continue;
        };
        let id = trimmed[1..1 + end_quote].trim().to_string();
        if id.is_empty() || id == "auto" {
            continue;
        }
        let rest = trimmed[2 + end_quote..].trim();
        let description = rest
            .strip_prefix('(')
            .and_then(|s| s.strip_suffix(')'))
            .unwrap_or(rest)
            .trim()
            .to_string();
        devices.push(AudioDevice {
            description: if description.is_empty() {
                id.clone()
            } else {
                description
            },
            id,
        });
    }
    devices
}

/// Enumerates audio devices reported by `mpv --audio-device=help`.
pub async fn list_audio_devices(mpv_binary: &str) -> Vec<AudioDevice> {
    let mut cmd = Command::new(mpv_binary);
    cmd.args(["--audio-device=help"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    settings::apply_no_window(&mut cmd);

    match cmd.output().await {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            parse_audio_devices(&stdout)
        }
        _ => Vec::new(),
    }
}

/// Parses a DRM mode string like `1920x1080` or `3840x2160i` into `(width, height)`.
pub fn parse_drm_mode(mode: &str) -> (u32, u32) {
    let clean = mode.trim().trim_end_matches(|c: char| !c.is_ascii_digit());
    let Some((w, h)) = clean.split_once('x') else {
        return (1920, 1080);
    };
    let width = w.parse::<u32>().unwrap_or(1920);
    let height = h.parse::<u32>().unwrap_or(1080);
    (width, height)
}

/// Normalizes a sysfs DRM entry name like `card0-HDMI-A-1` to `HDMI-A-1`.
pub fn normalize_drm_connector_name(dir_name: &str) -> String {
    if let Some((_, rest)) = dir_name.split_once('-') {
        if dir_name.starts_with("card") {
            return rest.to_string();
        }
    }
    dir_name.to_string()
}

/// Scans a DRM sysfs directory (typically `/sys/class/drm`) for connected display connectors.
pub fn scan_drm_connectors_in(drm_root: &Path) -> Vec<StageDisplay> {
    let Ok(entries) = std::fs::read_dir(drm_root) else {
        return Vec::new();
    };

    let mut items: Vec<(String, u32, u32)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().to_string();
        if !dir_name.starts_with("card") || !dir_name.contains('-') {
            continue;
        }
        let status_path = path.join("status");
        let Ok(status) = std::fs::read_to_string(&status_path) else {
            continue;
        };
        if status.trim() != "connected" {
            continue;
        }
        let modes_path = path.join("modes");
        let (width, height) = std::fs::read_to_string(&modes_path)
            .ok()
            .and_then(|s| s.lines().next().map(parse_drm_mode))
            .unwrap_or((1920, 1080));
        items.push((normalize_drm_connector_name(&dir_name), width, height));
    }

    items.sort_by(|a, b| a.0.cmp(&b.0));
    items
        .into_iter()
        .enumerate()
        .map(|(index, (name, width, height))| StageDisplay {
            index,
            name,
            width,
            height,
            is_primary: index == 0,
        })
        .collect()
}

/// Scans `/sys/class/drm` on Linux for connected HDMI/DisplayPort outputs.
pub fn list_drm_connectors() -> Vec<StageDisplay> {
    #[cfg(target_os = "linux")]
    {
        scan_drm_connectors_in(Path::new("/sys/class/drm"))
    }
    #[cfg(not(target_os = "linux"))]
    {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_mpv_audio_device_help() {
        let sample = "\
List of detected audio devices:
  'auto' (Autoselect device)
  'alsa/hdmi:CARD=vc4hdmi0,DEV=0' (vc4-hdmi-0, MAI PCM i2s-hifi-0 / HDMI Audio Output)
  'alsa/plughw:CARD=Headphones,DEV=0' (bcm2835 Headphones)
  'pipewire' (PipeWire Sound Server)
";
        let devices = parse_audio_devices(sample);
        assert_eq!(devices.len(), 3);
        assert_eq!(devices[0].id, "alsa/hdmi:CARD=vc4hdmi0,DEV=0");
        assert!(devices[0].description.contains("vc4-hdmi-0"));
        assert_eq!(devices[1].id, "alsa/plughw:CARD=Headphones,DEV=0");
        assert_eq!(devices[2].id, "pipewire");
    }

    #[test]
    fn normalizes_connector_names_and_modes() {
        assert_eq!(normalize_drm_connector_name("card1-HDMI-A-1"), "HDMI-A-1");
        assert_eq!(normalize_drm_connector_name("card0-DP-2"), "DP-2");
        assert_eq!(parse_drm_mode("1920x1080\n"), (1920, 1080));
        assert_eq!(parse_drm_mode("3840x2160"), (3840, 2160));
        assert_eq!(parse_drm_mode("invalid"), (1920, 1080));
    }

    #[test]
    fn scans_mock_drm_sysfs_dir() {
        let tmp = std::env::temp_dir().join(format!("joysing-drm-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let hdmi1 = tmp.join("card1-HDMI-A-1");
        let hdmi2 = tmp.join("card1-HDMI-A-2");
        std::fs::create_dir_all(&hdmi1).unwrap();
        std::fs::create_dir_all(&hdmi2).unwrap();
        std::fs::write(hdmi1.join("status"), "connected\n").unwrap();
        std::fs::write(hdmi1.join("modes"), "1920x1080\n1280x720\n").unwrap();
        std::fs::write(hdmi2.join("status"), "disconnected\n").unwrap();

        let found = scan_drm_connectors_in(&tmp);
        let _ = std::fs::remove_dir_all(&tmp);

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "HDMI-A-1");
        assert_eq!(found[0].width, 1920);
        assert_eq!(found[0].height, 1080);
        assert!(found[0].is_primary);
    }
}
