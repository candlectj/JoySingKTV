export interface CustomMetadataField {
  key: string;
  label: string;
  description: string;
}

export interface Song {
  id: number;
  title: string;
  artist: string;
  language: string;
  metadata_json: string;
  youtube_url: string | null;
  file_path: string;
  duration_sec: number;
  play_count: number;
  created_at: string;
}

export interface ArtistSummary {
  name: string;
  artist_type: string;
  metadata_json: string;
  song_count: number;
  play_count: number;
}

export interface Singer {
  id: number;
  name: string;
  created_at: string;
}

export interface PlayHistoryEntry {
  id: number;
  song_id: number;
  song_title: string;
  singer_id: number;
  singer_name: string;
  key_shift: number;
  outcome: "completed" | "skipped";
  played_at: string;
}

export interface QueueItemView {
  id: number;
  song_id: number;
  song_title: string;
  song_artist: string;
  file_path: string;
  singer_id: number;
  singer_name: string;
  key_shift: number;
  status: "queued" | "playing";
  position: number;
  queued_at: string;
  started_at: string | null;
}

export type StageMode = "windowed" | "fullscreen";

export type PlaybackPhase =
  | "idle"
  | "loading"
  | "playing"
  | "paused"
  | "intermission";

export interface StageDisplay {
  index: number;
  name: string;
  width: number;
  height: number;
  is_primary: boolean;
}

export interface PlaybackSnapshot {
  phase: PlaybackPhase;
  is_playing: boolean;
  is_paused: boolean;
  position_sec: number;
  duration_sec: number;
  key_shift: number;
  current_item: QueueItemView | null;
  next_item: QueueItemView | null;
  intermission_remaining_sec: number | null;
  stage_mode: StageMode;
  stage_display_index: number | null;
  displays: StageDisplay[];
  player_on_top: boolean;
  show_stage_qr: boolean;
  stage_open: boolean;
}

export interface DownloadJobView {
  job_id: string;
  url: string;
  title: string;
  artist: string;
  language: string;
  metadata_json: string;
  status: "downloading" | "completed" | "failed";
  percent: number;
  speed: string;
  eta: string;
  error: string | null;
}

export interface BinaryHealth {
  name: string;
  available: boolean;
  version: string | null;
  detail: string | null;
}

export interface HealthReport {
  mpv: BinaryHealth;
  rubberband_supported: boolean;
  yt_dlp: BinaryHealth;
  ffmpeg: BinaryHealth;
  lan_urls: string[];
}

export type InstallPackageStatus =
  | "pending"
  | "downloading"
  | "extracting"
  | "installed"
  | "failed";

export interface InstallPackageProgress {
  name: string;
  status: InstallPackageStatus;
  percent: number;
  detail: string | null;
  error: string | null;
}

export interface DependencyInstallState {
  in_progress: boolean;
  packages: InstallPackageProgress[];
}

export interface YoutubeProbeResult {
  url: string;
  title: string;
  artist: string;
  duration_sec: number;
  thumbnail: string | null;
}

export interface YoutubeSearchResult {
  id: string;
  url: string;
  title: string;
  uploader: string;
  duration_sec: number;
  thumbnail: string | null;
}

export interface YoutubePreviewResult {
  url: string;
  video_url: string;
  audio_url: string | null;
}

export interface ParsedSongMetadata {
  title: string;
  artist: string;
  language: string;
  artist_type?: string;
  custom?: Record<string, string>;
}

export interface VoiceQueueIntent {
  title: string;
  artist: string;
  singer: string | null;
  insert_next: boolean;
  key_shift: number | null;
  youtube_query: string;
}

export type VoiceQueueResponse =
  | {
      status: "queued";
      transcript: string;
      intent: VoiceQueueIntent;
      singer_name: string;
      song: Song;
      queue_item: QueueItemView;
    }
  | {
      status: "needs_selection";
      transcript: string;
      intent: VoiceQueueIntent;
      singer_name: string;
      candidates: YoutubeSearchResult[];
      recommended_index: number;
    }
  | {
      status: "downloading";
      transcript: string;
      intent: VoiceQueueIntent;
      singer_name: string;
      download_job: DownloadJobView;
    };

export interface VoiceConfirmDownloadResponse {
  status: "downloading";
  singer_name: string;
  download_job: DownloadJobView;
}

export interface AiLog {
  id: number;
  kind: "llm" | "stt" | string;
  operation: string;
  provider: string;
  model: string;
  status: "ok" | "error" | string;
  duration_ms: number;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  input_preview: string | null;
  output_preview: string | null;
  error_message: string | null;
  created_at: string;
}

export interface AiLogStats {
  total_calls: number;
  error_count: number;
  avg_duration_ms: number;
  total_tokens: number;
}

export interface AiLogsResponse {
  logs: AiLog[];
  stats: AiLogStats;
}

export interface RuntimeCapabilities {
  headless: boolean;
  drm_stage: boolean;
  allow_power_control: boolean;
  allow_self_update?: boolean;
  self_update_writable?: boolean;
  locked_settings: string[];
}

export type HeadlessUpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "up_to_date"
  | "downloading"
  | "verifying"
  | "installing"
  | "restarting"
  | "error";

export interface HeadlessUpdateStatus {
  supported: boolean;
  enabled: boolean;
  writable: boolean;
  repo: string;
  current_version: string;
  latest_version: string | null;
  release_notes: string | null;
  published_at: string | null;
  asset_name: string | null;
  status: HeadlessUpdatePhase;
  progress_percent: number;
  error: string | null;
  checked_at: string | null;
  backup_exists: boolean;
}

export type AudioDeviceKind =
  | "hdmi"
  | "headphones"
  | "usb"
  | "bluetooth"
  | "system"
  | "speaker"
  | "other";

export interface AudioDevice {
  id: string;
  description: string;
  kind?: AudioDeviceKind;
  label?: string;
  detail?: string | null;
  port_index?: number | null;
  connected_display?: string | null;
  is_advanced?: boolean;
}

export interface AudioDevicesResponse {
  devices: AudioDevice[];
  active: string;
  locked: boolean;
  detected?: string | null;
  detected_reason?: string | null;
}

export interface StorageInfo {
  base_dir: string;
  default_db_dir: string;
  active_db_dir: string;
  configured_db_dir: string | null;
  default_media_dir: string;
  active_media_dir: string;
  is_debug: boolean;
  restart_required: boolean;
}

export interface MediaUpdateResult {
  storage: StorageInfo;
  moved_count: number;
  skipped_count: number;
  failed: string[];
}

export interface StateSnapshot {
  playback: PlaybackSnapshot;
  queue: QueueItemView[];
  downloads: DownloadJobView[];
  settings: Record<string, string>;
  runtime?: RuntimeCapabilities;
}

export type ServerEvent =
  | { type: "state:snapshot"; payload: StateSnapshot }
  | { type: "player:status"; payload: PlaybackSnapshot }
  | { type: "queue:updated"; payload: QueueItemView[] }
  | { type: "download:progress"; payload: DownloadJobView }
  | { type: "downloads:updated"; payload: DownloadJobView[] }
  | { type: "library:updated" }
  | { type: "settings:updated"; payload: Record<string, string> }
  | {
      type: "dependencies:install_progress";
      payload: DependencyInstallState;
    }
  | { type: "dependencies:health"; payload: HealthReport }
  | { type: "ai:log_added"; payload: AiLog }
  | { type: "ai:logs_cleared" };
