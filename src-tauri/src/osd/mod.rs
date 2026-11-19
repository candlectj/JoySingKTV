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
        StageLanguage::En => "Ready — Scan QR code on control screen to queue songs",
        StageLanguage::ZhTw => "待機中 — 請掃描控制台 QR Code 點歌",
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
}
