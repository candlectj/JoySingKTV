use std::process::Stdio;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tracing::{error, info};
use uuid::Uuid;

use crate::db;
use crate::settings::{apply_no_window, resolve_media_dir};
use crate::state::{AppState, DownloadJobView, ServerEvent};

#[derive(Debug, Error)]
pub enum DownloadError {
    #[error("failed to execute yt-dlp: {0}")]
    Spawn(#[from] std::io::Error),
    #[error("yt-dlp failed: {0}")]
    ProcessFailed(String),
    #[error("failed to parse yt-dlp metadata: {0}")]
    Parse(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YoutubeProbeResult {
    pub url: String,
    pub title: String,
    pub artist: String,
    pub duration_sec: i64,
    pub thumbnail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct YoutubeSearchResult {
    pub id: String,
    pub url: String,
    pub title: String,
    pub uploader: String,
    pub duration_sec: i64,
    pub thumbnail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct YoutubePreviewResult {
    pub url: String,
    pub video_url: String,
    pub audio_url: Option<String>,
}

pub fn parse_probe_json(url: &str, raw_json: &str) -> Result<YoutubeProbeResult, DownloadError> {
    let val: Value =
        serde_json::from_str(raw_json).map_err(|e| DownloadError::Parse(e.to_string()))?;

    let title = val
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Untitled")
        .trim()
        .to_string();
    let artist = val
        .get("artist")
        .or_else(|| val.get("uploader"))
        .or_else(|| val.get("channel"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let duration_sec = val
        .get("duration")
        .and_then(|v| v.as_f64())
        .map(|d| d.round() as i64)
        .unwrap_or(0);
    let thumbnail = val
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .map(ToString::to_string);

    Ok(YoutubeProbeResult {
        url: url.to_string(),
        title,
        artist,
        duration_sec,
        thumbnail,
    })
}

fn strip_ansi(input: &str) -> std::borrow::Cow<'_, str> {
    if !input.contains('\x1b') {
        return std::borrow::Cow::Borrowed(input);
    }
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for nc in chars.by_ref() {
                    if nc.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    std::borrow::Cow::Owned(out)
}

pub fn parse_progress_line(line: &str) -> Option<(f64, String, String)> {
    let clean = strip_ansi(line);
    let payload = clean.trim().strip_prefix("download:")?;
    let parts: Vec<&str> = payload.split('|').collect();
    if parts.len() >= 6 {
        let downloaded = parts[0].trim().parse::<f64>().ok();
        let total = parts[1]
            .trim()
            .parse::<f64>()
            .ok()
            .or_else(|| parts[2].trim().parse::<f64>().ok());
        let percent_raw = parts[3].trim().trim_end_matches('%');
        let percent = percent_raw
            .parse::<f64>()
            .ok()
            .or_else(|| match (downloaded, total) {
                (Some(d), Some(t)) if t > 0.0 => Some((d / t) * 100.0),
                _ => None,
            })?;
        let speed = parts[4].trim().to_string();
        let eta = parts[5].trim().to_string();
        return Some((percent.clamp(0.0, 100.0), speed, eta));
    }
    if !parts.is_empty() {
        let percent_raw = parts[0].trim().trim_end_matches('%');
        let percent = percent_raw.parse::<f64>().ok()?;
        let speed = parts.get(1).copied().unwrap_or("").trim().to_string();
        let eta = parts.get(2).copied().unwrap_or("").trim().to_string();
        return Some((percent.clamp(0.0, 100.0), speed, eta));
    }
    None
}

pub(crate) fn find_on_path(bin: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(bin);
        if candidate.is_file() {
            return true;
        }
        #[cfg(windows)]
        {
            for ext in ["exe", "cmd", "bat"] {
                if dir.join(format!("{bin}.{ext}")).is_file() {
                    return true;
                }
            }
        }
    }
    false
}

/// Returns `--js-runtimes <name>` arguments for yt-dlp when a non-deno JS runtime
/// is available on PATH (recent yt-dlp only enables deno by default, causing 403s
/// on YouTube when only Node.js/Bun/QuickJS is installed).
fn detect_js_runtime_args() -> Vec<String> {
    if find_on_path("deno") {
        return Vec::new();
    }
    for runtime in ["node", "bun", "qjs"] {
        if find_on_path(runtime) {
            return vec!["--js-runtimes".to_string(), runtime.to_string()];
        }
    }
    Vec::new()
}

pub async fn probe_youtube(
    ytdlp_bin: &str,
    url: &str,
) -> Result<YoutubeProbeResult, DownloadError> {
    let mut cmd = Command::new(ytdlp_bin);
    cmd.args(detect_js_runtime_args())
        .args(["--dump-single-json", "--no-playlist", url])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let output = cmd.output().await?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(DownloadError::ProcessFailed(stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_probe_json(url, &stdout)
}

pub fn parse_search_json(raw_json: &str) -> Result<Vec<YoutubeSearchResult>, DownloadError> {
    let val: Value =
        serde_json::from_str(raw_json).map_err(|e| DownloadError::Parse(e.to_string()))?;

    let Some(entries) = val.get("entries").and_then(|v| v.as_array()) else {
        return Ok(Vec::new());
    };

    let mut results = Vec::with_capacity(entries.len());
    for entry in entries {
        let id = entry
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let url = entry
            .get("webpage_url")
            .or_else(|| entry.get("url"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| {
                if s.starts_with("http://") || s.starts_with("https://") {
                    s.to_string()
                } else {
                    format!("https://www.youtube.com/watch?v={s}")
                }
            })
            .or_else(|| {
                if id.is_empty() {
                    None
                } else {
                    Some(format!("https://www.youtube.com/watch?v={id}"))
                }
            });

        let Some(url) = url else {
            continue;
        };

        let title = entry
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled")
            .trim()
            .to_string();
        let uploader = entry
            .get("uploader")
            .or_else(|| entry.get("channel"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let duration_sec = entry
            .get("duration")
            .and_then(|v| v.as_f64())
            .map(|d| d.round() as i64)
            .unwrap_or(0);
        let thumbnail = entry
            .get("thumbnail")
            .and_then(|v| v.as_str())
            .map(ToString::to_string)
            .or_else(|| {
                entry
                    .get("thumbnails")
                    .and_then(|v| v.as_array())
                    .and_then(|arr| arr.last())
                    .and_then(|t| t.get("url"))
                    .and_then(|v| v.as_str())
                    .map(ToString::to_string)
            });

        results.push(YoutubeSearchResult {
            id,
            url,
            title,
            uploader,
            duration_sec,
            thumbnail,
        });
    }

    Ok(results)
}

pub const DEFAULT_SEARCH_LIMIT: usize = 20;

pub fn parse_active_filters(raw: Option<&str>) -> Vec<String> {
    let default_filters = || vec!["Karaoke".to_string()];
    let Some(raw) = raw else {
        return default_filters();
    };
    let Ok(items) = serde_json::from_str::<Vec<String>>(raw) else {
        return default_filters();
    };
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if seen.insert(lower) {
            out.push(trimmed.to_string());
        }
    }
    out
}

pub fn build_filtered_youtube_query(query: &str, active_filters: &[String]) -> String {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let mut parts = vec![trimmed.to_string()];
    let mut query_lower = trimmed.to_lowercase();
    for filter in active_filters {
        let f = filter.trim();
        if f.is_empty() {
            continue;
        }
        let f_lower = f.to_lowercase();
        if !query_lower.contains(&f_lower) {
            parts.push(f.to_string());
            query_lower.push(' ');
            query_lower.push_str(&f_lower);
        }
    }
    parts.join(" ")
}

pub async fn search_youtube_with_filters(
    ytdlp_bin: &str,
    query: &str,
    active_filters: &[String],
    limit: usize,
) -> Result<Vec<YoutubeSearchResult>, DownloadError> {
    let effective_query = build_filtered_youtube_query(query, active_filters);
    search_youtube(ytdlp_bin, &effective_query, limit).await
}

pub async fn search_youtube(
    ytdlp_bin: &str,
    query: &str,
    limit: usize,
) -> Result<Vec<YoutubeSearchResult>, DownloadError> {
    let clamped_limit = limit.clamp(1, 20);
    let search_expr = format!("ytsearch{clamped_limit}:{}", query.trim());

    let mut cmd = Command::new(ytdlp_bin);
    cmd.args([
        "--flat-playlist",
        "--dump-single-json",
        "--no-warnings",
        &search_expr,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let output = cmd.output().await?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(DownloadError::ProcessFailed(stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_search_json(&stdout)
}

pub fn parse_preview_stream_urls(
    raw_stdout: &str,
) -> Result<(String, Option<String>), DownloadError> {
    let urls: Vec<String> = raw_stdout
        .lines()
        .map(str::trim)
        .filter(|line| line.starts_with("http://") || line.starts_with("https://"))
        .map(ToString::to_string)
        .collect();

    let Some(video_url) = urls.first().cloned() else {
        return Err(DownloadError::Parse(
            "no playable stream URL returned".to_string(),
        ));
    };
    let audio_url = urls.get(1).cloned();
    Ok((video_url, audio_url))
}

pub async fn preview_youtube(
    ytdlp_bin: &str,
    url: &str,
) -> Result<YoutubePreviewResult, DownloadError> {
    let mut cmd = Command::new(ytdlp_bin);
    cmd.args(detect_js_runtime_args())
        .args([
        "-f",
        "best[ext=mp4][acodec!=none][vcodec!=none]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best",
        "--get-url",
        "--no-playlist",
        "--no-warnings",
        url,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let output = cmd.output().await?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(DownloadError::ProcessFailed(stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let (video_url, audio_url) = parse_preview_stream_urls(&stdout)?;
    Ok(YoutubePreviewResult {
        url: url.to_string(),
        video_url,
        audio_url,
    })
}

#[derive(Debug, Clone)]
pub struct AutoEnqueueOptions {
    pub singer_name: String,
    pub key_shift: Option<i32>,
    pub insert_next: bool,
}

#[allow(clippy::too_many_arguments)]
pub async fn start_download_with_enqueue(
    state: AppState,
    ytdlp_bin: String,
    ffmpeg_bin: Option<String>,
    url: String,
    title: String,
    artist: String,
    language: String,
    metadata_json: String,
    auto_enqueue: Option<AutoEnqueueOptions>,
) -> Result<DownloadJobView, DownloadError> {
    let job_id = Uuid::new_v4().to_string();
    let song_uuid = Uuid::new_v4().to_string();

    let configured_media = db::get_setting(&state.db, "media_dir").await.ok().flatten();
    let media_dir = resolve_media_dir(&state.base_dir, configured_media.as_deref());
    tokio::fs::create_dir_all(&media_dir).await?;
    let file_name = format!("{song_uuid}.mp4");
    let output_path = media_dir.join(&file_name);

    let job = DownloadJobView {
        job_id: job_id.clone(),
        url: url.clone(),
        title: title.clone(),
        artist: artist.clone(),
        language: language.clone(),
        metadata_json: metadata_json.clone(),
        status: "downloading".to_string(),
        percent: 0.0,
        speed: String::new(),
        eta: String::new(),
        error: None,
    };

    {
        let mut jobs = state.downloads.write().await;
        jobs.insert(0, job.clone());
    }
    state.broadcast(ServerEvent::DownloadProgress(job.clone()));

    tokio::spawn(async move {
        let result = run_download_job(
            &state,
            &job_id,
            &ytdlp_bin,
            ffmpeg_bin.as_deref(),
            &url,
            &title,
            &artist,
            &language,
            &metadata_json,
            &output_path,
            auto_enqueue.as_ref(),
        )
        .await;

        if let Err(err) = result {
            error!(%err, %job_id, "youtube download failed");
            update_job(&state, &job_id, |j| {
                j.status = "failed".to_string();
                j.error = Some(err.to_string());
            })
            .await;
        }
    });

    Ok(job)
}

fn build_ytdlp_format_selector(max_resolution: Option<&str>) -> String {
    match max_resolution.map(str::trim) {
        Some(h @ ("1080" | "720" | "480" | "360")) => format!(
            "bestvideo[vcodec^=avc1][height<={h}][ext=mp4]+bestaudio[acodec^=mp4a]/best[height<={h}][ext=mp4]/best[height<={h}]/best"
        ),
        _ => "bestvideo[vcodec^=avc1][ext=mp4]+bestaudio[acodec^=mp4a]/best[ext=mp4]/best"
            .to_string(),
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_download_job(
    state: &AppState,
    job_id: &str,
    ytdlp_bin: &str,
    ffmpeg_bin: Option<&str>,
    url: &str,
    title: &str,
    artist: &str,
    language: &str,
    metadata_json: &str,
    output_path: &std::path::Path,
    auto_enqueue: Option<&AutoEnqueueOptions>,
) -> Result<(), DownloadError> {
    let max_resolution = db::get_setting(&state.db, "yt_max_resolution")
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| "720".to_string());
    let format_selector = build_ytdlp_format_selector(Some(&max_resolution));

    let mut args = vec![
        "-f".to_string(),
        format_selector,
        "--merge-output-format".to_string(),
        "mp4".to_string(),
        "--no-playlist".to_string(),
        "--no-color".to_string(),
        "--progress".to_string(),
        "--newline".to_string(),
        "--progress-template".to_string(),
        "download:%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress._percent_str)s|%(progress.speed)s|%(progress.eta)s".to_string(),
        "-o".to_string(),
        output_path.to_string_lossy().to_string(),
    ];

    if let Some(ff) = ffmpeg_bin.filter(|s| !s.trim().is_empty() && *s != "ffmpeg") {
        args.push("--ffmpeg-location".to_string());
        args.push(ff.to_string());
    }
    args.extend(detect_js_runtime_args());
    args.push(url.to_string());

    let mut cmd = Command::new(ytdlp_bin);
    cmd.args(&args)
        .env("PYTHONUNBUFFERED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let mut child = cmd.spawn()?;
    let stderr_task = child.stderr.take().map(|stderr| {
        tokio::spawn(async move {
            let mut buf = Vec::new();
            let mut reader = BufReader::new(stderr);
            let _ = tokio::io::AsyncReadExt::read_to_end(&mut reader, &mut buf).await;
            buf
        })
    });
    if let Some(stdout) = child.stdout.take() {
        let mut lines = BufReader::new(stdout).lines();
        let mut last_emit = std::time::Instant::now()
            .checked_sub(std::time::Duration::from_secs(1))
            .unwrap_or_else(std::time::Instant::now);
        let mut last_pct: f64 = -10.0;
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some((percent, speed, eta)) = parse_progress_line(&line) {
                let now = std::time::Instant::now();
                let should_emit = percent >= 100.0
                    || (percent - last_pct).abs() >= 1.5
                    || now.duration_since(last_emit) >= std::time::Duration::from_millis(250);
                if should_emit {
                    last_emit = now;
                    last_pct = percent;
                    update_job(state, job_id, |j| {
                        j.percent = percent;
                        j.speed = speed.clone();
                        j.eta = eta.clone();
                    })
                    .await;
                }
            }
        }
    }

    let status = child.wait().await?;
    let stderr_bytes = match stderr_task {
        Some(handle) => handle.await.unwrap_or_default(),
        None => Vec::new(),
    };
    if !status.success() {
        let stderr = String::from_utf8_lossy(&stderr_bytes).trim().to_string();
        return Err(DownloadError::ProcessFailed(stderr));
    }

    // Probe duration from downloaded metadata or default 0
    let duration_sec = probe_youtube(ytdlp_bin, url)
        .await
        .map(|p| p.duration_sec)
        .unwrap_or(0);

    let stored_file_path = output_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| output_path.to_string_lossy().to_string());

    let song = db::insert_song(
        &state.db,
        title,
        artist,
        language,
        metadata_json,
        Some(url),
        &stored_file_path,
        duration_sec,
    )
    .await
    .map_err(|e| DownloadError::ProcessFailed(e.to_string()))?;

    info!(%title, ?output_path, "downloaded and registered song");
    update_job(state, job_id, |j| {
        j.status = "completed".to_string();
        j.percent = 100.0;
    })
    .await;
    state.broadcast(ServerEvent::LibraryUpdated);

    if let Some(opts) = auto_enqueue {
        if let Err(err) = db::enqueue_song(
            &state.db,
            song.id,
            &opts.singer_name,
            opts.key_shift,
            opts.insert_next,
        )
        .await
        {
            error!(%err, song_id = song.id, "auto-enqueue after download failed");
        } else {
            state.broadcast_queue().await;
            if let Err(err) = state.start_next_if_idle().await {
                error!(%err, "start_next_if_idle after auto-enqueue failed");
            }
            let lang = state.stage_language().await;
            state
                .show_toast(crate::osd::format_voice_queued_toast(
                    lang,
                    &song.title,
                    &opts.singer_name,
                ))
                .await;
        }
    }
    Ok(())
}

async fn update_job<F>(state: &AppState, job_id: &str, mutate: F)
where
    F: FnOnce(&mut DownloadJobView),
{
    let updated = {
        let mut jobs = state.downloads.write().await;
        if let Some(job) = jobs.iter_mut().find(|j| j.job_id == job_id) {
            mutate(job);
            Some(job.clone())
        } else {
            None
        }
    };
    if let Some(job) = updated {
        state.broadcast(ServerEvent::DownloadProgress(job));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_yt_dlp_probe_json() {
        let sample = r#"{
            "title": "Sample Karaoke Song",
            "uploader": "KTV Channel",
            "duration": 215.4,
            "thumbnail": "https://i.ytimg.com/vi/abc/hqdefault.jpg"
        }"#;
        let res = parse_probe_json("https://youtu.be/abc", sample).unwrap();
        assert_eq!(res.title, "Sample Karaoke Song");
        assert_eq!(res.artist, "KTV Channel");
        assert_eq!(res.duration_sec, 215);
    }

    #[test]
    fn parses_yt_dlp_progress_line() {
        let parsed = parse_progress_line("download: 45.2%| 2.34MiB/s|00:12").unwrap();
        assert!((parsed.0 - 45.2).abs() < 0.01);
        assert_eq!(parsed.1, "2.34MiB/s");
        assert_eq!(parsed.2, "00:12");
        assert!(parse_progress_line("[download] Destination: foo.mp4").is_none());
    }

    #[test]
    fn parses_yt_dlp_search_json() {
        let sample = r#"{
            "entries": [
                {
                    "id": "abc123",
                    "url": "abc123",
                    "title": "周杰倫 - 稻香 [KTV]",
                    "uploader": "KTV Channel",
                    "duration": 223.0,
                    "thumbnails": [{"url": "https://i.ytimg.com/vi/abc123/hqdefault.jpg"}]
                }
            ]
        }"#;
        let items = parse_search_json(sample).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "abc123");
        assert_eq!(items[0].url, "https://www.youtube.com/watch?v=abc123");
        assert_eq!(items[0].title, "周杰倫 - 稻香 [KTV]");
        assert_eq!(items[0].uploader, "KTV Channel");
        assert_eq!(items[0].duration_sec, 223);
        assert_eq!(
            items[0].thumbnail.as_deref(),
            Some("https://i.ytimg.com/vi/abc123/hqdefault.jpg")
        );
    }

    #[test]
    fn parses_preview_stream_url_output() {
        let single = "\n  https://rr1---sn-example.googlevideo.com/videoplayback?id=123  \n";
        assert_eq!(
            parse_preview_stream_urls(single).unwrap(),
            (
                "https://rr1---sn-example.googlevideo.com/videoplayback?id=123".to_string(),
                None
            )
        );

        let dual = "https://example.com/video.mp4\nhttps://example.com/audio.m4a\n";
        assert_eq!(
            parse_preview_stream_urls(dual).unwrap(),
            (
                "https://example.com/video.mp4".to_string(),
                Some("https://example.com/audio.m4a".to_string())
            )
        );
        assert!(parse_preview_stream_urls("not a url").is_err());
    }

    #[test]
    fn builds_ytdlp_format_selector_with_max_resolution() {
        let f720 = build_ytdlp_format_selector(Some("720"));
        assert!(f720.contains("[height<=720]"));
        let f360 = build_ytdlp_format_selector(Some("360"));
        assert!(f360.contains("[height<=360]"));
        let funlimited = build_ytdlp_format_selector(Some("unlimited"));
        assert!(!funlimited.contains("height<="));
        let fnone = build_ytdlp_format_selector(None);
        assert!(!fnone.contains("height<="));
    }

    #[test]
    fn parses_active_filters_with_defaults_and_dedup() {
        assert_eq!(parse_active_filters(None), vec!["Karaoke".to_string()]);
        assert_eq!(
            parse_active_filters(Some("invalid")),
            vec!["Karaoke".to_string()]
        );
        assert_eq!(parse_active_filters(Some("[]")), Vec::<String>::new());
        assert_eq!(
            parse_active_filters(Some(r#"[" KTV ", "ktv", "", "伴奏"]"#)),
            vec!["KTV".to_string(), "伴奏".to_string()]
        );
    }

    #[test]
    fn builds_filtered_youtube_query_without_duplicates() {
        let filters = vec!["Karaoke".to_string(), "KTV".to_string()];
        assert_eq!(
            build_filtered_youtube_query("周杰倫 晴天", &filters),
            "周杰倫 晴天 Karaoke KTV"
        );
        assert_eq!(
            build_filtered_youtube_query("Perfect karaoke", &filters),
            "Perfect karaoke KTV"
        );
        assert_eq!(build_filtered_youtube_query("   ", &filters), "");
    }
}
