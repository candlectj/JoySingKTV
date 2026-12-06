<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/logo-full-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="public/logo-full-light.svg" />
    <img alt="JoySing (歡歌)" src="public/logo-full-dark.svg" height="72" />
  </picture>
</p>

# JoySing (歡歌)

**JoySing (歡歌)** is a cross-platform (Windows, macOS, Linux) karaoke player built with **Rust**, **Tauri v2**, **Axum**, **SQLite**, **mpv**, and **React + TypeScript**. It features a dedicated `mpv` Stage/TV window, zero-install mobile LAN song queuing via QR code, real-time tempo-preserving key shifting (`±6` semitones), an integrated YouTube song downloader, singer/song history tracking, and bilingual UI/OSD support (**English** and **Traditional Chinese / 繁體中文**).

---

## Features

- **Dual-Window Desktop Experience**:
  - **Stage / TV Window**: Hardware-accelerated `mpv` window (`--idle=yes --force-window=yes`) with localized on-screen display (OSD) notifications (`en` / `zh-TW`) ready to be placed on an external TV or projector.
  - **Desktop Control & Admin Window**: Tauri desktop interface for playback control, queue management, QR code display, YouTube song downloading, library management, and system health diagnostics.
- **Real-Time Key Shifting**: Adjust pitch from `-6` to `+6` semitones in `1`-semitone steps (or reset to `0`) using `mpv`'s `rubberband` audio filter without changing playback speed or losing A/V sync. Remembers preferred key shifts per `(singer, song)` pair.
- **Mobile LAN Queuing & Remote Control**: Scan the QR code on the Desktop Control screen from any phone on the same Wi-Fi network to search songs, select/create a singer profile, queue or cut-in-line (插播) songs, and control playback/key shift remotely—no app install or login required.
- **YouTube Admin Downloader**: Paste a YouTube URL, preview and edit song metadata (title & artist), download MP4 (`H.264` / `AAC`) with real-time progress updates, and automatically register songs in the local SQLite database.
- **Bilingual Support (`en` & `zh-TW`)**: Instant language toggle across the Desktop UI, Mobile Web UI, and Stage OSD.

---

## Prerequisites

### 1. Runtime Media Dependencies

JoySing orchestrates `mpv`, `yt-dlp`, and `ffmpeg` as external binaries. Ensure they are installed and available on your `PATH` (or configure custom executable paths in the **Admin -> Settings** panel):

- **`mpv`** (must be compiled with `librubberband` support for real-time key shifting)
- **`yt-dlp`** (for probing and downloading YouTube videos)
- **`ffmpeg`** (for muxing H.264/AAC MP4 streams)

#### Quick Install Commands

**Windows (via WinGet / Scoop):**
```powershell
winget install mpv.net yt-dlp.yt-dlp Gyan.FFmpeg
# Or via Scoop (recommended for standard mpv CLI on PATH):
scoop install mpv yt-dlp ffmpeg
```

**macOS (via Homebrew):**
```bash
brew install mpv yt-dlp ffmpeg
```

**Linux (Ubuntu / Debian):**
```bash
sudo apt update && sudo apt install -y mpv ffmpeg
pipx install yt-dlp
```

> **Tip:** You can verify `rubberband` support in your `mpv` installation by running:
> ```bash
> mpv --af=help | grep rubberband
> ```

### 2. Development Toolchain (Building from Source)

- **Node.js** (v20+ recommended) & **npm**
- **Rust** (stable toolchain via [rustup](https://rustup.rs/))
- **Tauri v2 OS Prerequisites**:
  - **Windows**: Microsoft Visual Studio C++ Build Tools & WebView2
  - **macOS**: Xcode Command Line Tools
  - **Linux**: `libwebkit2gtk-4.1-dev`, `build-essential`, `curl`, `wget`, `file`, `libxdo-dev`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev` (see [Tauri v2 Prerequisites](https://v2.tauri.app/start/prerequisites/))

---

## Getting Started

### 1. Install Frontend Dependencies

```bash
npm install
```

### 2. Run in Development Mode

Launch the Tauri desktop app along with the Vite dev server and embedded Axum LAN server:

```bash
npx tauri dev
```

- The **Desktop Control** window opens automatically at `/desktop`.
- The **`mpv` Stage Window** launches in idle mode (`JoySing Stage`).
- The **Axum LAN Server** binds to `0.0.0.0:8080` by default (configurable in Admin Settings).

### 3. Build for Production

To build an optimized production binary and native installer for your platform:

```bash
npm run build
npx tauri build
```

Note: In production builds, the compiled React frontend (`dist/`) is embedded directly into the Rust binary via `rust-embed` and served by the Axum server to both the desktop WebView and mobile LAN browsers.

---

## How to Use

1. **Check Dependency Health**:
   - Open the **Admin** view (`/admin`) from the Desktop navigation bar.
   - Verify that `mpv`, `rubberband`, `yt-dlp`, and `ffmpeg` show a green status. If a binary is installed in a non-standard location, set its full path in the **Settings** section and save.
2. **Download Songs**:
   - In the **Admin** view under **YouTube Downloader**, paste a YouTube video URL and click **Probe / 取得資訊**.
   - Review or edit the **Title** and **Artist**, then click **Download / 下載**.
   - Once the progress bar reaches 100%, the song appears automatically in the library.
3. **Set Up the Stage Display**:
   - Move the `JoySing Stage` (`mpv`) window to your TV or secondary monitor and press `f` (or double-click) to enter fullscreen.
4. **Connect Mobile Devices (LAN Queuing)**:
   - Make sure your computer and mobile phones are connected to the **same local Wi-Fi network**.
   - Scan the **QR Code** displayed on the **Desktop Control** (`/desktop`) screen (or visit `http://<your-lan-ip>:8080/` in a mobile browser).
   - If mobile devices cannot connect, ensure port `8080` is allowed through your OS firewall.
5. **Queue Songs & Sing**:
   - Select an existing singer or type a new singer name.
   - Search the library and tap **Queue (點歌)** to add a song to the end of the queue, or **Insert Next (插播)** to place it at the top of the waiting queue.
   - If the selected singer has sung that song before, their last-used key shift is automatically pre-applied.
   - Use either the Desktop Control screen or the Mobile remote bar to Play/Pause, Skip (`Next`), or adjust the Key Shift (`-6` to `+6` semitones) in real time.

---

## Application Routes & Architecture

| Route / Endpoint | Purpose |
| :--- | :--- |
| `/desktop` | Desktop Control screen (Now Playing, Key Shift controls, Queue management, LAN QR Code) |
| `/admin` | Admin panel (YouTube downloader, Song & Singer library, Play history, Dependency health, Settings) |
| `/` | Mobile-first Web App for LAN song queuing and remote playback control |
| `/api/*` | Embedded Axum REST API (shared by Desktop and Mobile clients) |
| `/ws` | Real-time WebSocket state & progress event broadcast stream |

For full system design details, database schema, and IPC specifications, see [`docs/architecture.md`](docs/architecture.md) and [`AGENTS.md`](AGENTS.md).

---

## Verification & Quality Checks

Run the following commands from the project root to verify frontend, i18n parity, and Rust backend checks:

### Frontend & i18n Checks

```bash
# TypeScript type-checking
npm run lint

# Verify 100% translation key parity between en.json and zh-TW.json
npm run check:i18n

# Production frontend bundle build
npm run build
```

### Rust Backend Checks

```bash
cd src-tauri

# Check formatting
cargo fmt --check

# Lint with Clippy
cargo clippy --all-targets -- -D warnings

# Run unit and integration tests (pitch-scale math, SQLite repositories, queue lifecycle, yt-dlp parser, API routes)
cargo test
```
