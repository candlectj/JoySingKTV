use std::path::Path;
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use tokio::process::Command;

use super::StageDisplay;
use crate::settings;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AudioDeviceKind {
    Hdmi,
    Headphones,
    Usb,
    Bluetooth,
    System,
    Speaker,
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AudioDevice {
    pub id: String,
    pub description: String,
    #[serde(default = "default_device_kind")]
    pub kind: AudioDeviceKind,
    #[serde(default)]
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port_index: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub connected_display: Option<String>,
    #[serde(default)]
    pub is_advanced: bool,
}

fn default_device_kind() -> AudioDeviceKind {
    AudioDeviceKind::Other
}

impl AudioDevice {
    pub fn raw(id: impl Into<String>, description: impl Into<String>) -> Self {
        let id = id.into();
        let description = description.into();
        let label = description.clone();
        Self {
            id,
            description,
            kind: AudioDeviceKind::Other,
            label,
            detail: None,
            port_index: None,
            connected_display: None,
            is_advanced: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrmConnectorInfo {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub monitor_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DetectedAudioDevice {
    pub id: String,
    pub reason: String,
}

/// Heuristically picks the best audio output device for the currently connected displays.
///
/// On Linux/Raspberry Pi (`vc4`), DRM connector `HDMI-A-1` maps to `vc4hdmi0` and `HDMI-A-2` maps
/// to `vc4hdmi1`. If no matching `vc4hdmi` device is found and there is exactly one ALSA HDMI
/// output, selects it.
pub fn detect_preferred_audio_device(
    devices: &[AudioDevice],
    displays: &[StageDisplay],
) -> Option<DetectedAudioDevice> {
    for display in displays {
        if let Some(num_str) = display.name.strip_prefix("HDMI-A-") {
            if let Ok(num) = num_str.parse::<u32>() {
                if let Some(idx) = num.checked_sub(1) {
                    let target_card = format!("vc4hdmi{idx}");
                    let preferred_id = format!("alsa/hdmi:CARD={target_card},DEV=0");
                    if devices.iter().any(|d| d.id == preferred_id) {
                        return Some(DetectedAudioDevice {
                            id: preferred_id,
                            reason: display.name.clone(),
                        });
                    }
                    if let Some(fallback) = devices
                        .iter()
                        .find(|d| d.id.starts_with("alsa/hdmi:") && d.id.contains(&target_card))
                    {
                        return Some(DetectedAudioDevice {
                            id: fallback.id.clone(),
                            reason: display.name.clone(),
                        });
                    }
                }
            }
        }
    }

    let hdmi_devices: Vec<&AudioDevice> = devices
        .iter()
        .filter(|d| d.id.starts_with("alsa/hdmi:"))
        .collect();
    if hdmi_devices.len() == 1 {
        return Some(DetectedAudioDevice {
            id: hdmi_devices[0].id.clone(),
            reason: hdmi_devices[0].description.clone(),
        });
    }

    None
}

/// Plays a short sine chime via `mpv` to verify the selected audio output device.
pub async fn play_test_sound(mpv_binary: &str, audio_device: Option<&str>) -> Result<(), String> {
    let mut cmd = Command::new(mpv_binary);
    cmd.args([
        "--no-video",
        "--no-config",
        "--really-quiet",
        "--volume=65",
    ]);
    if let Some(dev) = audio_device.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.arg(format!("--audio-device={dev}"));
    }
    cmd.arg("av://lavfi:sine=frequency=523.25:duration=0.45")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    settings::apply_no_window(&mut cmd);

    let out = cmd.output().await.map_err(|e| e.to_string())?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("mpv test sound exited with {}", out.status)
        } else {
            stderr
        });
    }
    Ok(())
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
        let description = if description.is_empty() {
            id.clone()
        } else {
            description
        };
        devices.push(AudioDevice::raw(id, description));
    }
    devices
}

/// Extracts the monitor/TV product name from a raw EDID 1.x byte slice (descriptor tag 0xFC).
pub fn parse_edid_monitor_name(bytes: &[u8]) -> Option<String> {
    if bytes.len() < 126 {
        return None;
    }
    for offset in [54usize, 72, 90, 108] {
        let block = &bytes[offset..offset + 18];
        if block[0] == 0x00 && block[1] == 0x00 && block[2] == 0x00 && block[3] == 0xfc {
            let text_bytes = &block[5..18];
            let mut name = String::new();
            for &b in text_bytes {
                if b == b'\n' || b == 0x00 {
                    break;
                }
                if (0x20..=0x7e).contains(&b) {
                    name.push(b as char);
                }
            }
            let trimmed = name.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn extract_alsa_card(id: &str) -> Option<&str> {
    let idx = id.find("CARD=")?;
    let rest = &id[idx + 5..];
    let end = rest.find([',', ' ']).unwrap_or(rest.len());
    let card = rest[..end].trim();
    if card.is_empty() {
        None
    } else {
        Some(card)
    }
}

fn extract_alsa_dev(id: &str) -> Option<u32> {
    let idx = id.find("DEV=")?;
    let rest = &id[idx + 4..];
    let end = rest.find([',', ' ']).unwrap_or(rest.len());
    rest[..end].trim().parse::<u32>().ok()
}

fn format_connector_display(info: &DrmConnectorInfo) -> String {
    let res = format!("{}×{}", info.width, info.height);
    match info.monitor_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(name) => format!("{name} · {res}"),
        None => res,
    }
}

fn clean_alsa_friendly_name(description: &str, card: Option<&str>) -> String {
    let base = description
        .split(',')
        .next()
        .unwrap_or(description)
        .trim();
    let cleaned = if base.is_empty() {
        card.unwrap_or(description)
    } else {
        base
    };
    // Strip noisy Raspberry Pi chip prefix if followed by a clear name.
    let without_bcm = cleaned
        .strip_prefix("bcm2835 ")
        .or_else(|| cleaned.strip_prefix("bcm2835_"))
        .unwrap_or(cleaned)
        .trim();
    if without_bcm.is_empty() {
        cleaned.to_string()
    } else {
        without_bcm.to_string()
    }
}

fn is_low_level_alsa_prefix(id_lower: &str) -> bool {
    const ADVANCED_PREFIXES: &[&str] = &[
        "alsa/dmix:",
        "alsa/dsnoop:",
        "alsa/iec958:",
        "alsa/front:",
        "alsa/surround",
        "alsa/sysdefault:",
        "alsa/default:",
        "alsa/hw:",
        "alsa/usbstream:",
        "alsa/vdownmix:",
        "alsa/upmix:",
        "alsa/speex",
        "alsa/samplerate",
        "alsa/lavrate",
        "alsa/null",
    ];
    ADVANCED_PREFIXES.iter().any(|p| id_lower.starts_with(p))
}

fn classify_single_device(
    device: &mut AudioDevice,
    connectors: &[DrmConnectorInfo],
    hdmi_count: usize,
    seen_hdmi_cards: &std::collections::HashSet<String>,
) {
    let id_lower = device.id.to_ascii_lowercase();
    let desc_lower = device.description.to_ascii_lowercase();

    // Reset enrichment fields
    device.detail = None;
    device.port_index = None;
    device.connected_display = None;
    device.is_advanced = false;

    // 1. Bare backend / system servers
    match id_lower.as_str() {
        "pipewire" => {
            device.kind = AudioDeviceKind::System;
            device.label = "PipeWire".to_string();
            device.detail = Some("System default".to_string());
            return;
        }
        "pulse" => {
            device.kind = AudioDeviceKind::System;
            device.label = "PulseAudio".to_string();
            device.detail = Some("System default".to_string());
            return;
        }
        "coreaudio" | "wasapi" | "audiounit" => {
            device.kind = AudioDeviceKind::System;
            device.label = device.description.clone();
            return;
        }
        "alsa" | "openal" | "sdl" | "jack" | "oss" | "sndio" | "null" | "pcm" => {
            device.kind = AudioDeviceKind::Other;
            device.label = device.description.clone();
            device.is_advanced = true;
            return;
        }
        _ => {}
    }

    // 2. Named PipeWire / PulseAudio sinks
    if id_lower.starts_with("pipewire/") || id_lower.starts_with("pulse/") {
        if id_lower.contains("hdmi") || desc_lower.contains("hdmi") || desc_lower.contains("displayport") {
            device.kind = AudioDeviceKind::Hdmi;
        } else if id_lower.contains("bluez") || desc_lower.contains("bluetooth") || desc_lower.contains("bluez") {
            device.kind = AudioDeviceKind::Bluetooth;
        } else if id_lower.contains("usb") || desc_lower.contains("usb") {
            device.kind = AudioDeviceKind::Usb;
        } else if id_lower.contains("headphone") || desc_lower.contains("headphone") || desc_lower.contains("headset") {
            device.kind = AudioDeviceKind::Headphones;
        } else if desc_lower.contains("speaker") || desc_lower.contains("analog") {
            device.kind = AudioDeviceKind::Speaker;
        } else {
            device.kind = AudioDeviceKind::System;
        }
        device.label = device.description.clone();
        return;
    }

    // 3. ALSA devices
    if id_lower.starts_with("alsa/") {
        let card = extract_alsa_card(&device.id);
        let card_lower = card.map(|c| c.to_ascii_lowercase());
        let dev_num = extract_alsa_dev(&device.id).unwrap_or(0);

        if is_low_level_alsa_prefix(&id_lower) {
            device.kind = if id_lower.contains("hdmi") || desc_lower.contains("hdmi") {
                AudioDeviceKind::Hdmi
            } else if desc_lower.contains("headphone") {
                AudioDeviceKind::Headphones
            } else if desc_lower.contains("usb") {
                AudioDeviceKind::Usb
            } else {
                AudioDeviceKind::Other
            };
            device.label = clean_alsa_friendly_name(&device.description, card);
            device.is_advanced = true;
            return;
        }

        // ALSA HDMI outputs
        if id_lower.starts_with("alsa/hdmi:") {
            device.kind = AudioDeviceKind::Hdmi;
            device.is_advanced = dev_num > 0;

            if let Some(ref c) = card_lower {
                if let Some(idx_str) = c.strip_prefix("vc4hdmi") {
                    if let Ok(idx) = idx_str.parse::<u32>() {
                        let port = idx + 1;
                        device.port_index = Some(port);
                        device.label = format!("HDMI {port}");
                        let expected_conn = format!("HDMI-A-{port}");
                        if let Some(conn) = connectors.iter().find(|d| d.name == expected_conn) {
                            device.connected_display = Some(format_connector_display(conn));
                            device.detail = device.connected_display.clone();
                        }
                        return;
                    }
                }
            }

            if hdmi_count == 1 {
                device.port_index = Some(1);
                device.label = "HDMI".to_string();
                let hdmi_conns: Vec<&DrmConnectorInfo> = connectors
                    .iter()
                    .filter(|d| d.name.starts_with("HDMI-"))
                    .collect();
                if hdmi_conns.len() == 1 {
                    device.connected_display = Some(format_connector_display(hdmi_conns[0]));
                    device.detail = device.connected_display.clone();
                } else {
                    device.detail = Some(clean_alsa_friendly_name(&device.description, card));
                }
            } else {
                device.label = format!("HDMI ({})", clean_alsa_friendly_name(&device.description, card));
            }
            return;
        }

        // ALSA plughw outputs (commonly Headphones, USB DAC/mixer, analog)
        if id_lower.starts_with("alsa/plughw:") {
            if let Some(ref c) = card_lower {
                if seen_hdmi_cards.contains(c) {
                    device.kind = AudioDeviceKind::Hdmi;
                    device.label = clean_alsa_friendly_name(&device.description, card);
                    device.is_advanced = true;
                    return;
                }
            }
            if dev_num > 0 {
                device.kind = AudioDeviceKind::Other;
                device.label = clean_alsa_friendly_name(&device.description, card);
                device.is_advanced = true;
                return;
            }

            let friendly = clean_alsa_friendly_name(&device.description, card);
            if desc_lower.contains("headphone")
                || card_lower.as_deref() == Some("headphones")
                || desc_lower.contains("headset")
            {
                device.kind = AudioDeviceKind::Headphones;
                device.label = "3.5mm Headphones".to_string();
                device.detail = Some(friendly);
            } else if desc_lower.contains("usb")
                || card_lower.as_deref().is_some_and(|c| c.contains("usb"))
            {
                device.kind = AudioDeviceKind::Usb;
                device.label = friendly;
            } else if desc_lower.contains("bluetooth") || desc_lower.contains("bluez") {
                device.kind = AudioDeviceKind::Bluetooth;
                device.label = friendly;
            } else if desc_lower.contains("hdmi")
                || card_lower.as_deref().is_some_and(|c| c.contains("hdmi"))
            {
                device.kind = AudioDeviceKind::Hdmi;
                device.label = friendly;
            } else {
                device.kind = AudioDeviceKind::Speaker;
                device.label = friendly;
            }
            return;
        }

        // Any other unknown ALSA device -> mark advanced
        device.kind = AudioDeviceKind::Other;
        device.label = clean_alsa_friendly_name(&device.description, card);
        device.is_advanced = true;
        return;
    }

    // Fallback for any other backend
    device.kind = if desc_lower.contains("hdmi") {
        AudioDeviceKind::Hdmi
    } else if desc_lower.contains("headphone") || desc_lower.contains("headset") {
        AudioDeviceKind::Headphones
    } else if desc_lower.contains("bluetooth") {
        AudioDeviceKind::Bluetooth
    } else if desc_lower.contains("usb") {
        AudioDeviceKind::Usb
    } else {
        AudioDeviceKind::Other
    };
    device.label = device.description.clone();
}

/// Classifies, enriches with DRM/EDID display info, deduplicates, and sorts audio devices
/// so common outputs appear first with human-readable labels.
pub fn enrich_audio_devices(devices: &mut [AudioDevice], connectors: &[DrmConnectorInfo]) {
    let mut seen_hdmi_cards = std::collections::HashSet::new();
    let mut hdmi_count = 0usize;
    for d in devices.iter() {
        let id_lower = d.id.to_ascii_lowercase();
        if id_lower.starts_with("alsa/hdmi:") {
            if extract_alsa_dev(&d.id).unwrap_or(0) == 0 {
                hdmi_count += 1;
            }
            if let Some(card) = extract_alsa_card(&d.id) {
                seen_hdmi_cards.insert(card.to_ascii_lowercase());
            }
        }
    }

    for device in devices.iter_mut() {
        classify_single_device(device, connectors, hdmi_count, &seen_hdmi_cards);
    }

    let kind_rank = |k: AudioDeviceKind| -> u8 {
        match k {
            AudioDeviceKind::Hdmi => 0,
            AudioDeviceKind::Headphones => 1,
            AudioDeviceKind::Usb => 2,
            AudioDeviceKind::Bluetooth => 3,
            AudioDeviceKind::Speaker => 4,
            AudioDeviceKind::System => 5,
            AudioDeviceKind::Other => 6,
        }
    };

    devices.sort_by(|a, b| {
        a.is_advanced
            .cmp(&b.is_advanced)
            .then_with(|| kind_rank(a.kind).cmp(&kind_rank(b.kind)))
            .then_with(|| a.port_index.unwrap_or(u32::MAX).cmp(&b.port_index.unwrap_or(u32::MAX)))
    });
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

/// Scans a DRM sysfs directory (typically `/sys/class/drm`) for connected display connectors
/// including resolution and EDID product name when readable.
pub fn scan_drm_connector_details_in(drm_root: &Path) -> Vec<DrmConnectorInfo> {
    let Ok(entries) = std::fs::read_dir(drm_root) else {
        return Vec::new();
    };

    let mut items: Vec<DrmConnectorInfo> = Vec::new();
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
        let monitor_name = std::fs::read(path.join("edid"))
            .ok()
            .and_then(|bytes| parse_edid_monitor_name(&bytes));
        items.push(DrmConnectorInfo {
            name: normalize_drm_connector_name(&dir_name),
            width,
            height,
            monitor_name,
        });
    }

    items.sort_by(|a, b| a.name.cmp(&b.name));
    items
}

/// Scans a DRM sysfs directory (typically `/sys/class/drm`) for connected display connectors.
pub fn scan_drm_connectors_in(drm_root: &Path) -> Vec<StageDisplay> {
    scan_drm_connector_details_in(drm_root)
        .into_iter()
        .enumerate()
        .map(|(index, info)| StageDisplay {
            index,
            name: info.name,
            width: info.width,
            height: info.height,
            is_primary: index == 0,
        })
        .collect()
}

/// Scans `/sys/class/drm` on Linux for connected HDMI/DisplayPort outputs with EDID info.
pub fn list_drm_connector_details() -> Vec<DrmConnectorInfo> {
    #[cfg(target_os = "linux")]
    {
        scan_drm_connector_details_in(Path::new("/sys/class/drm"))
    }
    #[cfg(not(target_os = "linux"))]
    {
        Vec::new()
    }
}

/// Scans `/sys/class/drm` on Linux for connected HDMI/DisplayPort outputs.
pub fn list_drm_connectors() -> Vec<StageDisplay> {
    list_drm_connector_details()
        .into_iter()
        .enumerate()
        .map(|(index, info)| StageDisplay {
            index,
            name: info.name,
            width: info.width,
            height: info.height,
            is_primary: index == 0,
        })
        .collect()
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

    #[test]
    fn detects_matching_vc4_hdmi_audio_device() {
        let devices = vec![
            AudioDevice::raw("alsa/hdmi:CARD=vc4hdmi0,DEV=0", "vc4-hdmi-0"),
            AudioDevice::raw("alsa/hdmi:CARD=vc4hdmi1,DEV=0", "vc4-hdmi-1"),
        ];
        let displays = vec![StageDisplay {
            index: 0,
            name: "HDMI-A-2".into(),
            width: 1920,
            height: 1080,
            is_primary: true,
        }];
        let detected = detect_preferred_audio_device(&devices, &displays).unwrap();
        assert_eq!(detected.id, "alsa/hdmi:CARD=vc4hdmi1,DEV=0");
        assert_eq!(detected.reason, "HDMI-A-2");
    }

    #[test]
    fn detects_single_hdmi_device_when_no_drm_match() {
        let devices = vec![
            AudioDevice::raw("alsa/plughw:CARD=Headphones,DEV=0", "Headphones"),
            AudioDevice::raw("alsa/hdmi:CARD=HDMI,DEV=0", "HDMI Audio"),
        ];
        let detected = detect_preferred_audio_device(&devices, &[]).unwrap();
        assert_eq!(detected.id, "alsa/hdmi:CARD=HDMI,DEV=0");
    }

    #[test]
    fn parses_edid_monitor_name() {
        let mut edid = vec![0u8; 128];
        // Put Display Product Name descriptor (tag 0xFC) in block 2 (offset 72)
        edid[72..77].copy_from_slice(&[0x00, 0x00, 0x00, 0xfc, 0x00]);
        let name = b"LG TV\n       ";
        edid[77..90].copy_from_slice(name);
        assert_eq!(parse_edid_monitor_name(&edid).as_deref(), Some("LG TV"));
    }

    #[test]
    fn enriches_and_filters_audio_devices() {
        let mut devices = vec![
            AudioDevice::raw("alsa/dmix:CARD=vc4hdmi0,DEV=0", "vc4-hdmi-0 dmix"),
            AudioDevice::raw("alsa/plughw:CARD=vc4hdmi0,DEV=0", "vc4-hdmi-0"),
            AudioDevice::raw("alsa/plughw:CARD=Headphones,DEV=0", "bcm2835 Headphones"),
            AudioDevice::raw("alsa/hdmi:CARD=vc4hdmi1,DEV=0", "vc4-hdmi-1"),
            AudioDevice::raw("alsa/hdmi:CARD=vc4hdmi0,DEV=0", "vc4-hdmi-0"),
            AudioDevice::raw("pipewire", "PipeWire Sound Server"),
            AudioDevice::raw("jack", "JACK Audio Connection Kit"),
            AudioDevice::raw("alsa/plughw:CARD=USBAudio,DEV=0", "USB Audio Mixer"),
        ];
        let connectors = vec![DrmConnectorInfo {
            name: "HDMI-A-1".into(),
            width: 1920,
            height: 1080,
            monitor_name: Some("Samsung TV".into()),
        }];

        enrich_audio_devices(&mut devices, &connectors);

        let visible: Vec<&AudioDevice> = devices.iter().filter(|d| !d.is_advanced).collect();
        assert_eq!(visible.len(), 5);
        assert_eq!(visible[0].id, "alsa/hdmi:CARD=vc4hdmi0,DEV=0");
        assert_eq!(visible[0].kind, AudioDeviceKind::Hdmi);
        assert_eq!(visible[0].label, "HDMI 1");
        assert_eq!(
            visible[0].connected_display.as_deref(),
            Some("Samsung TV · 1920×1080")
        );
        assert_eq!(visible[1].id, "alsa/hdmi:CARD=vc4hdmi1,DEV=0");
        assert_eq!(visible[1].label, "HDMI 2");
        assert!(visible[1].connected_display.is_none());
        assert_eq!(visible[2].kind, AudioDeviceKind::Headphones);
        assert_eq!(visible[3].kind, AudioDeviceKind::Usb);
        assert_eq!(visible[4].kind, AudioDeviceKind::System);

        // dmix, duplicate plughw for vc4hdmi0, and jack should be marked advanced
        for adv_id in [
            "alsa/dmix:CARD=vc4hdmi0,DEV=0",
            "alsa/plughw:CARD=vc4hdmi0,DEV=0",
            "jack",
        ] {
            let dev = devices.iter().find(|d| d.id == adv_id).unwrap();
            assert!(dev.is_advanced, "{adv_id} should be advanced");
        }
    }
}
