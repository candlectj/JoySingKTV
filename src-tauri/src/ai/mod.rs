use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
use thiserror::Error;
use tracing::{info, warn};

use crate::db::{self, NewAiLog};
use crate::state::ServerEvent;

const MAX_PREVIEW_BYTES: usize = 4096;

#[derive(Clone)]
pub struct AiObserver {
    pub db: sqlx::SqlitePool,
    pub events: tokio::sync::broadcast::Sender<ServerEvent>,
}

#[derive(Debug, Clone, Default)]
struct AiUsage {
    prompt_tokens: Option<i64>,
    completion_tokens: Option<i64>,
    total_tokens: Option<i64>,
}

#[derive(Debug, Clone)]
struct ChatCompletionResponse {
    content: String,
    usage: AiUsage,
}

pub fn truncate_preview(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}... [truncated]", &text[..end])
}

async fn record_observation(observer: Option<&AiObserver>, entry: NewAiLog) {
    if entry.status == "error" {
        warn!(
            kind = %entry.kind,
            operation = %entry.operation,
            model = %entry.model,
            duration_ms = entry.duration_ms,
            error = ?entry.error_message,
            "AI call failed"
        );
    } else {
        info!(
            kind = %entry.kind,
            operation = %entry.operation,
            model = %entry.model,
            duration_ms = entry.duration_ms,
            total_tokens = ?entry.total_tokens,
            "AI call completed"
        );
    }

    let Some(obs) = observer else {
        return;
    };

    match db::insert_ai_log(&obs.db, &entry).await {
        Ok(row) => {
            let _ = obs.events.send(ServerEvent::AiLogAdded(row));
        }
        Err(err) => {
            warn!("failed to persist AI log: {err}");
        }
    }
}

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
    pub fn from_settings(all: &std::collections::HashMap<String, String>) -> Self {
        let get = |key: &str| all.get(key).cloned().unwrap_or_default();
        Self {
            base_url: get("ai_base_url"),
            api_key: get("ai_api_key"),
            model: get("ai_model"),
        }
    }

    pub fn is_configured(&self) -> bool {
        !self.base_url.trim().is_empty() && !self.model.trim().is_empty()
    }
}

fn shared_http_client() -> &'static reqwest::Client {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .build()
            .expect("failed to build shared AI HTTP client")
    })
}

#[derive(Debug, Clone)]
pub struct SttConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

impl SttConfig {
    pub fn from_settings(all: &std::collections::HashMap<String, String>) -> Self {
        let base_url = all
            .get("ai_stt_base_url")
            .map(String::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| all.get("ai_base_url").map(String::as_str).map(str::trim))
            .unwrap_or("")
            .to_string();
        let api_key = all
            .get("ai_stt_api_key")
            .map(String::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| all.get("ai_api_key").map(String::as_str).map(str::trim))
            .unwrap_or("")
            .to_string();
        let model = all
            .get("ai_stt_model")
            .map(String::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("qwen/qwen3-asr-1.7b")
            .to_string();
        Self {
            base_url,
            api_key,
            model,
        }
    }

    pub fn is_configured(&self) -> bool {
        !self.base_url.trim().is_empty() && !self.model.trim().is_empty()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VoiceQueueIntent {
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub singer: Option<String>,
    #[serde(default)]
    pub insert_next: bool,
    #[serde(default)]
    pub key_shift: Option<i32>,
    #[serde(default)]
    pub youtube_query: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CustomMetadataField {
    pub key: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ParsedSongMetadata {
    pub title: String,
    pub artist: String,
    pub language: String,
    #[serde(default)]
    pub artist_type: String,
    #[serde(default)]
    pub custom: BTreeMap<String, String>,
}

pub fn default_custom_fields() -> Vec<CustomMetadataField> {
    vec![
        CustomMetadataField {
            key: "genre".to_string(),
            label: "Genre".to_string(),
            description: "Music genre or style (e.g. Pop, Ballad, Rock, R&B, Hip-Hop, OST, Anime)"
                .to_string(),
        },
        CustomMetadataField {
            key: "vocal_type".to_string(),
            label: "Vocal Type".to_string(),
            description: "Must be one of: Solo, Duet".to_string(),
        },
    ]
}

pub fn parse_custom_schema(raw: &str) -> Vec<CustomMetadataField> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let parsed: Vec<CustomMetadataField> = match serde_json::from_str(trimmed) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    parsed
        .into_iter()
        .filter_map(|mut f| {
            let key = f.key.trim().to_string();
            if key.is_empty()
                || matches!(
                    key.to_ascii_lowercase().as_str(),
                    "title" | "artist" | "language"
                )
            {
                return None;
            }
            f.key = key;
            f.label = f.label.trim().to_string();
            f.description = f.description.trim().to_string();
            Some(f)
        })
        .collect()
}

pub fn build_system_prompt(custom_fields: &[CustomMetadataField]) -> String {
    let mut keys = vec![
        "\"title\"".to_string(),
        "\"artist\"".to_string(),
        "\"language\"".to_string(),
        "\"artist_type\"".to_string(),
    ];
    for field in custom_fields {
        keys.push(format!("\"{}\"", field.key));
    }

    let mut prompt = format!(
        "You are a karaoke song metadata parser. Given a YouTube video title and channel/uploader name, extract the clean song metadata and return ONLY a JSON object with keys: {}.\n\
Rules:\n\
- \"title\": Clean song title. Remove tags like [KTV], (Official MV), (Lyrics), 歌詞, 動態歌詞, 伴奏, Karaoke, HD, 4K, etc.\n\
- \"artist\": Original singer or band name (not the YouTube KTV channel name unless the channel is the artist). Leave empty string \"\" if unknown.\n\
- \"language\": Must be one of: Mandarin, Cantonese, English, Japanese, Korean, Taiwanese, Other.\n\
- \"artist_type\": Performer gender/type, must be one of: Male, Female, Group, Other, or \"\" if unknown.\n\
- For Chinese text in \"title\", \"artist\", or any custom metadata fields, always use Traditional Chinese (繁體中文). Preserve English/Japanese/Korean text as-is.",
        keys.join(", ")
    );

    for field in custom_fields {
        let desc = if field.description.is_empty() {
            if field.label.is_empty() {
                "Extract this metadata value as a short string, or \"\" if unknown.".to_string()
            } else {
                format!(
                    "Extract {} as a short string, or \"\" if unknown.",
                    field.label
                )
            }
        } else {
            field.description.clone()
        };
        prompt.push_str(&format!("\n- \"{}\": {}", field.key, desc));
    }

    prompt
}

fn json_value_to_clean_string(val: &serde_json::Value) -> String {
    match val {
        serde_json::Value::String(s) => s.trim().to_string(),
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}

pub fn parse_ai_response_json(
    raw_content: &str,
    raw_title: &str,
    custom_fields: &[CustomMetadataField],
) -> Result<ParsedSongMetadata, AiError> {
    let json_str = extract_json_payload(raw_content);
    let obj: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(json_str).map_err(|e| AiError::Parse(e.to_string()))?;

    let title_val = obj
        .get("title")
        .map(json_value_to_clean_string)
        .unwrap_or_default();
    let artist_val = obj
        .get("artist")
        .map(json_value_to_clean_string)
        .unwrap_or_default();
    let lang_val = obj
        .get("language")
        .map(json_value_to_clean_string)
        .unwrap_or_default();
    let artist_type_val = obj
        .get("artist_type")
        .map(json_value_to_clean_string)
        .unwrap_or_default();

    let mut custom = BTreeMap::new();
    for field in custom_fields {
        if let Some(val) = obj.get(&field.key) {
            let s = json_value_to_clean_string(val);
            if !s.is_empty() {
                custom.insert(field.key.clone(), s);
            }
        }
    }

    Ok(ParsedSongMetadata {
        title: if title_val.is_empty() {
            raw_title.trim().to_string()
        } else {
            title_val
        },
        artist: artist_val,
        language: normalize_language(&lang_val),
        artist_type: crate::db::normalize_artist_type(&artist_type_val),
        custom,
    })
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
        _ => "Other".to_string(),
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

async fn post_chat_completion(
    config: &AiConfig,
    system_prompt: Option<&str>,
    user_prompt: &str,
    temperature: f64,
    timeout_secs: u64,
) -> Result<ChatCompletionResponse, AiError> {
    if !config.is_configured() {
        return Err(AiError::NotConfigured);
    }

    let endpoint = format!(
        "{}/chat/completions",
        config.base_url.trim().trim_end_matches('/')
    );

    let mut messages = Vec::new();
    if let Some(sys) = system_prompt {
        messages.push(json!({ "role": "system", "content": sys }));
    }
    messages.push(json!({ "role": "user", "content": user_prompt }));

    let mut req = shared_http_client()
        .post(&endpoint)
        .timeout(Duration::from_secs(timeout_secs))
        .json(&json!({
        "model": config.model.trim(),
        "temperature": temperature,
        "messages": messages,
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

    let usage = AiUsage {
        prompt_tokens: body
            .pointer("/usage/prompt_tokens")
            .and_then(|v| v.as_i64()),
        completion_tokens: body
            .pointer("/usage/completion_tokens")
            .and_then(|v| v.as_i64()),
        total_tokens: body.pointer("/usage/total_tokens").and_then(|v| v.as_i64()),
    };

    Ok(ChatCompletionResponse {
        content: content.trim().to_string(),
        usage,
    })
}

#[allow(clippy::too_many_arguments)]
async fn execute_observed_chat<T, F>(
    observer: Option<&AiObserver>,
    operation: &str,
    config: &AiConfig,
    system_prompt: Option<&str>,
    user_prompt: &str,
    temperature: f64,
    timeout_secs: u64,
    parse_fn: F,
) -> Result<T, AiError>
where
    F: FnOnce(&str) -> Result<T, AiError>,
{
    let started = Instant::now();
    let combined_input = match system_prompt {
        Some(sys) => format!("[system]\n{sys}\n\n[user]\n{user_prompt}"),
        None => user_prompt.to_string(),
    };
    let input_preview = Some(truncate_preview(&combined_input, MAX_PREVIEW_BYTES));
    let provider = config.base_url.trim().trim_end_matches('/').to_string();
    let model = config.model.trim().to_string();

    let resp_result = post_chat_completion(
        config,
        system_prompt,
        user_prompt,
        temperature,
        timeout_secs,
    )
    .await;
    let duration_ms = started.elapsed().as_millis() as i64;

    match resp_result {
        Ok(resp) => {
            let output_preview = Some(truncate_preview(&resp.content, MAX_PREVIEW_BYTES));
            match parse_fn(&resp.content) {
                Ok(parsed) => {
                    record_observation(
                        observer,
                        NewAiLog {
                            kind: "llm".to_string(),
                            operation: operation.to_string(),
                            provider,
                            model,
                            status: "ok".to_string(),
                            duration_ms,
                            prompt_tokens: resp.usage.prompt_tokens,
                            completion_tokens: resp.usage.completion_tokens,
                            total_tokens: resp.usage.total_tokens,
                            input_preview,
                            output_preview,
                            error_message: None,
                        },
                    )
                    .await;
                    Ok(parsed)
                }
                Err(err) => {
                    record_observation(
                        observer,
                        NewAiLog {
                            kind: "llm".to_string(),
                            operation: operation.to_string(),
                            provider,
                            model,
                            status: "error".to_string(),
                            duration_ms,
                            prompt_tokens: resp.usage.prompt_tokens,
                            completion_tokens: resp.usage.completion_tokens,
                            total_tokens: resp.usage.total_tokens,
                            input_preview,
                            output_preview,
                            error_message: Some(err.to_string()),
                        },
                    )
                    .await;
                    Err(err)
                }
            }
        }
        Err(err) => {
            record_observation(
                observer,
                NewAiLog {
                    kind: "llm".to_string(),
                    operation: operation.to_string(),
                    provider,
                    model,
                    status: "error".to_string(),
                    duration_ms,
                    prompt_tokens: None,
                    completion_tokens: None,
                    total_tokens: None,
                    input_preview,
                    output_preview: None,
                    error_message: Some(err.to_string()),
                },
            )
            .await;
            Err(err)
        }
    }
}

pub async fn parse_song_metadata(
    config: &AiConfig,
    raw_title: &str,
    raw_uploader: &str,
    custom_fields: &[CustomMetadataField],
    observer: Option<&AiObserver>,
) -> Result<ParsedSongMetadata, AiError> {
    let system_prompt = build_system_prompt(custom_fields);
    let user_prompt = format!(
        "Video Title: {}\nUploader/Channel: {}",
        raw_title.trim(),
        raw_uploader.trim()
    );
    execute_observed_chat(
        observer,
        "parse_song_metadata",
        config,
        Some(&system_prompt),
        &user_prompt,
        0.1,
        20,
        |content| parse_ai_response_json(content, raw_title, custom_fields),
    )
    .await
}

/// Verifies connectivity, credentials, and model availability against an OpenAI-compatible endpoint.
pub async fn test_connection(
    config: &AiConfig,
    observer: Option<&AiObserver>,
) -> Result<String, AiError> {
    execute_observed_chat(
        observer,
        "test_connection",
        config,
        None,
        "Reply with OK.",
        0.0,
        15,
        |content| Ok(content.to_string()),
    )
    .await
}

/// Transcribes spoken audio bytes via an OpenAI-compatible `/audio/transcriptions` endpoint.
pub async fn transcribe_audio(
    config: &SttConfig,
    audio_bytes: Vec<u8>,
    filename: &str,
    mime_type: &str,
    observer: Option<&AiObserver>,
) -> Result<String, AiError> {
    let started = Instant::now();
    let provider = config.base_url.trim().trim_end_matches('/').to_string();
    let model = config.model.trim().to_string();
    let audio_len = audio_bytes.len();

    let safe_name = if filename.trim().is_empty() {
        "voice.webm".to_string()
    } else {
        filename.trim().to_string()
    };
    let safe_mime = if mime_type.trim().is_empty() {
        "audio/webm"
    } else {
        mime_type.trim()
    };
    let input_preview = Some(format!(
        "audio file: {safe_name} ({safe_mime}, {audio_len} bytes)"
    ));

    let result: Result<String, AiError> = async {
        if !config.is_configured() {
            return Err(AiError::NotConfigured);
        }

        let endpoint = format!(
            "{}/audio/transcriptions",
            config.base_url.trim().trim_end_matches('/')
        );

        let part = reqwest::multipart::Part::bytes(audio_bytes)
            .file_name(safe_name)
            .mime_str(safe_mime)
            .map_err(|e| AiError::Parse(e.to_string()))?;

        let form = reqwest::multipart::Form::new()
            .part("file", part)
            .text("model", config.model.trim().to_string());

        let mut req = shared_http_client()
            .post(&endpoint)
            .timeout(Duration::from_secs(30))
            .multipart(form);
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

        let raw_text = resp.text().await?;
        let transcript = if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw_text) {
            val.get("text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        } else {
            raw_text.trim().to_string()
        };

        if transcript.is_empty() {
            return Err(AiError::Parse(
                "STT returned an empty transcription".to_string(),
            ));
        }
        Ok(transcript)
    }
    .await;

    let duration_ms = started.elapsed().as_millis() as i64;
    match &result {
        Ok(transcript) => {
            record_observation(
                observer,
                NewAiLog {
                    kind: "stt".to_string(),
                    operation: "transcribe_audio".to_string(),
                    provider,
                    model,
                    status: "ok".to_string(),
                    duration_ms,
                    prompt_tokens: None,
                    completion_tokens: None,
                    total_tokens: None,
                    input_preview,
                    output_preview: Some(truncate_preview(transcript, MAX_PREVIEW_BYTES)),
                    error_message: None,
                },
            )
            .await;
        }
        Err(err) => {
            record_observation(
                observer,
                NewAiLog {
                    kind: "stt".to_string(),
                    operation: "transcribe_audio".to_string(),
                    provider,
                    model,
                    status: "error".to_string(),
                    duration_ms,
                    prompt_tokens: None,
                    completion_tokens: None,
                    total_tokens: None,
                    input_preview,
                    output_preview: None,
                    error_message: Some(err.to_string()),
                },
            )
            .await;
        }
    }

    result
}

pub fn build_voice_intent_prompt() -> &'static str {
    "You are a karaoke voice-command parser. Given a user's spoken or typed song request (in any language, e.g. English, Mandarin, Cantonese, Taiwanese, Japanese, Korean), extract the structured intent and return ONLY a JSON object with keys: \"title\", \"artist\", \"singer\", \"insert_next\", \"key_shift\", \"youtube_query\".\n\
Rules:\n\
- \"title\": Clean song title without command words like \"queue\", \"play\", \"add\", \"點歌\", \"點一首\", \"插播\", \"幫我點\". If the request is in Chinese, use natural Traditional Chinese (unless the official song title is English/Japanese/Korean).\n\
- \"artist\": Original singer or band name if mentioned, else \"\".\n\
- \"singer\": The KTV participant who wants to sing (e.g. \"Alice\", \"小明\") if explicitly mentioned (like \"for Alice\", \"給小明唱\"), else null.\n\
- \"insert_next\": Boolean. true if the user asked to play next / priority / cut in line (e.g. \"play next\", \"next\", \"priority\", \"插播\", \"優先\"), else false.\n\
- \"key_shift\": Integer from -6 to 6 if the user requested a pitch/key change (e.g. \"up 2\", \"升2個key\", \"降一調\" -> -1, \"original key\" -> 0), else null.\n\
- \"youtube_query\": A clean YouTube search query with the artist (if known) and song title (e.g. \"周杰倫 晴天\" or \"Ed Sheeran Perfect\"). Do not append \"KTV\" or \"karaoke\" unless the user specifically asked for a version like \"MV\" or \"live\"."
}

pub fn parse_voice_intent_json(
    raw_content: &str,
    fallback_transcript: &str,
) -> Result<VoiceQueueIntent, AiError> {
    let json_str = extract_json_payload(raw_content);
    let obj: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(json_str).map_err(|e| AiError::Parse(e.to_string()))?;

    let title = obj
        .get("title")
        .map(json_value_to_clean_string)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback_transcript.trim().to_string());

    if title.is_empty() {
        return Err(AiError::Parse("could not determine song title".to_string()));
    }

    let artist = obj
        .get("artist")
        .map(json_value_to_clean_string)
        .unwrap_or_default();

    let singer = obj
        .get("singer")
        .filter(|v| !v.is_null())
        .map(json_value_to_clean_string)
        .filter(|s| !s.is_empty());

    let insert_next = obj
        .get("insert_next")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let key_shift = obj
        .get("key_shift")
        .and_then(|v| {
            v.as_i64()
                .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
        })
        .map(|k| (k as i32).clamp(-6, 6));

    let mut youtube_query = obj
        .get("youtube_query")
        .map(json_value_to_clean_string)
        .unwrap_or_default();
    if youtube_query.is_empty() {
        youtube_query = if artist.is_empty() {
            title.clone()
        } else {
            format!("{artist} {title}")
        };
    }

    Ok(VoiceQueueIntent {
        title,
        artist,
        singer,
        insert_next,
        key_shift,
        youtube_query,
    })
}

pub async fn parse_voice_intent(
    config: &AiConfig,
    transcript: &str,
    observer: Option<&AiObserver>,
) -> Result<VoiceQueueIntent, AiError> {
    let trimmed = transcript.trim();
    if trimmed.is_empty() {
        return Err(AiError::Parse("voice transcript is empty".to_string()));
    }
    execute_observed_chat(
        observer,
        "parse_voice_intent",
        config,
        Some(build_voice_intent_prompt()),
        trimmed,
        0.1,
        20,
        |content| parse_voice_intent_json(content, trimmed),
    )
    .await
}

pub fn parse_youtube_pick_json(raw_content: &str, len: usize) -> Result<usize, AiError> {
    if len == 0 {
        return Err(AiError::Parse(
            "no YouTube results to pick from".to_string(),
        ));
    }
    let json_str = extract_json_payload(raw_content);
    let obj: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(json_str).map_err(|e| AiError::Parse(e.to_string()))?;
    let idx =
        obj.get("selected_index")
            .and_then(|v| v.as_u64())
            .ok_or_else(|| AiError::Parse("missing selected_index".to_string()))? as usize;
    if idx >= len {
        return Err(AiError::Parse(format!(
            "selected_index {idx} out of bounds ({len})"
        )));
    }
    Ok(idx)
}

pub async fn pick_best_youtube_result(
    config: &AiConfig,
    intent: &VoiceQueueIntent,
    results: &[crate::downloader::YoutubeSearchResult],
    observer: Option<&AiObserver>,
) -> usize {
    if results.len() <= 1 || !config.is_configured() {
        return 0;
    }

    let candidates: Vec<String> = results
        .iter()
        .enumerate()
        .map(|(i, r)| {
            format!(
                "{i}: title=\"{}\" | uploader=\"{}\" | duration={}s",
                r.title, r.uploader, r.duration_sec
            )
        })
        .collect();

    let system_prompt = "You are a karaoke YouTube result selector. Given a requested song and a numbered list of YouTube search results, return ONLY a JSON object {\"selected_index\": <int>} for the best match.\n\
Prefer KTV / karaoke / instrumental / lyrics versions that accurately match the song title and artist, with normal song duration (typically 2-7 minutes). Avoid reaction videos, covers by unrelated amateurs if an official/KTV version exists, shorts, or 1-hour compilations.";

    let user_prompt = format!(
        "Requested Title: {}\nRequested Artist: {}\nCandidates:\n{}",
        intent.title,
        intent.artist,
        candidates.join("\n")
    );

    execute_observed_chat(
        observer,
        "pick_best_youtube_result",
        config,
        Some(system_prompt),
        &user_prompt,
        0.0,
        15,
        |raw| parse_youtube_pick_json(raw, results.len()),
    )
    .await
    .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_json_from_markdown_fence() {
        let raw = "```json\n{\"title\": \"稻香\", \"artist\": \"周杰倫\", \"language\": \"Mandarin\", \"genre\": \"Pop\", \"vocal_type\": \"Solo\"}\n```";
        let fields = default_custom_fields();
        let parsed = parse_ai_response_json(raw, "fallback", &fields).unwrap();
        assert_eq!(parsed.title, "稻香");
        assert_eq!(parsed.artist, "周杰倫");
        assert_eq!(parsed.language, "Mandarin");
        assert_eq!(parsed.custom.get("genre").map(String::as_str), Some("Pop"));
        assert_eq!(
            parsed.custom.get("vocal_type").map(String::as_str),
            Some("Solo")
        );
    }

    #[test]
    fn builds_system_prompt_with_custom_fields() {
        let fields = default_custom_fields();
        let prompt = build_system_prompt(&fields);
        assert!(prompt.contains("\"genre\""));
        assert!(prompt.contains("\"vocal_type\""));
        assert!(prompt.contains("Solo, Duet"));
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

    #[test]
    fn parses_voice_intent_and_clamps_key() {
        let raw = r#"```json
        {
          "title": "晴天",
          "artist": "周杰倫",
          "singer": "Alice",
          "insert_next": true,
          "key_shift": 9,
          "youtube_query": ""
        }
        ```"#;
        let intent = parse_voice_intent_json(raw, "幫Alice插播周杰倫的晴天升9個key").unwrap();
        assert_eq!(intent.title, "晴天");
        assert_eq!(intent.artist, "周杰倫");
        assert_eq!(intent.singer.as_deref(), Some("Alice"));
        assert!(intent.insert_next);
        assert_eq!(intent.key_shift, Some(6));
        assert_eq!(intent.youtube_query, "周杰倫 晴天");
    }

    #[test]
    fn parses_youtube_pick_within_bounds() {
        assert_eq!(
            parse_youtube_pick_json(r#"{"selected_index": 2}"#, 5).unwrap(),
            2
        );
        assert!(parse_youtube_pick_json(r#"{"selected_index": 5}"#, 5).is_err());
    }

    #[test]
    fn resolves_stt_config_with_fallbacks() {
        let mut map = std::collections::HashMap::new();
        map.insert("ai_base_url".into(), "https://api.openai.com/v1".into());
        map.insert("ai_api_key".into(), "sk-main".into());
        let cfg = SttConfig::from_settings(&map);
        assert_eq!(cfg.base_url, "https://api.openai.com/v1");
        assert_eq!(cfg.api_key, "sk-main");
        assert_eq!(cfg.model, "qwen/qwen3-asr-1.7b");

        map.insert("ai_stt_base_url".into(), "http://localhost:8000/v1".into());
        map.insert("ai_stt_model".into(), "large-v3".into());
        let cfg2 = SttConfig::from_settings(&map);
        assert_eq!(cfg2.base_url, "http://localhost:8000/v1");
        assert_eq!(cfg2.api_key, "sk-main");
        assert_eq!(cfg2.model, "large-v3");
    }

    #[test]
    fn truncates_multibyte_previews_safely() {
        let s = "周杰倫晴天"; // 15 bytes (3 bytes per char)
        assert_eq!(truncate_preview(s, 15), s);
        let truncated = truncate_preview(s, 7);
        assert!(truncated.starts_with("周杰"));
        assert!(truncated.ends_with("... [truncated]"));
    }
}
