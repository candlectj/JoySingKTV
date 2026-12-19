import type {
  ArtistSummary,
  AudioDevicesResponse,
  DependencyInstallState,
  DownloadJobView,
  HealthReport,
  MediaUpdateResult,
  ParsedSongMetadata,
  PlayHistoryEntry,
  PlaybackSnapshot,
  QueueItemView,
  RuntimeCapabilities,
  Singer,
  Song,
  StageMode,
  StateSnapshot,
  StorageInfo,
  VoiceConfirmDownloadResponse,
  VoiceQueueResponse,
  YoutubePreviewResult,
  YoutubeProbeResult,
  YoutubeSearchResult,
} from "./types";

const DEFAULT_TAURI_API = "http://127.0.0.1:8080";

export function getApiBaseUrl(): string {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    return DEFAULT_TAURI_API;
  }
  return "";
}

export function getWsUrl(): string {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    return "ws://127.0.0.1:8080/ws";
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!resp.ok) {
    const text = await resp.text();
    let message = text;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) message = parsed.error;
    } catch {
      // keep raw text
    }
    throw new Error(message || `HTTP ${resp.status}`);
  }
  return (await resp.json()) as T;
}

export const api = {
  getState: () => request<StateSnapshot>("/api/state"),
  getHealth: () =>
    request<{
      status: string;
      app_version?: string;
      dependencies: HealthReport;
      runtime?: RuntimeCapabilities;
    }>("/api/health"),
  installDependencies: (packages?: string[]) =>
    request<DependencyInstallState>("/api/dependencies/install", {
      method: "POST",
      body: JSON.stringify({ packages }),
    }),
  getInstallStatus: () =>
    request<DependencyInstallState>("/api/dependencies/install-status"),
  updateSettings: (updates: Record<string, string>) =>
    request<Record<string, string>>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(updates),
    }),

  listSongs: (q?: string, lang?: string) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (lang) params.set("lang", lang);
    const qs = params.toString();
    return request<Song[]>(`/api/songs${qs ? `?${qs}` : ""}`);
  },
  updateSong: (
    id: number,
    title: string,
    artist: string,
    language: string,
    metadata_json = "{}",
    artist_type?: string
  ) =>
    request<Song>(`/api/songs/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        title,
        artist,
        language,
        metadata_json,
        ...(artist_type !== undefined ? { artist_type } : {}),
      }),
    }),
  deleteSong: (id: number) =>
    request<{ deleted: boolean }>(`/api/songs/${id}`, {
      method: "DELETE",
    }),

  listArtists: () => request<ArtistSummary[]>("/api/artists"),
  updateArtist: (
    name: string,
    artist_type: string,
    metadata_json = "{}"
  ) =>
    request<{ ok: boolean }>(`/api/artists/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify({ artist_type, metadata_json }),
    }),

  listSingers: (q?: string) =>
    request<Singer[]>(
      `/api/singers${q ? `?q=${encodeURIComponent(q)}` : ""}`
    ),
  getSingerHistory: (id: number) =>
    request<PlayHistoryEntry[]>(`/api/singers/${id}/history`),

  enqueue: (payload: {
    song_id: number;
    singer_name: string;
    key_shift?: number;
    insert_next?: boolean;
  }) =>
    request<QueueItemView>("/api/queue", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  moveQueueItem: (id: number, action: "top" | "up" | "down") =>
    request<{ ok: boolean }>(`/api/queue/${id}/move`, {
      method: "PATCH",
      body: JSON.stringify({ action }),
    }),
  removeQueueItem: (id: number) =>
    request<{ removed: boolean }>(`/api/queue/${id}`, {
      method: "DELETE",
    }),

  togglePause: () =>
    request<{ ok: boolean }>("/api/player/toggle-pause", { method: "POST" }),
  nextSong: () =>
    request<{ ok: boolean }>("/api/player/next", { method: "POST" }),
  seek: (position_sec: number) =>
    request<PlaybackSnapshot>("/api/player/seek", {
      method: "POST",
      body: JSON.stringify({ position_sec }),
    }),
  startNow: () =>
    request<PlaybackSnapshot>("/api/player/start-now", { method: "POST" }),
  setKeyShift: (payload: { delta?: number; key_shift?: number }) =>
    request<PlaybackSnapshot>("/api/player/key", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  setStageMode: (mode: StageMode) =>
    request<PlaybackSnapshot>("/api/player/stage-mode", {
      method: "POST",
      body: JSON.stringify({ mode }),
    }),
  setStageDisplay: (display_index: number | null) =>
    request<PlaybackSnapshot>("/api/player/stage-display", {
      method: "POST",
      body: JSON.stringify({ display_index }),
    }),
  setPlayerOnTop: (on_top: boolean) =>
    request<PlaybackSnapshot>("/api/player/on-top", {
      method: "POST",
      body: JSON.stringify({ on_top }),
    }),
  setShowStageQr: (show: boolean) =>
    request<PlaybackSnapshot>("/api/player/stage-qr", {
      method: "POST",
      body: JSON.stringify({ show }),
    }),
  focusStage: () =>
    request<{ ok: boolean }>("/api/player/focus-stage", { method: "POST" }),
  restartStage: () =>
    request<{ ok: boolean; playback: PlaybackSnapshot }>(
      "/api/player/restart-stage",
      { method: "POST" }
    ),
  listAudioDevices: () =>
    request<AudioDevicesResponse>("/api/player/audio-devices"),
  setAudioDevice: (device: string) =>
    request<{ ok: boolean; active: string }>("/api/player/audio-device", {
      method: "POST",
      body: JSON.stringify({ device }),
    }),
  testAudioDevice: (device?: string) =>
    request<{ ok: boolean; device: string | null }>(
      "/api/player/audio-device/test",
      {
        method: "POST",
        body: JSON.stringify({ device: device || undefined }),
      }
    ),
  getStorageInfo: () => request<StorageInfo>("/api/admin/storage"),
  setDbDir: (new_dir: string | null, copy_existing: boolean) =>
    request<StorageInfo>("/api/admin/storage/db", {
      method: "PUT",
      body: JSON.stringify({ new_dir, copy_existing }),
    }),
  setMediaDir: (new_dir: string | null, move_existing: boolean) =>
    request<MediaUpdateResult>("/api/admin/storage/media", {
      method: "PUT",
      body: JSON.stringify({ new_dir, move_existing }),
    }),
  getHeadlessUpdateStatus: () =>
    request<import("./types").HeadlessUpdateStatus>("/api/admin/update/status"),
  checkHeadlessUpdate: (force = true) =>
    request<import("./types").HeadlessUpdateStatus>("/api/admin/update/check", {
      method: "POST",
      body: JSON.stringify({ force }),
    }),
  applyHeadlessUpdate: () =>
    request<import("./types").HeadlessUpdateStatus>("/api/admin/update/apply", {
      method: "POST",
    }),
  shutdownSystem: () =>
    request<{ ok: boolean }>("/api/system/shutdown", { method: "POST" }),
  restartSystem: () =>
    request<{ ok: boolean }>("/api/system/restart", { method: "POST" }),

  searchYoutube: (query: string, limit = 10) =>
    request<YoutubeSearchResult[]>("/api/admin/youtube/search", {
      method: "POST",
      body: JSON.stringify({ query, limit }),
    }),
  probeYoutube: (url: string) =>
    request<YoutubeProbeResult>("/api/admin/youtube/probe", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),
  previewYoutube: (url: string) =>
    request<YoutubePreviewResult>("/api/admin/youtube/preview", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),
  parseMetadataAi: (title: string, artist?: string) =>
    request<ParsedSongMetadata>("/api/admin/ai/parse-metadata", {
      method: "POST",
      body: JSON.stringify({ title, artist: artist ?? "" }),
    }),
  testAiConnection: (payload: {
    base_url: string;
    api_key: string;
    model: string;
  }) =>
    request<{ ok: boolean; reply: string }>("/api/admin/ai/test", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listAiLogs: (params?: {
    operation?: string;
    status?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.operation) qs.set("operation", params.operation);
    if (params?.status) qs.set("status", params.status);
    if (params?.limit) qs.set("limit", String(params.limit));
    const query = qs.toString();
    return request<import("./types").AiLogsResponse>(
      `/api/admin/ai/logs${query ? `?${query}` : ""}`
    );
  },
  clearAiLogs: () =>
    request<{ ok: boolean }>("/api/admin/ai/logs", {
      method: "DELETE",
    }),
  downloadYoutube: (payload: {
    url: string;
    title: string;
    artist: string;
    language: string;
    metadata_json?: string;
    artist_type?: string;
    singer_name?: string;
    key_shift?: number;
    insert_next?: boolean;
  }) =>
    request<DownloadJobView>("/api/admin/youtube/download", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  clearFinishedDownloads: () =>
    request<DownloadJobView[]>("/api/admin/youtube/downloads", {
      method: "DELETE",
    }),
  dismissDownloadJob: (jobId: string) =>
    request<DownloadJobView[]>(
      `/api/admin/youtube/downloads/${encodeURIComponent(jobId)}`,
      {
        method: "DELETE",
      }
    ),

  voiceQueueAudio: async (audioBlob: Blob, singerName?: string) => {
    const form = new FormData();
    const ext = audioBlob.type.includes("mp4")
      ? "mp4"
      : audioBlob.type.includes("ogg")
      ? "ogg"
      : "webm";
    form.append("audio", audioBlob, `voice.${ext}`);
    if (singerName && singerName.trim()) {
      form.append("singer_name", singerName.trim());
    }
    const resp = await fetch(`${getApiBaseUrl()}/api/voice/queue`, {
      method: "POST",
      body: form,
    });
    if (!resp.ok) {
      const text = await resp.text();
      let message = text;
      try {
        const parsed = JSON.parse(text) as { error?: string };
        if (parsed.error) message = parsed.error;
      } catch {
        // keep raw text
      }
      throw new Error(message || `HTTP ${resp.status}`);
    }
    return (await resp.json()) as VoiceQueueResponse;
  },

  voiceQueueText: (text: string, singerName?: string) =>
    request<VoiceQueueResponse>("/api/voice/text-queue", {
      method: "POST",
      body: JSON.stringify({
        text,
        singer_name: singerName?.trim() || undefined,
      }),
    }),

  voiceConfirmDownload: (payload: {
    url: string;
    title: string;
    uploader?: string;
    intent_title?: string;
    intent_artist?: string;
    singer_name?: string;
    key_shift?: number | null;
    insert_next?: boolean;
  }) =>
    request<VoiceConfirmDownloadResponse>("/api/voice/confirm-download", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};
