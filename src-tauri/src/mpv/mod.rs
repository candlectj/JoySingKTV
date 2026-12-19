pub mod devices;
pub mod splash;

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use thiserror::Error;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{broadcast, mpsc, watch};
use tracing::{debug, error, info, warn};

use crate::db::clamp_key_shift;

#[derive(Debug, Error)]
pub enum MpvError {
    #[error("mpv executable not found or failed to spawn: {0}")]
    Spawn(#[source] std::io::Error),
    #[error("mpv IPC connection failed: {0}")]
    IpcConnect(String),
    #[error("mpv IPC write failed: {0}")]
    IpcWrite(String),
    #[error("mpv actor channel closed")]
    ChannelClosed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MpvEvent {
    Connected,
    FileLoaded,
    EndFile { reason: String },
    PauseChanged { paused: bool },
    TimePosChanged { position_sec: f64 },
    DurationChanged { duration_sec: f64 },
    FullscreenChanged { fullscreen: bool },
    Disconnected,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum StageMode {
    #[default]
    Windowed,
    Fullscreen,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StageDisplay {
    pub index: usize,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

pub const DEFAULT_PLAYER_GEOMETRY: &str = "640x360-24-56";

/// Computes a 16:9 bottom-right initial geometry string (~38% screen width) for `mpv`.
pub fn compute_initial_player_geometry(screen_width: u32, _screen_height: u32) -> String {
    let width = ((screen_width as f64) * 0.38).round() as u32;
    let width = width.clamp(420, 960);
    let height = ((width as f64) * 9.0 / 16.0).round() as u32;
    format!("{width}x{height}-24-56")
}

#[derive(Debug, Clone)]
pub enum MpvCommand {
    LoadSong {
        path: String,
        key_shift: i32,
    },
    LoadSplash {
        path: String,
    },
    SetPause(bool),
    TogglePause,
    Seek(f64),
    Stop,
    SetKeyShift {
        semitones: i32,
    },
    SetOverlay {
        id: u32,
        data: String,
        res_x: u32,
        res_y: u32,
        z: i32,
    },
    ClearOverlay {
        id: u32,
    },
    ApplyStageWindow {
        fullscreen: bool,
        ontop: bool,
        display_index: Option<usize>,
        geometry: Option<String>,
        unminimize: bool,
        retarget_fullscreen: bool,
    },
    SetOntop(bool),
    SetAudioDevice(String),
    Quit,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MpvLaunchOptions {
    /// Disable terminal input (recommended for headless / systemd runs).
    pub input_terminal_no: bool,
    /// Enable Linux KMS/DRM direct HDMI output.
    pub drm_stage: bool,
    /// Override video output mode (`drm` for `--vo=drm`, `gpu-drm` for `--vo=gpu --gpu-context=drm`).
    pub vo_override: Option<String>,
    /// Target DRM connector (e.g. `HDMI-A-1`).
    pub drm_connector: Option<String>,
    /// Audio device passed to `mpv --audio-device=...`.
    pub audio_device: Option<String>,
    /// Additional raw CLI arguments appended to `mpv`.
    pub extra_args: Vec<String>,
}

/// Computes the `rubberband` pitch-scale factor (`2^(semitones / 12)`) clamped to `-6..=6`.
pub fn pitch_scale_from_semitones(semitones: i32) -> f64 {
    let clamped = clamp_key_shift(semitones);
    2.0_f64.powf(clamped as f64 / 12.0)
}

/// Formats the `mpv` audio filter value for `rubberband`.
pub fn rubberband_af_value(semitones: i32) -> String {
    let scale = pitch_scale_from_semitones(semitones);
    format!("rubberband=pitch-scale={scale:.8}")
}

/// Returns the platform-appropriate `mpv` JSON IPC endpoint path.
pub fn ipc_endpoint(instance_id: u32) -> PathBuf {
    #[cfg(windows)]
    {
        PathBuf::from(format!(r"\\.\pipe\project-ktv-mpv-{instance_id}"))
    }
    #[cfg(not(windows))]
    {
        std::env::temp_dir().join(format!("project-ktv-mpv-{instance_id}.sock"))
    }
}

/// Builds the argument list for launching `mpv` in Stage/TV mode while preserving
/// `mpv`'s built-in OSC controls and supporting infinite-duration idle splash images.
pub fn build_mpv_args(ipc_path: &std::path::Path, opts: &MpvLaunchOptions) -> Vec<String> {
    let mut args = vec![
        "--idle=yes".to_string(),
        "--keep-open=no".to_string(),
        "--image-display-duration=inf".to_string(),
        "--hwdec=auto-safe".to_string(),
        format!("--input-ipc-server={}", ipc_path.to_string_lossy()),
        format!("--af={}", rubberband_af_value(0)),
    ];

    if opts.input_terminal_no || opts.drm_stage {
        args.push("--input-terminal=no".to_string());
    }

    if opts.drm_stage {
        args.push("--force-window=yes".to_string());
        match opts.vo_override.as_deref() {
            Some("drm") => {
                args.push("--vo=drm".to_string());
            }
            _ => {
                args.push("--vo=gpu".to_string());
                args.push("--gpu-context=drm".to_string());
            }
        }
        if let Some(ref conn) = opts.drm_connector {
            let trimmed = conn.trim();
            if !trimmed.is_empty() {
                args.push(format!("--drm-connector={trimmed}"));
            }
        }
    } else {
        args.push("--force-window=immediate".to_string());
        args.push("--title=JoySing Stage".to_string());
    }

    if let Some(ref dev) = opts.audio_device {
        let trimmed = dev.trim();
        if !trimmed.is_empty() && trimmed != "auto" {
            args.push(format!("--audio-device={trimmed}"));
        }
    }

    for extra in &opts.extra_args {
        let trimmed = extra.trim();
        if !trimmed.is_empty() {
            args.push(trimmed.to_string());
        }
    }

    args
}

/// Serializes an `MpvCommand` into one or more JSON IPC payloads.
pub fn serialize_command(cmd: &MpvCommand, request_id: u64) -> Vec<Value> {
    match cmd {
        MpvCommand::LoadSong { path, key_shift } => vec![
            json!({
                "command": ["set_property", "af", rubberband_af_value(*key_shift)],
                "request_id": request_id
            }),
            json!({
                "command": ["set_property", "pause", false],
                "request_id": request_id + 1
            }),
            json!({
                "command": ["loadfile", path, "replace"],
                "request_id": request_id + 2
            }),
        ],
        MpvCommand::LoadSplash { path } => vec![
            json!({
                "command": ["set_property", "pause", false],
                "request_id": request_id
            }),
            json!({
                "command": ["loadfile", path, "replace"],
                "request_id": request_id + 1
            }),
        ],
        MpvCommand::SetPause(paused) => vec![json!({
            "command": ["set_property", "pause", paused],
            "request_id": request_id
        })],
        MpvCommand::TogglePause => vec![json!({
            "command": ["cycle", "pause"],
            "request_id": request_id
        })],
        MpvCommand::Seek(position_sec) => {
            let clamped = position_sec.max(0.0);
            vec![json!({
                "command": ["seek", clamped, "absolute"],
                "request_id": request_id
            })]
        }
        MpvCommand::Stop => vec![json!({
            "command": ["stop"],
            "request_id": request_id
        })],
        MpvCommand::SetKeyShift { semitones } => vec![json!({
            "command": ["set_property", "af", rubberband_af_value(*semitones)],
            "request_id": request_id
        })],
        MpvCommand::SetOverlay {
            id,
            data,
            res_x,
            res_y,
            z,
        } => vec![json!({
            "command": {
                "name": "osd-overlay",
                "id": id,
                "format": "ass-events",
                "data": data,
                "res_x": res_x,
                "res_y": res_y,
                "z": z
            },
            "request_id": request_id
        })],
        MpvCommand::ClearOverlay { id } => vec![json!({
            "command": {
                "name": "osd-overlay",
                "id": id,
                "format": "none",
                "data": ""
            },
            "request_id": request_id
        })],
        MpvCommand::ApplyStageWindow {
            fullscreen,
            ontop,
            display_index,
            geometry,
            unminimize,
            retarget_fullscreen,
        } => {
            let mut cmds = Vec::new();
            let mut next_id = request_id;

            // If switching target displays while fullscreen, briefly exit fullscreen so mpv
            // relocates cleanly to the new monitor across Windows/macOS/Linux.
            if *retarget_fullscreen && *fullscreen {
                cmds.push(json!({
                    "command": ["set_property", "fullscreen", false],
                    "request_id": next_id
                }));
                next_id += 1;
            }

            if let Some(idx) = display_index {
                cmds.push(json!({
                    "command": ["set_property", "screen", *idx],
                    "request_id": next_id
                }));
                next_id += 1;
                cmds.push(json!({
                    "command": ["set_property", "fs-screen", *idx],
                    "request_id": next_id
                }));
                next_id += 1;
            } else {
                cmds.push(json!({
                    "command": ["set_property", "fs-screen", "current"],
                    "request_id": next_id
                }));
                next_id += 1;
            }

            cmds.push(json!({
                "command": ["set_property", "fullscreen", fullscreen],
                "request_id": next_id
            }));
            next_id += 1;

            cmds.push(json!({
                "command": ["set_property", "ontop", ontop],
                "request_id": next_id
            }));
            next_id += 1;

            if *unminimize {
                cmds.push(json!({
                    "command": ["set_property", "window-minimized", false],
                    "request_id": next_id
                }));
                next_id += 1;
            }
            if let Some(geom) = geometry {
                cmds.push(json!({
                    "command": ["set_property", "geometry", geom],
                    "request_id": next_id
                }));
            }
            cmds
        }
        MpvCommand::SetOntop(ontop) => vec![json!({
            "command": ["set_property", "ontop", ontop],
            "request_id": request_id
        })],
        MpvCommand::SetAudioDevice(device) => {
            let target = if device.trim().is_empty() {
                "auto"
            } else {
                device.trim()
            };
            vec![json!({
                "command": ["set_property", "audio-device", target],
                "request_id": request_id
            })]
        }
        MpvCommand::Quit => vec![json!({
            "command": ["quit"],
            "request_id": request_id
        })],
    }
}

/// Parses a single JSON line from `mpv` IPC into an `MpvEvent` if relevant.
pub fn parse_ipc_event(line: &str) -> Option<MpvEvent> {
    let val: Value = serde_json::from_str(line).ok()?;
    let event = val.get("event")?.as_str()?;

    match event {
        "file-loaded" => Some(MpvEvent::FileLoaded),
        "end-file" => {
            let reason = val
                .get("reason")
                .and_then(|r| r.as_str())
                .unwrap_or("unknown")
                .to_string();
            Some(MpvEvent::EndFile { reason })
        }
        "property-change" => {
            let name = val.get("name")?.as_str()?;
            let data = val.get("data")?;
            match name {
                "pause" => data
                    .as_bool()
                    .map(|paused| MpvEvent::PauseChanged { paused }),
                "time-pos" => data
                    .as_f64()
                    .map(|position_sec| MpvEvent::TimePosChanged { position_sec }),
                "duration" => data
                    .as_f64()
                    .map(|duration_sec| MpvEvent::DurationChanged { duration_sec }),
                "fullscreen" => data
                    .as_bool()
                    .map(|fullscreen| MpvEvent::FullscreenChanged { fullscreen }),
                _ => None,
            }
        }
        _ => None,
    }
}

#[derive(Clone)]
pub struct MpvHandle {
    cmd_tx: mpsc::Sender<MpvCommand>,
    event_tx: broadcast::Sender<MpvEvent>,
    done_rx: watch::Receiver<bool>,
}

impl MpvHandle {
    pub fn subscribe(&self) -> broadcast::Receiver<MpvEvent> {
        self.event_tx.subscribe()
    }

    pub async fn shutdown(&self) {
        let _ = self.cmd_tx.send(MpvCommand::Quit).await;
        let mut rx = self.done_rx.clone();
        if *rx.borrow() {
            return;
        }
        let _ = tokio::time::timeout(Duration::from_millis(1000), rx.wait_for(|&done| done)).await;
    }

    pub async fn send(&self, cmd: MpvCommand) -> Result<(), MpvError> {
        self.cmd_tx
            .send(cmd)
            .await
            .map_err(|_| MpvError::ChannelClosed)
    }

    pub async fn load_song(&self, path: String, key_shift: i32) -> Result<(), MpvError> {
        self.send(MpvCommand::LoadSong { path, key_shift }).await
    }

    pub async fn load_splash(&self, path: String) -> Result<(), MpvError> {
        self.send(MpvCommand::LoadSplash { path }).await
    }

    pub async fn toggle_pause(&self) -> Result<(), MpvError> {
        self.send(MpvCommand::TogglePause).await
    }

    pub async fn seek(&self, position_sec: f64) -> Result<(), MpvError> {
        self.send(MpvCommand::Seek(position_sec)).await
    }

    pub async fn stop(&self) -> Result<(), MpvError> {
        self.send(MpvCommand::Stop).await
    }

    pub async fn set_key_shift(&self, semitones: i32) -> Result<(), MpvError> {
        self.send(MpvCommand::SetKeyShift { semitones }).await
    }

    pub async fn set_overlay(
        &self,
        id: u32,
        data: String,
        res_x: u32,
        res_y: u32,
        z: i32,
    ) -> Result<(), MpvError> {
        self.send(MpvCommand::SetOverlay {
            id,
            data,
            res_x,
            res_y,
            z,
        })
        .await
    }

    pub async fn clear_overlay(&self, id: u32) -> Result<(), MpvError> {
        self.send(MpvCommand::ClearOverlay { id }).await
    }

    pub async fn apply_stage_window(
        &self,
        fullscreen: bool,
        ontop: bool,
        display_index: Option<usize>,
        geometry: Option<String>,
        unminimize: bool,
        retarget_fullscreen: bool,
    ) -> Result<(), MpvError> {
        self.send(MpvCommand::ApplyStageWindow {
            fullscreen,
            ontop,
            display_index,
            geometry,
            unminimize,
            retarget_fullscreen,
        })
        .await
    }

    pub async fn set_ontop(&self, ontop: bool) -> Result<(), MpvError> {
        self.send(MpvCommand::SetOntop(ontop)).await
    }

    pub async fn set_audio_device(&self, device: String) -> Result<(), MpvError> {
        self.send(MpvCommand::SetAudioDevice(device)).await
    }
}

/// Spawns the `mpv` Stage process with default desktop options.
pub async fn spawn_mpv_actor(mpv_binary: &str) -> Result<MpvHandle, MpvError> {
    spawn_mpv_actor_with_options(mpv_binary, &MpvLaunchOptions::default()).await
}

/// Spawns the `mpv` Stage process and its background IPC actor using custom launch options.
pub async fn spawn_mpv_actor_with_options(
    mpv_binary: &str,
    opts: &MpvLaunchOptions,
) -> Result<MpvHandle, MpvError> {
    static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);
    let seq = NEXT_INSTANCE.fetch_add(1, Ordering::Relaxed) as u32;
    let instance_id = std::process::id().wrapping_mul(31).wrapping_add(seq);
    let ipc_path = ipc_endpoint(instance_id);

    #[cfg(not(windows))]
    if ipc_path.exists() {
        let _ = std::fs::remove_file(&ipc_path);
    }

    let args = build_mpv_args(&ipc_path, opts);
    let mut cmd = Command::new(mpv_binary);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);

    let child = cmd.spawn().map_err(MpvError::Spawn)?;
    #[cfg(windows)]
    let job = job_object::attach_child(&child);
    #[cfg(not(windows))]
    let job: Option<()> = None;

    info!(?ipc_path, "spawned mpv Stage process");

    let (cmd_tx, cmd_rx) = mpsc::channel(128);
    let (event_tx, _) = broadcast::channel(256);
    let (done_tx, done_rx) = watch::channel(false);
    let event_tx_clone = event_tx.clone();

    tokio::spawn(async move {
        let _job = job;
        if let Err(err) = run_ipc_loop(child, ipc_path, cmd_rx, event_tx_clone.clone()).await {
            error!(%err, "mpv IPC actor stopped with error");
        }
        let _ = event_tx_clone.send(MpvEvent::Disconnected);
        let _ = done_tx.send(true);
    });

    Ok(MpvHandle {
        cmd_tx,
        event_tx,
        done_rx,
    })
}

async fn run_ipc_loop(
    mut child: Child,
    ipc_path: PathBuf,
    mut cmd_rx: mpsc::Receiver<MpvCommand>,
    event_tx: broadcast::Sender<MpvEvent>,
) -> Result<(), MpvError> {
    let stream = connect_ipc_with_retry(&ipc_path).await?;
    let (reader, mut writer) = tokio::io::split(stream);

    // Subscribe to playback & window properties for two-way sync with mpv OSC
    let next_req_id = AtomicU64::new(1);
    for (obs_id, prop) in [
        (1, "pause"),
        (2, "time-pos"),
        (3, "duration"),
        (4, "fullscreen"),
    ] {
        let payload = json!({
            "command": ["observe_property", obs_id, prop],
            "request_id": next_req_id.fetch_add(1, Ordering::Relaxed)
        });
        write_ipc_json(&mut writer, &payload).await?;
    }

    let _ = event_tx.send(MpvEvent::Connected);

    let mut lines = BufReader::new(reader).lines();

    loop {
        tokio::select! {
            maybe_line = lines.next_line() => {
                match maybe_line {
                    Ok(Some(line)) => {
                        debug!(%line, "mpv ipc recv");
                        if let Some(ev) = parse_ipc_event(&line) {
                            let _ = event_tx.send(ev);
                        }
                    }
                    Ok(None) => {
                        info!("mpv IPC stream closed");
                        break;
                    }
                    Err(err) => {
                        warn!(%err, "mpv IPC read error");
                        break;
                    }
                }
            }
            maybe_cmd = cmd_rx.recv() => {
                match maybe_cmd {
                    Some(cmd) => {
                        let is_quit = matches!(cmd, MpvCommand::Quit);
                        let req_id = next_req_id.fetch_add(10, Ordering::Relaxed);
                        for payload in serialize_command(&cmd, req_id) {
                            write_ipc_json(&mut writer, &payload).await?;
                        }
                        if is_quit {
                            break;
                        }
                    }
                    None => break,
                }
            }
            status = child.wait() => {
                info!(?status, "mpv process exited");
                #[cfg(not(windows))]
                if ipc_path.exists() {
                    let _ = std::fs::remove_file(&ipc_path);
                }
                return Ok(());
            }
        }
    }

    if tokio::time::timeout(Duration::from_millis(500), child.wait())
        .await
        .is_err()
    {
        warn!("mpv did not exit gracefully in time; terminating");
        let _ = child.kill().await;
        let _ = child.wait().await;
    }

    #[cfg(not(windows))]
    if ipc_path.exists() {
        let _ = std::fs::remove_file(&ipc_path);
    }

    Ok(())
}

async fn write_ipc_json<W: AsyncWrite + Unpin>(
    writer: &mut W,
    payload: &Value,
) -> Result<(), MpvError> {
    let mut bytes = serde_json::to_vec(payload).map_err(|e| MpvError::IpcWrite(e.to_string()))?;
    bytes.push(b'\n');
    writer
        .write_all(&bytes)
        .await
        .map_err(|e| MpvError::IpcWrite(e.to_string()))?;
    writer
        .flush()
        .await
        .map_err(|e| MpvError::IpcWrite(e.to_string()))
}

trait AsyncReadWrite: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> AsyncReadWrite for T {}

async fn connect_ipc_with_retry(ipc_path: &PathBuf) -> Result<Box<dyn AsyncReadWrite>, MpvError> {
    let mut last_err = String::new();
    for _ in 0..40 {
        #[cfg(windows)]
        {
            use tokio::net::windows::named_pipe::ClientOptions;
            match ClientOptions::new().open(ipc_path) {
                Ok(client) => return Ok(Box::new(client)),
                Err(err) => last_err = err.to_string(),
            }
        }
        #[cfg(not(windows))]
        {
            match tokio::net::UnixStream::connect(ipc_path).await {
                Ok(stream) => return Ok(Box::new(stream)),
                Err(err) => last_err = err.to_string(),
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Err(MpvError::IpcConnect(last_err))
}

#[cfg(windows)]
mod job_object {
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr::null_mut;
    use tokio::process::Child;
    use tracing::warn;

    type Handle = *mut c_void;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: u32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

    #[repr(C)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(job_attributes: *mut c_void, name: *const u16) -> Handle;
        fn SetInformationJobObject(
            job: Handle,
            info_class: u32,
            info: *const c_void,
            info_len: u32,
        ) -> i32;
        fn AssignProcessToJobObject(job: Handle, process: Handle) -> i32;
        fn CloseHandle(object: Handle) -> i32;
    }

    /// Owns a Windows Job Object configured to kill assigned processes when closed.
    pub struct JobObject(isize);

    impl Drop for JobObject {
        fn drop(&mut self) {
            // SAFETY: `self.0` is a valid Win32 handle created by `CreateJobObjectW`.
            unsafe {
                CloseHandle(self.0 as Handle);
            }
        }
    }

    /// Attaches `child` to a Windows Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`.
    pub fn attach_child(child: &Child) -> Option<JobObject> {
        let raw_process = child.raw_handle()?;
        // SAFETY: Win32 Job Object APIs called with properly sized/zeroed structs and valid handles.
        unsafe {
            let job = CreateJobObjectW(null_mut(), null_mut());
            if job.is_null() {
                warn!("failed to create Windows Job Object for mpv");
                return None;
            }

            let mut info: JobObjectExtendedLimitInformation = zeroed();
            info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            let ok = SetInformationJobObject(
                job,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                (&raw const info).cast::<c_void>(),
                size_of::<JobObjectExtendedLimitInformation>() as u32,
            );
            if ok == 0 {
                warn!("SetInformationJobObject failed for mpv Job Object");
                CloseHandle(job);
                return None;
            }

            if AssignProcessToJobObject(job, raw_process as Handle) == 0 {
                warn!("AssignProcessToJobObject failed for mpv");
                CloseHandle(job);
                return None;
            }

            Some(JobObject(job as isize))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pitch_scale_matches_equal_temperament() {
        assert!((pitch_scale_from_semitones(0) - 1.0).abs() < 1e-9);
        assert!((pitch_scale_from_semitones(6) - 2.0_f64.sqrt()).abs() < 1e-9);
        assert!((pitch_scale_from_semitones(-6) - (1.0 / 2.0_f64.sqrt())).abs() < 1e-9);
        assert!((pitch_scale_from_semitones(12) - pitch_scale_from_semitones(6)).abs() < 1e-9);
        assert!((pitch_scale_from_semitones(-12) - pitch_scale_from_semitones(-6)).abs() < 1e-9);
    }

    #[test]
    fn builds_cross_platform_mpv_args() {
        let ipc = ipc_endpoint(42);
        let args = build_mpv_args(&ipc, &MpvLaunchOptions::default());
        assert!(args.contains(&"--idle=yes".to_string()));
        assert!(args.contains(&"--force-window=immediate".to_string()));
        assert!(args.contains(&"--image-display-duration=inf".to_string()));
        assert!(args.contains(&"--title=JoySing Stage".to_string()));
        assert!(args.iter().any(|a| a.starts_with("--input-ipc-server=")));
        assert!(args
            .iter()
            .any(|a| a.starts_with("--af=rubberband=pitch-scale=")));
    }

    #[test]
    fn builds_headless_drm_mpv_args() {
        let ipc = ipc_endpoint(99);
        let args = build_mpv_args(
            &ipc,
            &MpvLaunchOptions {
                input_terminal_no: true,
                drm_stage: true,
                vo_override: None,
                drm_connector: Some("HDMI-A-1".into()),
                audio_device: Some("alsa/hdmi:CARD=vc4hdmi0,DEV=0".into()),
                extra_args: vec!["--hwdec=v4l2m2m-copy".into()],
            },
        );
        assert!(args.contains(&"--input-terminal=no".to_string()));
        assert!(args.contains(&"--vo=gpu".to_string()));
        assert!(args.contains(&"--gpu-context=drm".to_string()));
        assert!(args.contains(&"--drm-connector=HDMI-A-1".to_string()));
        assert!(args.contains(&"--audio-device=alsa/hdmi:CARD=vc4hdmi0,DEV=0".to_string()));
        assert!(args.contains(&"--hwdec=v4l2m2m-copy".to_string()));
        assert!(!args.iter().any(|a| a.starts_with("--title=")));

        let drm_fallback = build_mpv_args(
            &ipc,
            &MpvLaunchOptions {
                drm_stage: true,
                vo_override: Some("drm".into()),
                ..Default::default()
            },
        );
        assert!(drm_fallback.contains(&"--vo=drm".to_string()));
        assert!(!drm_fallback.contains(&"--gpu-context=drm".to_string()));
    }

    #[test]
    fn serializes_song_overlay_seek_and_window_commands() {
        let load = serialize_command(
            &MpvCommand::LoadSong {
                path: "/music/song.mp4".into(),
                key_shift: 2,
            },
            10,
        );
        assert_eq!(load.len(), 3);
        assert_eq!(load[0]["command"][1], "af");
        assert!(load[0]["command"][2]
            .as_str()
            .unwrap()
            .contains("rubberband=pitch-scale=1.12246205"));
        assert_eq!(load[2]["command"][0], "loadfile");

        let seek = serialize_command(&MpvCommand::Seek(95.5), 20);
        assert_eq!(seek[0]["command"][0], "seek");
        assert_eq!(seek[0]["command"][1], 95.5);
        assert_eq!(seek[0]["command"][2], "absolute");

        let overlay = serialize_command(
            &MpvCommand::SetOverlay {
                id: 2,
                data: "hello".into(),
                res_x: 1920,
                res_y: 1080,
                z: 10,
            },
            30,
        );
        assert_eq!(overlay[0]["command"]["name"], "osd-overlay");
        assert_eq!(overlay[0]["command"]["format"], "ass-events");
        assert_eq!(overlay[0]["command"]["id"], 2);

        let clear = serialize_command(&MpvCommand::ClearOverlay { id: 2 }, 40);
        assert_eq!(clear[0]["command"]["format"], "none");

        let win = serialize_command(
            &MpvCommand::ApplyStageWindow {
                fullscreen: true,
                ontop: false,
                display_index: Some(1),
                geometry: None,
                unminimize: true,
                retarget_fullscreen: true,
            },
            50,
        );
        assert_eq!(win[0]["command"][1], "fullscreen");
        assert_eq!(win[0]["command"][2], false);
        assert_eq!(win[1]["command"][1], "screen");
        assert_eq!(win[1]["command"][2], 1);
        assert_eq!(win[2]["command"][1], "fs-screen");
        assert_eq!(win[2]["command"][2], 1);
        assert_eq!(win[3]["command"][1], "fullscreen");
        assert_eq!(win[3]["command"][2], true);
    }

    #[test]
    fn parses_mpv_ipc_events() {
        assert_eq!(
            parse_ipc_event(r#"{"event":"file-loaded"}"#),
            Some(MpvEvent::FileLoaded)
        );
        assert_eq!(
            parse_ipc_event(r#"{"event":"end-file","reason":"eof"}"#),
            Some(MpvEvent::EndFile {
                reason: "eof".into()
            })
        );
        assert_eq!(
            parse_ipc_event(r#"{"event":"property-change","name":"pause","data":true}"#),
            Some(MpvEvent::PauseChanged { paused: true })
        );
        assert_eq!(
            parse_ipc_event(r#"{"event":"property-change","name":"time-pos","data":42.5}"#),
            Some(MpvEvent::TimePosChanged { position_sec: 42.5 })
        );
        assert_eq!(
            parse_ipc_event(r#"{"event":"property-change","name":"fullscreen","data":true}"#),
            Some(MpvEvent::FullscreenChanged { fullscreen: true })
        );
        assert_eq!(
            parse_ipc_event(r#"{"error":"success","request_id":1}"#),
            None
        );
    }

    #[test]
    fn computes_initial_player_geometry_with_bounds() {
        assert_eq!(compute_initial_player_geometry(1920, 1080), "730x411-24-56");
        assert_eq!(compute_initial_player_geometry(800, 600), "420x236-24-56");
        assert_eq!(compute_initial_player_geometry(3840, 2160), "960x540-24-56");
    }
}
