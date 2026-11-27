# AGENTS.MD — JoySing (歡歌)

This document defines the engineering conventions, architectural boundaries, and MVP scope for **JoySing (歡歌)**, a cross-platform (Windows, macOS, Linux) karaoke player with mobile LAN queuing, YouTube song downloading, singer/song tracking, real-time key shifting, and multi-language support (English and Traditional Chinese).

---

## 1. Tech Stack

- **Desktop Shell & Backend**: Rust + Tauri v2
- **LAN HTTP & WebSocket Server**: Axum (embedded inside the Rust backend, serving both the Desktop UI API and the Mobile Web App)
- **Database**: Embedded SQLite (`sqlx` with SQLite driver and compile-time/runtime migrations)
- **Media & Key-Shifting Engine**: External `mpv` process controlled via JSON IPC, using the `rubberband` audio filter for real-time tempo-preserving pitch shifting
- **Downloader & Transcoder**: External `yt-dlp` and `ffmpeg` binaries orchestrated via async Rust subprocesses
- **Frontend (Desktop Control/Admin + Mobile Web App)**: React + TypeScript + Vite + Tailwind CSS + `i18next` (`en` and `zh-TW`)

---

## 2. MVP Scope & Boundaries

Keep the first implementation minimal, testable, and reliable.

### In Scope (MVP)
- **Dual-window desktop experience**:
  1. Dedicated `mpv` Stage/TV window (`--idle=yes --force-window=yes`) with localized OSD notifications (`en` / `zh-TW`).
  2. Tauri Desktop Control/Admin window.
- **Real-time Key Shifting**: `±6` semitones in `1`-semitone steps, reset to `0`, persisted per queue item, and remembered per `(singer, song)` pair.
- **Mobile LAN Queuing**: Zero-install web app served over local Wi-Fi (accessed via QR code / LAN URL), with no PIN/login, supporting singer selection, song search/queuing, and remote playback controls (Play/Pause, Next, Key `+/-`).
- **YouTube Admin Downloader**: Paste YouTube URL, fetch metadata via `yt-dlp`, edit title/artist, download MP4 (H.264/AAC) with live progress, and register in SQLite.
- **Database Tracking**: Singers, songs, active queue, play history (play counts), and per-(singer, song) preferred key shift.
- **Dependency Health Check**: Detect `mpv` (including `rubberband` filter support), `yt-dlp`, and `ffmpeg` on `PATH` or configured paths, with clear setup status in the Admin UI.
- **Internationalization (i18n)**: Runtime language switcher supporting English (`en`) and Traditional Chinese (`zh-TW`) across Desktop UI, Mobile UI, and Stage OSD.

### Out of Scope for MVP (Do Not Implement Prematurely)
- Vocal removal / AI stem separation
- Dual audio track or L/R stereo channel vocal switching
- In-app YouTube keyword search or playlist batch importing
- Room PINs, user authentication, or role-based mobile permissions
- Bundling `mpv`, `yt-dlp`, or `ffmpeg` as Tauri sidecar binaries
- Automatic scanning/watching of arbitrary local media folders

---

## 3. Target Repository Layout

```text
Project-KTV/
├── AGENTS.MD
├── docs/
│   └── architecture.md
├── src/                        # Shared React + TypeScript frontend (Desktop & Mobile)
│   ├── api/                    # Typed REST & WebSocket client
│   ├── components/             # Shared UI components
│   ├── i18n/                   # i18next config and locale JSONs (en.json, zh-TW.json)
│   ├── pages/
│   │   ├── DesktopControl.tsx  # Playback controls, queue, QR code
│   │   ├── Admin.tsx           # YouTube downloader, library, singers, settings/health
│   │   └── Mobile.tsx          # Mobile-first queue & remote control UI
│   └── main.tsx
└── src-tauri/                  # Rust + Tauri v2 + Axum backend
    ├── Cargo.toml
    ├── migrations/             # SQLite SQL migration files
    └── src/
        ├── main.rs / lib.rs    # Tauri bootstrap & AppState wiring
        ├── db/                 # SQLite pool, migrations, repositories
        ├── mpv/                # mpv process manager, JSON IPC client, rubberband control
        ├── downloader/         # yt-dlp metadata probe & MP4 download manager
        ├── server/             # Axum HTTP routes, WebSocket hub, static UI serving
        ├── osd/                # Localized Stage OSD strings (en / zh-TW)
        └── settings/           # Dependency probing, LAN IP detection, app config
```

---

## 4. Architectural Rules & Invariants

1. **Single Source of Truth in Rust Backend**:
   - All playback state, queue state, and database writes live in the Rust `AppState`.
   - Both the Tauri Desktop UI and Mobile browsers consume the same Axum REST/WebSocket API so state cannot drift between desktop and mobile. Use Tauri commands only for native desktop actions (e.g., picking a media directory, opening/focusing the Stage window).
2. **Real-Time Broadcasts**:
   - Every state change (playback status, key shift, queue mutation, download progress, library change, settings update) must emit a typed WebSocket event to all connected clients.
3. **Key-Shifting Correctness**:
   - Clamp key shift strictly to `-6..=6` semitones.
   - Compute pitch scale as `2.0_f64.powf(semitones as f64 / 12.0)` and apply it via `mpv`'s `rubberband` filter so tempo remains unchanged and audio/video stays synchronized.
4. **Cross-Platform Discipline (Windows / macOS / Linux)**:
   - Never hardcode path separators or OS-specific root paths; use `std::path::PathBuf` and Tauri app data directories.
   - Never invoke shell wrappers (`sh -c`, `cmd /C`) for `mpv`, `yt-dlp`, or `ffmpeg`; always pass argument arrays directly to `tokio::process::Command`. On Windows, set `CREATE_NO_WINDOW` when spawning background CLI tools (`yt-dlp`, `ffmpeg`).
   - `mpv` IPC must abstract transport cleanly: Windows Named Pipe (`\\.\pipe\project-ktv-mpv-<pid>`) vs Unix Domain Socket (app runtime/temp dir on macOS/Linux).
5. **Database Safety**:
   - Enable `PRAGMA foreign_keys = ON;` and WAL mode (`PRAGMA journal_mode = WAL;`) on SQLite connection startup.
   - Use parameterized queries exclusively; manage schema changes strictly via sequential files in `src-tauri/migrations/`.
6. **Strict Internationalization (i18n)**:
   - Zero hardcoded user-facing strings in TSX components or Stage OSD messages.
   - All translation keys must stay in parity between `en.json` and `zh-TW.json` (and between `en` / `zh-TW` in the Rust Stage OSD dictionary).
   - Keep `en` and `zh-TW` concise, natural, and idiomatic (Traditional Chinese Taiwan/HK KTV terminology, e.g., 「點歌」「插播」「升降調」「原調」「歌手」).

---

## 5. Planned Verification & Quality Checks

Once the project is scaffolded, every change should pass:

- **Rust Backend**:
  - `cargo fmt --check`
  - `cargo clippy --all-targets -- -D warnings`
  - `cargo test` (must cover pitch-scale math, queue ordering/advance logic, SQLite repository queries, and `yt-dlp` progress/metadata parsing)
- **Frontend & i18n**:
  - `npm run lint` / `tsc --noEmit`
  - `npm run build`
  - Key-parity verification ensuring `en.json` and `zh-TW.json` define identical translation key trees.
- **Cross-Platform Smoke Test**:
  - Verify dependency health check (`mpv` with `rubberband`, `yt-dlp`, `ffmpeg`), YouTube URL probe/download, Stage window playback + live key shift, and mobile browser queue/remote sync over LAN.
