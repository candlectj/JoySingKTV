use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;
use thiserror::Error;

pub const STANDARD_LANGUAGES: &[&str] = &[
    "Mandarin",
    "Cantonese",
    "English",
    "Japanese",
    "Korean",
    "Taiwanese",
    "Other",
];

#[derive(Debug, Error)]
pub enum AiError {
    #[error("AI is not configured (set Base URL and Model in Settings)")]
    NotConfigured,
    #[error("AI request failed: {0}")]
    Request(#[from] reqwest::Error),
    #[error("AI API returned error {status}: {body}")]
    ApiStatus { status: u16, body: String },
    #[error("failed to parse AI response: {0}")]
    Parse(String),
}

#[derive(Debug, Clone)]
pub struct AiConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

impl AiConfig {
    pub fn is_configured(&self) -> bool {
        !self.base_url.trim().is_empty() && !self.model.trim().is_empty()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ParsedSongMetadata {
    pub title: String,
    pub artist: String,
    pub language: String,
}

/// Normalizes a language string into one of the standard KTV categories when possible.
pub fn normalize_language(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    if lower.is_empty() {
        return String::new();
    }
    match lower.as_str() {
        "mandarin" | "chinese" | "zh" | "zh-cn" | "zh-tw" | "zh-hans" | "zh-hant" | "國語"
        | "華語" | "中文" | "普通話" => "Mandarin".to_string(),
        "cantonese" | "yue" | "zh-hk" | "粵語" | "廣東話" => "Cantonese".to_string(),
        "english" | "en" | "英文" | "英語" => "English".to_string(),
        "japanese" | "ja" | "jp" | "日文" | "日語" => "Japanese".to_string(),
        "korean" | "ko" | "kr" | "韓文" | "韓語" => "Korean".to_string(),
        "taiwanese" | "hokkien" | "nan" | "台語" | "臺語" | "閩南語" => {
            "Taiwanese".to_string()
        }
        "other" | "其他" => "Other".to_string(),
        _ => {
            // Preserve capitalized custom label if it's already a clean word
            let trimmed = raw.trim();
            if STANDARD_LANGUAGES
                .iter()
                .any(|s| s.eq_ignore_ascii_case(trimmed))
            {
                STANDARD_LANGUAGES
                    .iter()
                    .find(|s| s.eq_ignore_ascii_case(trimmed))
                    .unwrap()
                    .to_string()
            } else {
                "Other".to_string()
            }
        }
    }
}

/// Strips optional markdown code fences around a JSON object.
pub fn extract_json_payload(raw: &str) -> &str {
    let trimmed = raw.trim();
    let without_fence = if let Some(rest) = trimmed.strip_prefix("```") {
        let rest = rest
            .strip_prefix("json")
            .or_else(|| rest.strip_prefix("JSON"))
            .unwrap_or(rest);
        rest.trim().strip_suffix("```").unwrap_or(rest).trim()
    } else {
        trimmed
    };
    if let (Some(start), Some(end)) = (without_fence.find('{'), without_fence.rfind('}')) {
        if start <= end {
            return &without_fence[start..=end];
        }
    }
    without_fence
}

pub async fn parse_song_metadata(
    config: &AiConfig,
    raw_title: &str,
    raw_uploader: &str,
) -> Result<ParsedSongMetadata, AiError> {
    if !config.is_configured() {
        return Err(AiError::NotConfigured);
    }

    let endpoint = format!(
        "{}/chat/completions",
        config.base_url.trim().trim_end_matches('/')
    );
    let system_prompt = "\
You are a karaoke song metadata parser. Given a YouTube video title and channel/uploader name, extract the clean song metadata and return ONLY a JSON object with keys: \"title\", \"artist\", \"language\".
Rules:
- \"title\": Clean song title. Remove tags like [KTV], (Official MV), (Lyrics), 歌詞, 動態歌詞, 伴奏, Karaoke, HD, 4K, etc.
- \"artist\": Original singer or band name (not the YouTube KTV channel name unless the channel is the artist). Leave empty string \"\" if unknown.
- \"language\": Must be one of: Mandarin, Cantonese, English, Japanese, Korean, Taiwanese, Other.";

    let user_prompt = format!(
        "Video Title: {}\nUploader/Channel: {}",
        raw_title.trim(),
        raw_uploader.trim()
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()?;

    let mut req = client.post(&endpoint).json(&json!({
        "model": config.model.trim(),
        "temperature": 0.1,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]
    }));

    let api_key = config.api_key.trim();
    if !api_key.is_empty() {
        req = req.bearer_auth(api_key);
    }

    let resp = req.send().await?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(AiError::ApiStatus {
            status: status.as_u16(),
            body,
        });
    }

    let body: serde_json::Value = resp.json().await?;
    let content = body
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AiError::Parse("missing choices[0].message.content".to_string()))?;

    let json_str = extract_json_payload(content);
    let parsed: ParsedSongMetadata =
        serde_json::from_str(json_str).map_err(|e| AiError::Parse(e.to_string()))?;

    Ok(ParsedSongMetadata {
        title: if parsed.title.trim().is_empty() {
            raw_title.trim().to_string()
        } else {
            parsed.title.trim().to_string()
        },
        artist: parsed.artist.trim().to_string(),
        language: normalize_language(&parsed.language),
    })
}

/// Verifies connectivity, credentials, and model availability against an OpenAI-compatible endpoint.
pub async fn test_connection(config: &AiConfig) -> Result<String, AiError> {
    if !config.is_configured() {
        return Err(AiError::NotConfigured);
    }

    let endpoint = format!(
        "{}/chat/completions",
        config.base_url.trim().trim_end_matches('/')
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()?;

    let mut req = client.post(&endpoint).json(&json!({
        "model": config.model.trim(),
        "messages": [
            { "role": "user", "content": "Reply with OK." }
        ]
    }));

    let api_key = config.api_key.trim();
    if !api_key.is_empty() {
        req = req.bearer_auth(api_key);
    }

    let resp = req.send().await?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(AiError::ApiStatus {
            status: status.as_u16(),
            body,
        });
    }

    let body: serde_json::Value = resp.json().await?;
    let content = body
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .ok_or_else(|| AiError::Parse("missing choices[0].message.content".to_string()))?;

    Ok(content.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_json_from_markdown_fence() {
        let raw = "```json\n{\"title\": \"稻香\", \"artist\": \"周杰倫\", \"language\": \"Mandarin\"}\n```";
        let extracted = extract_json_payload(raw);
        let parsed: ParsedSongMetadata = serde_json::from_str(extracted).unwrap();
        assert_eq!(parsed.title, "稻香");
        assert_eq!(parsed.artist, "周杰倫");
        assert_eq!(parsed.language, "Mandarin");
    }

    #[test]
    fn normalizes_languages() {
        assert_eq!(normalize_language("zh-TW"), "Mandarin");
        assert_eq!(normalize_language("國語"), "Mandarin");
        assert_eq!(normalize_language("粵語"), "Cantonese");
        assert_eq!(normalize_language("english"), "English");
        assert_eq!(normalize_language("ja"), "Japanese");
        assert_eq!(normalize_language("韓語"), "Korean");
        assert_eq!(normalize_language("台語"), "Taiwanese");
        assert_eq!(normalize_language("French"), "Other");
    }
}
