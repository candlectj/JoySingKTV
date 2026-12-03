use qrcode::{Color, QrCode};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum StageLanguage {
    #[serde(rename = "en")]
    En,
    #[serde(rename = "zh-TW")]
    ZhTw,
}

impl StageLanguage {
    pub fn from_code(code: &str) -> Self {
        match code {
            "zh-TW" => Self::ZhTw,
            _ => Self::En,
        }
    }
}

/// Overlay layer IDs used with `mpv`'s `osd-overlay` command so HUD zones do not collide.
pub mod layer {
    pub const IDLE: u32 = 1;
    pub const INTRO_CARD: u32 = 2;
    pub const CORNER_BADGE: u32 = 3;
    pub const UP_NEXT: u32 = 4;
    pub const INTERMISSION: u32 = 5;
    pub const TOAST: u32 = 6;
    pub const QR_BADGE: u32 = 7;
}

/// Virtual coordinate space for all ASS overlays (matches 16:9 1080p).
pub const OVERLAY_RES_X: u32 = 1920;
pub const OVERLAY_RES_Y: u32 = 1080;

/// Escapes user-provided strings so they are safe inside ASS override blocks.
pub fn escape_ass(input: &str) -> String {
    input
        .replace('\\', r"\\")
        .replace('{', r"\{")
        .replace('}', r"\}")
        .replace('\n', " ")
        .replace('\r', "")
}

pub fn format_key_label(lang: StageLanguage, semitones: i32) -> String {
    match (lang, semitones) {
        (StageLanguage::En, 0) => "Key: Original (0)".to_string(),
        (StageLanguage::En, k) if k > 0 => format!("Key: +{k}"),
        (StageLanguage::En, k) => format!("Key: {k}"),
        (StageLanguage::ZhTw, 0) => "升降調：原調 (0)".to_string(),
        (StageLanguage::ZhTw, k) if k > 0 => format!("升降調：+{k}"),
        (StageLanguage::ZhTw, k) => format!("升降調：{k}"),
    }
}

pub fn format_key_short(lang: StageLanguage, semitones: i32) -> String {
    match (lang, semitones) {
        (StageLanguage::En, 0) => "Original".to_string(),
        (StageLanguage::En, k) if k > 0 => format!("+{k}"),
        (StageLanguage::En, k) => format!("{k}"),
        (StageLanguage::ZhTw, 0) => "原調".to_string(),
        (StageLanguage::ZhTw, k) if k > 0 => format!("+{k}"),
        (StageLanguage::ZhTw, k) => format!("{k}"),
    }
}

pub fn format_now_playing(
    lang: StageLanguage,
    title: &str,
    singer: &str,
    semitones: i32,
) -> String {
    let key_str = format_key_label(lang, semitones);
    match lang {
        StageLanguage::En => format!("Now Playing: {title} — {singer} ({key_str})"),
        StageLanguage::ZhTw => format!("正在播放：{title} — {singer}（{key_str}）"),
    }
}

pub fn format_idle(lang: StageLanguage) -> &'static str {
    match lang {
        StageLanguage::En => "Ready — Scan QR code to queue songs",
        StageLanguage::ZhTw => "待機中 — 掃描 QR Code 開始點歌",
    }
}

pub fn format_voice_queued_toast(lang: StageLanguage, title: &str, singer: &str) -> String {
    match lang {
        StageLanguage::En => format!("Voice Queued: {title} — {singer}"),
        StageLanguage::ZhTw => format!("語音點歌：{title} — {singer}"),
    }
}

pub fn format_voice_downloading_toast(lang: StageLanguage, title: &str) -> String {
    match lang {
        StageLanguage::En => format!("Downloading from YouTube: {title}"),
        StageLanguage::ZhTw => format!("正在從 YouTube 下載：{title}"),
    }
}

/// Renders the localized ASS text overlay positioned beside the QR code on the 1920x1080 idle splash.
pub fn build_idle_overlay(lang: StageLanguage, lan_url: &str, queue_count: usize) -> String {
    let (badge, headline, subline) = match lang {
        StageLanguage::En => (
            "JOYSING  •  STAGE",
            "Ready to Sing",
            "Scan the QR code on the left with your phone to queue songs",
        ),
        StageLanguage::ZhTw => (
            "歡歌  •  歡唱舞台",
            "準備開唱",
            "請用手機掃描左側 QR Code 點歌與遙控播放",
        ),
    };

    let queue_hint = if queue_count > 0 {
        match lang {
            StageLanguage::En => format!("{queue_count} song(s) waiting in queue"),
            StageLanguage::ZhTw => format!("待播清單中尚有 {queue_count} 首歌曲"),
        }
    } else {
        match lang {
            StageLanguage::En => "Same Wi-Fi • No app install required".to_string(),
            StageLanguage::ZhTw => "連接相同 Wi-Fi • 免安裝 App 即可點歌".to_string(),
        }
    };

    let safe_url = escape_ass(lan_url);
    let safe_hint = escape_ass(&queue_hint);

    // QR card on the splash PNG occupies roughly x=200..660, y=310..770.
    // Place crisp vector typography on the right half (x=760).
    [
        format!(r"{{\an4\pos(760,360)\fs28\b1\bord0\shad0\1c&HF1A581&}}{badge}"),
        format!(r"{{\an4\pos(760,445)\fs76\b1\bord0\shad2\1c&HFFFFFF&\4c&H80000000&}}{headline}"),
        format!(r"{{\an4\pos(760,540)\fs34\b0\bord0\shad1\1c&HE2E8F0&}}{subline}"),
        format!(r"{{\an4\pos(760,645)\fs36\b1\bord3\shad0\1c&HFFFFFF&\3c&H4F46E5&}}  {safe_url}  "),
        format!(r"{{\an4\pos(760,725)\fs26\b0\bord0\shad0\1c&H94A3B8&}}{safe_hint}"),
    ]
    .join("\n")
}

/// Renders the 6-second Song Intro Card in the top-left corner (clear of mpv's bottom OSC).
pub fn build_intro_card_overlay(
    lang: StageLanguage,
    title: &str,
    artist: &str,
    singer: &str,
    semitones: i32,
) -> String {
    let header = match lang {
        StageLanguage::En => "NOW PLAYING",
        StageLanguage::ZhTw => "正在播放",
    };
    let singer_prefix = match lang {
        StageLanguage::En => "Performer",
        StageLanguage::ZhTw => "演唱人",
    };
    let safe_title = escape_ass(title);
    let safe_artist = escape_ass(artist);
    let safe_singer = escape_ass(singer);
    let key_label = escape_ass(&format_key_label(lang, semitones));

    let subtitle = if safe_artist.is_empty() {
        format!("{singer_prefix}: {safe_singer}  •  {key_label}")
    } else {
        format!("{safe_artist}  •  {singer_prefix}: {safe_singer}  •  {key_label}")
    };

    [
        // Semi-transparent dark backing card via ASS vector drawing
        r"{\an7\pos(56,48)\p1\bord2\shad0\1c&H1E140F&\1a&H38&\3c&HF1A581&\3a&H80&}m 0 0 l 920 0 l 920 168 l 0 168{\p0}".to_string(),
        // Accent bar on left edge
        r"{\an7\pos(56,48)\p1\bord0\shad0\1c&HE5464F&\1a&H00&}m 0 0 l 8 0 l 8 168 l 0 168{\p0}".to_string(),
        format!(
            r"{{\an7\pos(84,64)\fs22\b1\bord0\shad0\1c&HF1A581&}}{header}"
        ),
        format!(
            r"{{\an7\pos(84,94)\fs42\b1\bord0\shad1\1c&HFFFFFF&}}{safe_title}"
        ),
        format!(
            r"{{\an7\pos(84,154)\fs26\b0\bord0\shad0\1c&HCBD5E1&}}{subtitle}"
        ),
    ]
    .join("\n")
}

/// Renders the subtle persistent top-right corner badge showing current singer & key shift.
pub fn build_corner_badge_overlay(lang: StageLanguage, singer: &str, semitones: i32) -> String {
    let safe_singer = escape_ass(singer);
    let key_part = if semitones != 0 {
        format!("  •  {}", escape_ass(&format_key_label(lang, semitones)))
    } else {
        String::new()
    };
    let text = format!("{safe_singer}{key_part}");

    format!(r"{{\an9\pos(1864,44)\fs26\b1\bord8\shad0\1c&HF8FAFC&\3c&H170B08&\3a&H48&}} {text} ")
}

/// Renders a compact persistent QR code card in the top-right corner below `CORNER_BADGE`.
pub fn build_qr_badge_overlay(lang: StageLanguage, lan_url: &str) -> Option<String> {
    let qr = QrCode::new(lan_url.as_bytes()).ok()?;
    let modules = qr.width() as u32;
    if modules == 0 {
        return None;
    }

    let card_x = 1720u32;
    let card_y = 98u32;
    let card_size = 140u32;
    let frame_x = card_x - 4;
    let frame_y = card_y - 4;
    let frame_w = card_size + 8;
    let frame_h = card_size + 38;

    let quiet_zone = 8u32;
    let usable = card_size.saturating_sub(quiet_zone * 2);
    let cell = (usable / modules).max(1);
    let qr_px = cell * modules;
    let offset_x = card_x + (card_size - qr_px) / 2;
    let offset_y = card_y + (card_size - qr_px) / 2;

    // Run-length encode horizontal dark runs per row into ASS vector rectangles.
    let mut qr_paths = String::new();
    for my in 0..modules {
        let mut mx = 0u32;
        while mx < modules {
            if qr[(mx as usize, my as usize)] == Color::Dark {
                let start = mx;
                while mx < modules && qr[(mx as usize, my as usize)] == Color::Dark {
                    mx += 1;
                }
                let x0 = offset_x + start * cell;
                let y0 = offset_y + my * cell;
                let x1 = offset_x + mx * cell;
                let y1 = y0 + cell;
                use std::fmt::Write as _;
                let _ = write!(qr_paths, "m {x0} {y0} l {x1} {y0} l {x1} {y1} l {x0} {y1} ");
            } else {
                mx += 1;
            }
        }
    }

    let caption = match lang {
        StageLanguage::En => "Scan to queue",
        StageLanguage::ZhTw => "掃描點歌",
    };

    Some(
        [
            format!(
                r"{{\an7\pos(0,0)\p1\bord2\shad0\1c&H1E140F&\1a&H28&\3c&HF1A581&\3a&H60&}}m {frame_x} {frame_y} l {} {frame_y} l {} {} l {frame_x} {}{{\p0}}",
                frame_x + frame_w,
                frame_x + frame_w,
                frame_y + frame_h,
                frame_y + frame_h
            ),
            format!(
                r"{{\an7\pos(0,0)\p1\bord0\shad0\1c&HFFFFFF&\1a&H00&}}m {card_x} {card_y} l {} {card_y} l {} {} l {card_x} {}{{\p0}}",
                card_x + card_size,
                card_x + card_size,
                card_y + card_size,
                card_y + card_size
            ),
            format!(
                r"{{\an7\pos(0,0)\p1\bord0\shad0\1c&H2A170F&\1a&H00&}}{}{{\p0}}",
                qr_paths.trim_end()
            ),
            format!(
                r"{{\an5\pos({},{})\fs18\b1\bord0\shad0\1c&HF8FAFC&}}{caption}",
                card_x + card_size / 2,
                card_y + card_size + 17
            ),
        ]
        .join("\n"),
    )
}

/// Renders the "Up Next" banner in the top-left during the final 20s of a song.
pub fn build_up_next_overlay(
    lang: StageLanguage,
    next_title: &str,
    next_singer: &str,
    next_key_shift: i32,
) -> String {
    let label = match lang {
        StageLanguage::En => "UP NEXT",
        StageLanguage::ZhTw => "下一首",
    };
    let safe_title = escape_ass(next_title);
    let safe_singer = escape_ass(next_singer);
    let key_short = escape_ass(&format_key_short(lang, next_key_shift));

    [
        r"{\an7\pos(56,48)\p1\bord2\shad0\1c&H1E140F&\1a&H34&\3c&H38BDF8&\3a&H60&}m 0 0 l 780 0 l 780 124 l 0 124{\p0}".to_string(),
        r"{\an7\pos(56,48)\p1\bord0\shad0\1c&H24BFFA&\1a&H00&}m 0 0 l 8 0 l 8 124 l 0 124{\p0}".to_string(),
        format!(
            r"{{\an7\pos(82,62)\fs22\b1\bord0\shad0\1c&H24BFFA&}}{label}"
        ),
        format!(
            r"{{\an7\pos(82,92)\fs34\b1\bord0\shad1\1c&HFFFFFF&}}{safe_title}"
        ),
        format!(
            r"{{\an7\pos(82,134)\fs24\b0\bord0\shad0\1c&HCBD5E1&}}{safe_singer}  •  {key_short}"
        ),
    ]
    .join("\n")
}

/// Renders the centered intermission countdown card between songs.
pub fn build_intermission_overlay(
    lang: StageLanguage,
    next_title: &str,
    next_artist: &str,
    next_singer: &str,
    next_key_shift: i32,
    remaining_sec: u32,
) -> String {
    let (heading, countdown_label) = match lang {
        StageLanguage::En => ("UP NEXT", format!("Starting in {remaining_sec}s")),
        StageLanguage::ZhTw => ("即將播放下一首", format!("{remaining_sec} 秒後開始演唱")),
    };
    let singer_prefix = match lang {
        StageLanguage::En => "Performer",
        StageLanguage::ZhTw => "演唱人",
    };
    let safe_title = escape_ass(next_title);
    let safe_artist = escape_ass(next_artist);
    let safe_singer = escape_ass(next_singer);
    let key_label = escape_ass(&format_key_label(lang, next_key_shift));

    let meta = if safe_artist.is_empty() {
        format!("{singer_prefix}: {safe_singer}  •  {key_label}")
    } else {
        format!("{safe_artist}  •  {singer_prefix}: {safe_singer}  •  {key_label}")
    };

    [
        // Centered backdrop panel (x=360..1560, y=290..770)
        r"{\an7\pos(360,290)\p1\bord3\shad0\1c&H1A100D&\1a&H18&\3c&HE5464F&\3a&H40&}m 0 0 l 1200 0 l 1200 480 l 0 480{\p0}".to_string(),
        format!(
            r"{{\an5\pos(960,360)\fs30\b1\bord0\shad0\1c&HF1A581&}}{heading}"
        ),
        format!(
            r"{{\an5\pos(960,445)\fs60\b1\bord0\shad2\1c&HFFFFFF&}}{safe_title}"
        ),
        format!(
            r"{{\an5\pos(960,520)\fs32\b0\bord0\shad0\1c&HCBD5E1&}}{meta}"
        ),
        format!(
            r"{{\an5\pos(960,640)\fs92\b1\bord0\shad2\1c&H24BFFA&}}{remaining_sec}"
        ),
        format!(
            r"{{\an5\pos(960,715)\fs28\b0\bord0\shad0\1c&H94A3B8&}}{countdown_label}"
        ),
    ]
    .join("\n")
}

/// Renders a transient top-center action toast pill (key shift, pause/resume).
pub fn build_toast_overlay(text: &str) -> String {
    let safe = escape_ass(text);
    format!(r"{{\an8\pos(960,48)\fs34\b1\bord12\shad0\1c&HFFFFFF&\3c&H241612&\3a&H28&}}  {safe}  ")
}

pub fn format_pause_toast(lang: StageLanguage, paused: bool) -> &'static str {
    match (lang, paused) {
        (StageLanguage::En, true) => "Paused",
        (StageLanguage::En, false) => "Resumed",
        (StageLanguage::ZhTw, true) => "已暫停",
        (StageLanguage::ZhTw, false) => "繼續播放",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn osd_strings_support_en_and_zh_tw() {
        assert_eq!(format_key_label(StageLanguage::En, 2), "Key: +2");
        assert_eq!(format_key_label(StageLanguage::ZhTw, 0), "升降調：原調 (0)");
        assert!(format_now_playing(StageLanguage::ZhTw, "稻香", "Alice", -1).contains("正在播放"));
    }

    #[test]
    fn escapes_ass_control_characters() {
        assert_eq!(escape_ass(r"A {b} \ c"), r"A \{b\} \\ c");
    }

    #[test]
    fn builds_all_hud_overlays_in_both_languages() {
        let idle_en = build_idle_overlay(StageLanguage::En, "http://192.168.1.5:8080", 0);
        let idle_zh = build_idle_overlay(StageLanguage::ZhTw, "http://192.168.1.5:8080", 2);
        assert!(idle_en.contains("Ready to Sing"));
        assert!(idle_zh.contains("準備開唱"));

        let intro = build_intro_card_overlay(StageLanguage::ZhTw, "稻香", "周杰倫", "Alice", 2);
        assert!(intro.contains("正在播放"));
        assert!(intro.contains("稻香"));
        assert!(intro.contains("+2"));

        let badge = build_corner_badge_overlay(StageLanguage::En, "Bob", -1);
        assert!(badge.contains("Bob"));
        assert!(badge.contains("-1"));

        let up_next = build_up_next_overlay(StageLanguage::En, "Fix You", "Carol", 0);
        assert!(up_next.contains("UP NEXT"));
        assert!(up_next.contains("Fix You"));

        let intermission =
            build_intermission_overlay(StageLanguage::ZhTw, "晴天", "周杰倫", "Bob", 1, 4);
        assert!(intermission.contains("即將播放下一首"));
        assert!(intermission.contains("4 秒後開始演唱"));

        let qr_en = build_qr_badge_overlay(StageLanguage::En, "http://192.168.1.5:8080").unwrap();
        let qr_zh = build_qr_badge_overlay(StageLanguage::ZhTw, "http://192.168.1.5:8080").unwrap();
        assert!(qr_en.contains("Scan to queue"));
        assert!(qr_zh.contains("掃描點歌"));
        assert!(qr_en.contains(r"\p1"));
    }
}
