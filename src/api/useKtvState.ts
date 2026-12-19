import { useCallback, useEffect, useState } from "react";
import { api, getWsUrl } from "./client";
import type {
  ArtistSummary,
  DependencyInstallState,
  DownloadJobView,
  HealthReport,
  PlaybackSnapshot,
  QueueItemView,
  RuntimeCapabilities,
  ServerEvent,
  Singer,
  Song,
} from "./types";

const EMPTY_PLAYBACK: PlaybackSnapshot = {
  phase: "idle",
  is_playing: false,
  is_paused: false,
  position_sec: 0,
  duration_sec: 0,
  key_shift: 0,
  current_item: null,
  next_item: null,
  intermission_remaining_sec: null,
  stage_mode: "windowed",
  stage_display_index: null,
  displays: [],
  player_on_top: true,
  show_stage_qr: true,
  stage_open: false,
};

export function useKtvState() {
  const [connected, setConnected] = useState(false);
  const [playback, setPlayback] = useState<PlaybackSnapshot>(EMPTY_PLAYBACK);
  const [queue, setQueue] = useState<QueueItemView[]>([]);
  const [downloads, setDownloads] = useState<DownloadJobView[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [songs, setSongs] = useState<Song[]>([]);
  const [artists, setArtists] = useState<ArtistSummary[]>([]);
  const [singers, setSingers] = useState<Singer[]>([]);
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [runtime, setRuntime] = useState<RuntimeCapabilities | null>(null);
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const [installState, setInstallState] = useState<DependencyInstallState>({
    in_progress: false,
    packages: [],
  });
  const [aiLogsVersion, setAiLogsVersion] = useState(0);

  const refreshLibrary = useCallback(async () => {
    try {
      const [songList, singerList, artistList] = await Promise.all([
        api.listSongs(),
        api.listSingers(),
        api.listArtists(),
      ]);
      setSongs(songList);
      setSingers(singerList);
      setArtists(artistList);
    } catch {
      // ignore transient startup errors
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const [res, inst] = await Promise.all([
        api.getHealth(),
        api.getInstallStatus(),
      ]);
      setHealth(res.dependencies);
      if (res.runtime) {
        setRuntime(res.runtime);
      }
      if (res.app_version) {
        setServerVersion(res.app_version);
      }
      setInstallState(inst);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    void refreshLibrary();
    void refreshHealth();
  }, [refreshLibrary, refreshHealth]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      ws = new WebSocket(getWsUrl());

      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (!disposed) {
          timer = window.setTimeout(connect, 2000);
        }
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string) as ServerEvent;
          switch (msg.type) {
            case "state:snapshot":
              setPlayback(msg.payload.playback);
              setQueue(msg.payload.queue);
              setDownloads(msg.payload.downloads);
              setSettings(msg.payload.settings);
              if (msg.payload.runtime) {
                setRuntime(msg.payload.runtime);
              }
              break;
            case "player:status":
              setPlayback(msg.payload);
              break;
            case "queue:updated":
              setQueue(msg.payload);
              break;
            case "download:progress":
              setDownloads((prev) => {
                const idx = prev.findIndex(
                  (j) => j.job_id === msg.payload.job_id
                );
                if (idx === -1) return [msg.payload, ...prev];
                const copy = [...prev];
                copy[idx] = msg.payload;
                return copy;
              });
              break;
            case "downloads:updated":
              setDownloads(msg.payload);
              break;
            case "library:updated":
              void refreshLibrary();
              break;
            case "settings:updated":
              setSettings(msg.payload);
              break;
            case "dependencies:install_progress":
              setInstallState(msg.payload);
              break;
            case "dependencies:health":
              setHealth(msg.payload);
              break;
            case "ai:log_added":
            case "ai:logs_cleared":
              setAiLogsVersion((v) => v + 1);
              break;
          }
        } catch {
          // ignore malformed messages
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (timer) window.clearTimeout(timer);
      ws?.close();
    };
  }, [refreshLibrary]);

  return {
    connected,
    playback,
    queue,
    downloads,
    settings,
    songs,
    artists,
    singers,
    health,
    runtime,
    serverVersion,
    installState,
    aiLogsVersion,
    refreshLibrary,
    refreshHealth,
  };
}
