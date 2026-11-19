# Project KTV — System Architecture (MVP)

## 1. Overview & Goals

**Project KTV** is a cross-platform (Windows, macOS, Linux) karaoke player designed for high efficiency, low resource usage, and straightforward first-implementation testing.

### Core Requirements
- **Multi-Platform Desktop App**: Runs natively on Windows, macOS, and Linux.
- **Real-Time Key Shifting**: Live `±6` semitone pitch shifting (`1`-semitone steps) without tempo drift or A/V desynchronization, plus per-`(singer, song)` key-shift memory.
- **Mobile LAN Queuing**: Zero-install mobile web interface accessible via QR code or LAN IP for browsing songs, selecting/entering a singer name, managing the queue, and triggering remote playback controls.
- **Admin YouTube Downloader**: Paste a YouTube URL, preview/edit metadata, download MP4 (H.264/AAC) with live progress, and save into the local song library.
- **Singer & Song Database**: Embedded SQLite database tracking singers, songs, active queue, and play history.
- **Internationalization (i18n)**: Runtime interface switching between **English (`en`)** and **Traditional Chinese (`zh-TW`)** across Desktop UI, Mobile Web UI, and Stage OSD notifications.

---

## 2. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Desktop["Desktop Host (Windows / macOS / Linux)"]
        TauriUI["Tauri v2 Control & Admin Window\n(React + TS + i18next)"]
        MpvStage["mpv Stage / TV Window\n(--idle=yes, rubberband filter, OSD)"]
        subgraph RustCore["Rust Backend Core"]
            Axum["Axum HTTP + WebSocket Server\n(0.0.0.0:8080)"]
            AppState["AppState & Event Broadcaster"]
            MpvActor["mpv IPC Actor\n(Named Pipe / Unix Socket)"]
            Downloader["YouTube Download Manager\n(yt-dlp + ffmpeg)"]
            Sqlite["SQLite Pool (sqlx)"]
        end
    end

    subgraph LAN["Local Wi-Fi Network"]
        Mobile["Mobile Browser\n(React + TS + i18next)"]
    end

    TauriUI -- "HTTP REST + WebSocket" --> Axum
    Mobile -- "HTTP REST + WebSocket" --> Axum
    Axum --> AppState
    AppState --> Sqlite
    AppState --> MpvActor
    AppState --> Downloader
    MpvActor -- "JSON IPC (play, pause, af pitch-scale, show-text)" --> MpvStage
    Downloader -- "Spawns subprocesses" --> YtDlp["yt-dlp + ffmpeg"]
    YtDlp -- "Writes MP4 files" --> MediaDir["Local Media Directory"]
    MpvStage -- "Reads MP4 files" --> MediaDir
```

### Key Architectural Pattern: Unified API + Dual-Window Rendering
1. **Unified REST/WS API**: Both the Tauri Desktop WebView and Mobile LAN browsers connect to the embedded Axum server (`http://127.0.0.1:<port>` locally and `http://<lan-ip>:<port>` over Wi-Fi). Both share the exact same React/TypeScript/i18next frontend build and real-time WebSocket state stream.
2. **Dedicated `mpv` Stage Window**: Instead of compositing video behind a transparent WebView (which causes platform-specific GPU/Wayland/Metal issues), `mpv` renders its own native hardware-accelerated Stage/TV window. Users can drag or fullscreen the Stage window onto an external TV/HDMI display while keeping the Control/Admin window on the host screen.

---

## 3. Technology Stack & Rationale

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Desktop & Core Runtime** | **Rust + Tauri v2** | High performance, low memory footprint, safe concurrency (`tokio`), and native installers across Windows, macOS, and Linux. |
| **Media & Key Shifting** | **External `mpv` (JSON IPC) + `rubberband`** | Hardware-accelerated video decoding across all 3 OSes, built-in `rubberband` pitch-scale DSP with tight A/V sync, and zero C-FFI build-linking headaches in MVP. |
| **HTTP / WebSocket Server** | **Axum + Tower** | Fast, idiomatic async Rust server embedded directly in the desktop binary; serves static SPA assets and real-time `/ws` state updates. |
| **Database** | **SQLite (`sqlx`)** | Zero-config single-file embedded database with async migrations and strong transactional guarantees. |
| **Downloader** | **`yt-dlp` + `ffmpeg`** | Reliable YouTube metadata extraction and H.264/AAC MP4 muxing with parseable progress output. |
| **Frontend & i18n** | **React + TypeScript + Vite + Tailwind + `i18next`** | Single codebase serving Desktop Control, Admin, and Mobile views with instant `en` / `zh-TW` locale switching. |

---

## 4. Component Design

### 4.1 `AppState` & Real-Time Event Hub
`AppState` holds:
- `db: SqlitePool`
- `mpv: MpvHandle` (command channel to the `mpv` IPC actor)
- `downloader: DownloadManagerHandle`
- `playback: RwLock<PlaybackSnapshot>` (current queue item, play/pause state, position, duration, active `key_shift`)
- `events: broadcast::Sender<ServerEvent>` (subscribed to by every WebSocket connection)

Whenever playback state, queue order, download progress, song library, or global settings change, the mutating service updates SQLite/memory and emits a `ServerEvent` so Desktop and all Mobile clients stay synchronized immediately.

### 4.2 Playback & Key-Shifting Engine (`mpv` IPC Actor)
The `mpv` actor spawns and supervises a persistent `mpv` child process:

- **Launch Arguments**:
  - `--idle=yes` and `--force-window=yes` (keeps the Stage window open between songs instead of flashing open/closed)
  - `--keep-open=no` (triggers `end-file` cleanly when a song finishes so the actor can advance the queue)
  - `--input-ipc-server=<ipc_path>`
  - `--title=Project KTV Stage`
  - `--af=rubberband=pitch-scale=1.0` (initializes the real-time pitch filter chain)
- **IPC Transport**:
  - **Windows**: Named pipe `\\.\pipe\project-ktv-mpv-<pid>`
  - **macOS / Linux**: Unix domain socket inside the app runtime/temp directory
- **Key-Shifting Mechanics**:
  - Semitone range: `-6` to `+6` (`1`-semitone increments).
  - Pitch scale formula:
    $$\text{pitch\_scale} = 2^{\frac{\text{semitones}}{12}}$$
  - Live updates send `af set rubberband=pitch-scale=<value>` (or `af-command`) over JSON IPC without interrupting playback or shifting tempo.
  - When a queued song starts, the actor automatically applies that queue item's stored `key_shift`.
  - When the user adjusts `key_shift` mid-song, the backend updates the active `queue_items.key_shift` (and remembers it for that `(singer_id, song_id)` pair) and displays a localized Stage OSD message via `show-text` (e.g., `Key: +2` or `升降調: +2`).
- **Auto-Advance Lifecycle**:

```mermaid
sequenceDiagram
    participant Client as Desktop / Mobile
    participant Core as Rust AppState
    participant DB as SQLite
    participant Mpv as mpv Stage Window

    Client->>Core: POST /api/queue (song_id, singer_name, key_shift)
    Core->>DB: Upsert singer, check preferred key, insert queue_item
    Core-->>Client: Broadcast queue:updated
    alt Nothing currently playing
        Core->>DB: Pop next queued item -> status='playing'
        Core->>Mpv: loadfile <mp4_path> + set pitch-scale + show-text OSD
        Core-->>Client: Broadcast player:status
    end
    Mpv-->>Core: Event: end-file (reason=eof)
    Core->>DB: Move item to play_history, increment play_count, save singer_song_key
    Core->>DB: Fetch next queued item (if any)
    Core->>Mpv: Load next song or return to idle state
    Core-->>Client: Broadcast queue:updated + player:status
```

### 4.3 YouTube Admin Download Pipeline
1. **Probe (`POST /api/admin/youtube/probe`)**:
   - Runs `yt-dlp --dump-single-json --no-playlist <url>`.
   - Extracts `title`, `uploader` (default `artist`), `duration`, and `thumbnail`.
   - Returns preview metadata to the Admin UI so the admin can clean up the title/artist before downloading.
2. **Download (`POST /api/admin/youtube/download`)**:
   - Enqueues an async download job with a generated `job_id` and `song_uuid`.
   - Runs `yt-dlp` targeting MP4 (H.264/AAC) for universal `mpv` hardware-decode compatibility:
     - Format selection: `bestvideo[vcodec^=avc1][ext=mp4]+bestaudio[acodec^=mp4a]/best[ext=mp4]/best`
     - `--merge-output-format mp4`
     - `--newline --progress-template "download:%(progress._percent_str)s|%(progress.speed)s|%(progress.eta)s"`
     - Output path: `<media_dir>/<song_uuid>.mp4` (UUID filename avoids OS path length, invalid Windows characters, and Unicode filesystem quirks; human-readable metadata lives in SQLite).
   - Streams parsed progress events over WebSocket (`download:progress`).
   - On completion, inserts the song into SQLite `songs` and broadcasts `library:updated`.

### 4.4 Dependency Health Check (`Settings` & Startup)
On startup (and on demand via `/api/health`), the backend probes `mpv`, `yt-dlp`, and `ffmpeg` using configured custom paths or `PATH`:
- Checks binary existence and `--version`.
- For `mpv`, verifies `rubberband` filter availability (e.g., checking `mpv --af=help` or `ffmpeg -filters` output for `rubberband`).
- If any dependency is missing or lacks `rubberband`, the Admin UI displays a clear diagnostic banner with platform-specific install commands (`winget` / `brew` / `apt`).

---

## 5. Database Schema (SQLite)

SQLite runs with `PRAGMA foreign_keys = ON;` and `PRAGMA journal_mode = WAL;`.

```mermaid
erDiagram
    singers ||--o{ queue_items : "queues"
    songs ||--o{ queue_items : "is queued in"
    singers ||--o{ play_history : "sang"
    songs ||--o{ play_history : "was played in"
    singers ||--o{ singer_song_keys : "prefers key for"
    songs ||--o{ singer_song_keys : "has key pref for"

    singers {
        INTEGER id PK
        TEXT name UK
        TEXT created_at
    }
    songs {
        INTEGER id PK
        TEXT title
        TEXT artist
        TEXT youtube_url
        TEXT file_path UK
        INTEGER duration_sec
        INTEGER play_count
        TEXT created_at
    }
    queue_items {
        INTEGER id PK
        INTEGER song_id FK
        INTEGER singer_id FK
        INTEGER key_shift
        TEXT status
        INTEGER position
        TEXT queued_at
        TEXT started_at
    }
    play_history {
        INTEGER id PK
        INTEGER song_id FK
        INTEGER singer_id FK
        INTEGER key_shift
        TEXT outcome
        TEXT played_at
    }
    singer_song_keys {
        INTEGER singer_id PK,FK
        INTEGER song_id PK,FK
        INTEGER key_shift
        TEXT updated_at
    }
    app_settings {
        TEXT key PK
        TEXT value
    }
```

### DDL Overview
- **`singers`**: `id INTEGER PRIMARY KEY`, `name TEXT NOT NULL UNIQUE COLLATE NOCASE`, `created_at TEXT NOT NULL`.
- **`songs`**: `id INTEGER PRIMARY KEY`, `title TEXT NOT NULL`, `artist TEXT NOT NULL DEFAULT ''`, `youtube_url TEXT`, `file_path TEXT NOT NULL UNIQUE`, `duration_sec INTEGER NOT NULL DEFAULT 0`, `play_count INTEGER NOT NULL DEFAULT 0`, `created_at TEXT NOT NULL`.
- **`queue_items`**: `id INTEGER PRIMARY KEY`, `song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE`, `singer_id INTEGER NOT NULL REFERENCES singers(id) ON DELETE CASCADE`, `key_shift INTEGER NOT NULL DEFAULT 0 CHECK (key_shift BETWEEN -6 AND 6)`, `status TEXT NOT NULL CHECK (status IN ('queued', 'playing'))`, `position INTEGER NOT NULL`, `queued_at TEXT NOT NULL`, `started_at TEXT`.
- **`play_history`**: `id INTEGER PRIMARY KEY`, `song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE`, `singer_id INTEGER NOT NULL REFERENCES singers(id) ON DELETE CASCADE`, `key_shift INTEGER NOT NULL`, `outcome TEXT NOT NULL CHECK (outcome IN ('completed', 'skipped'))`, `played_at TEXT NOT NULL`.
- **`singer_song_keys`**: Composite primary key `(singer_id, song_id)`, stores `key_shift` (`-6..=6`) and `updated_at`. Automatically queried when a known singer queues a song to pre-fill their last-used key.
- **`app_settings`**: Key-value store for `media_dir`, `server_port`, `stage_language` (`en` | `zh-TW`), `mpv_path`, `ytdlp_path`, and `ffmpeg_path`.

---

## 6. REST API & WebSocket Contracts

### REST Endpoints
- **System & Settings**
  - `GET /api/health` — Dependency health (`mpv`, `rubberband`, `yt-dlp`, `ffmpeg`), LAN URLs for QR code.
  - `GET /api/state` — Full snapshot (`playback`, `queue`, `downloads`, `settings`).
  - `PUT /api/settings` — Update `stage_language`, `server_port`, `media_dir`, or binary paths.
- **Library & Singers**
  - `GET /api/songs?q=<search>` — List/search songs sorted by recency or `play_count`.
  - `PATCH /api/songs/:id` — Edit song `title` / `artist`.
  - `DELETE /api/songs/:id` — Delete DB record and local MP4 file.
  - `GET /api/singers?q=<search>` — List singers with total songs sung; `GET /api/singers/:id/history` for singer history.
  - `GET /api/singers/:id/preferred-key?song_id=<id>` — Fetch saved `key_shift` if any.
- **Queue & Playback Control**
  - `POST /api/queue` — Body: `{ song_id, singer_name, key_shift?, insert_next? }`.
  - `PATCH /api/queue/:id/move` — Move item up/down or to top ("cut in line" / 插播).
  - `DELETE /api/queue/:id` — Remove queued item.
  - `POST /api/player/toggle-pause` — Play / Pause toggle.
  - `POST /api/player/next` — Skip current song and advance queue.
  - `POST /api/player/key` — Body: `{ delta: -1 | 1 }` or `{ key_shift: -6..6 }`.
- **Admin YouTube Downloader**
  - `POST /api/admin/youtube/probe` — Body: `{ url }`.
  - `POST /api/admin/youtube/download` — Body: `{ url, title, artist }`.

### WebSocket Events (`GET /ws`)
Server-to-client JSON messages `{ type, payload }`:
- `state:snapshot` — Sent immediately upon WebSocket connect.
- `player:status` — `{ is_playing, is_paused, position_sec, duration_sec, key_shift, current_item }`.
- `queue:updated` — Ordered array of active `queue_items` joined with song & singer info.
- `download:progress` — `{ job_id, url, title, status, percent, speed, eta, error }`.
- `library:updated` — Triggered when songs or singers change.
- `settings:updated` — Triggered when `stage_language` or server settings change.

---

## 7. Frontend & Internationalization (i18n)

### Shared SPA Routes
The single React + Vite bundle is embedded into the Rust binary for production and routed cleanly by viewport/intent:
- **`/` (Mobile-First Remote & Queue)**: Song search, singer name picker/input, queue view, and live remote control bar (Play/Pause, Next, Key `- / 0 / +`).
- **`/desktop` (Tauri Default Start Route)**: Split view with Now Playing & Key Shift controls, Queue management (reorder/cut-in-line/remove), and a scannable **LAN QR Code** card for mobile phones.
- **`/admin` (Admin Tab / View)**: YouTube URL downloader with live job queue, Song & Singer management (including play history), Dependency Health Check, and Settings.

### Bilingual Support (`en` & `zh-TW`)
- **UI Strings (`i18next`)**:
  - `src/i18n/locales/en.json` (English)
  - `src/i18n/locales/zh-TW.json` (Traditional Chinese — Taiwan/HK KTV phrasing)
  - Every header (Desktop, Admin, Mobile) includes a one-click language toggle (`EN / 繁中`), persisted per client in `localStorage`.
- **Stage OSD Strings (Rust `osd` module)**:
  - Driven by `app_settings.stage_language` (`en` or `zh-TW`), editable in Admin/Desktop settings.
  - Controls `mpv` on-screen notifications:
    - Now Playing: `"Now Playing: {title} — {singer} (Key: {key})"` / `"正在播放：{title} — {singer}（升降調：{key}）"`
    - Key Shift: `"Key: {key}"` / `"升降調：{key}"`
    - Idle / Ready: `"Ready — Scan QR code on control screen to queue songs"` / `"待機中 — 請掃描控制台 QR Code 點歌"`

---

## 8. Cross-Platform Considerations

| Concern | Windows | macOS | Linux |
| :--- | :--- | :--- | :--- |
| **`mpv` IPC Path** | Named Pipe (`\\.\pipe\project-ktv-mpv-<pid>`) | Unix Socket (`$TMPDIR/project-ktv-mpv-<pid>.sock`) | Unix Socket (`$XDG_RUNTIME_DIR` or `/tmp/project-ktv-mpv-<pid>.sock`) |
| **Subprocess Console** | Set `CREATE_NO_WINDOW` (`0x08000000`) for `yt-dlp`/`ffmpeg` | N/A | N/A |
| **Hardware Video Decode** | `hwdec=auto-safe` (D3D11 / DXVA2) | `hwdec=auto-safe` (VideoToolbox) | `hwdec=auto-safe` (VA-API / Vulkan) |
| **App Data & Default Media Dir** | `%APPDATA%\project-ktv` & `%USERPROFILE%\Videos\ProjectKTV` | `~/Library/Application Support/project-ktv` & `~/Movies/ProjectKTV` | `~/.local/share/project-ktv` & `~/Videos/ProjectKTV` |
| **LAN Firewall** | Windows Defender Firewall prompt on first LAN bind | macOS Application Firewall allow prompt | `ufw` / `firewalld` rule for configured port (default `8080`) |

---

## 9. Phased MVP Implementation Plan

1. **Phase 1 — Scaffold & Database**:
   - Initialize Tauri v2 + Cargo workspace + React/Vite/Tailwind/`i18next` (`en.json`, `zh-TW.json`).
   - Implement SQLite pool, migrations, and repository unit tests.
2. **Phase 2 — `mpv` Stage Actor & Key Shifting**:
   - Implement cross-platform `mpv` process supervisor and JSON IPC client (Named Pipe / Unix Socket).
   - Implement `rubberband` pitch-scale filter control (`±6` semitones), localized Stage OSD, and `end-file` event handling.
3. **Phase 3 — Axum Server, Queue Engine & Singer Tracking**:
   - Wire `AppState`, queue advance logic, `singer_song_keys` memory, REST routes, and `/ws` real-time broadcasts.
4. **Phase 4 — Admin YouTube Downloader & Health Check**:
   - Implement `yt-dlp` probe/download manager with progress parsing and startup dependency health-check endpoint.
5. **Phase 5 — Desktop, Admin & Mobile UI + Cross-Platform Verification**:
   - Build Mobile (`/`) view, Desktop Control (`/desktop`) with QR code, and Admin (`/admin`) view in `en` and `zh-TW`.
   - Smoke-test end-to-end flow: download song from YouTube -> scan QR on mobile -> select singer -> queue song -> play on Stage window -> adjust key shift live -> verify play history & remembered key.
