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
    EndFile { reason: String },
    PauseChanged { paused: bool },
    TimePosChanged { position_sec: f64 },
    DurationChanged { duration_sec: f64 },
    Disconnected,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum StageMode {
    #[default]
    Windowed,
    Fullscreen,
}

pub const DEFAULT_PLAYER_GEOMETRY: &str = "560x315-24-56";

/// Computes a 16:9 bottom-right initial geometry string (~35% screen width) for `mpv`.
pub fn compute_initial_player_geometry(screen_width: u32, _screen_height: u32) -> String {
    let width = ((screen_width as f64) * 0.35).round() as u32;
    let width = width.clamp(360, 840);
    let height = ((width as f64) * 9.0 / 16.0).round() as u32;
    format!("{width}x{height}-24-56")
}

#[derive(Debug, Clone)]
pub enum MpvCommand {
    LoadFile {
        path: String,
        key_shift: i32,
        osd_text: Option<String>,
    },
    SetPause(bool),
    TogglePause,
    Stop,
    SetKeyShift {
        semitones: i32,
        osd_text: Option<String>,
    },
    ShowOsd {
        text: String,
        duration_ms: u32,
    },
    ApplyStageWindow {
        fullscreen: bool,
        ontop: bool,
        geometry: Option<String>,
        unminimize: bool,
    },
    SetOntop(bool),
    Quit,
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

/// Builds the argument list for launching `mpv` in Stage/TV idle mode.
pub fn build_mpv_args(ipc_path: &std::path::Path) -> Vec<String> {
    vec![
        "--idle=yes".to_string(),
        "--force-window=immediate".to_string(),
        "--keep-open=no".to_string(),
        "--hwdec=auto-safe".to_string(),
        "--title=Project KTV Stage".to_string(),
        format!("--input-ipc-server={}", ipc_path.to_string_lossy()),
        format!("--af={}", rubberband_af_value(0)),
    ]
}

/// Serializes an `MpvCommand` into one or more JSON IPC command payloads.
pub fn serialize_command(cmd: &MpvCommand, request_id: u64) -> Vec<Value> {
    match cmd {
        MpvCommand::LoadFile {
            path,
            key_shift,
            osd_text,
        } => {
            let mut cmds = vec![
                json!({
                    "command": ["set_property", "af", rubberband_af_value(*key_shift)],
                    "request_id": request_id
                }),
                json!({
                    "command": ["loadfile", path, "replace"],
                    "request_id": request_id + 1
                }),
            ];
            if let Some(text) = osd_text {
                cmds.push(json!({
                    "command": ["show-text", text, 4000],
                    "request_id": request_id + 2
                }));
            }
            cmds
        }
        MpvCommand::SetPause(paused) => vec![json!({
            "command": ["set_property", "pause", paused],
            "request_id": request_id
        })],
        MpvCommand::TogglePause => vec![json!({
            "command": ["cycle", "pause"],
            "request_id": request_id
        })],
        MpvCommand::Stop => vec![json!({
            "command": ["stop"],
            "request_id": request_id
        })],
        MpvCommand::SetKeyShift {
            semitones,
            osd_text,
        } => {
            let mut cmds = vec![json!({
                "command": ["set_property", "af", rubberband_af_value(*semitones)],
                "request_id": request_id
            })];
            if let Some(text) = osd_text {
                cmds.push(json!({
                    "command": ["show-text", text, 2500],
                    "request_id": request_id + 1
                }));
            }
            cmds
        }
        MpvCommand::ShowOsd { text, duration_ms } => vec![json!({
            "command": ["show-text", text, duration_ms],
            "request_id": request_id
        })],
        MpvCommand::ApplyStageWindow {
            fullscreen,
            ontop,
            geometry,
            unminimize,
        } => {
            let mut cmds = vec![
                json!({
                    "command": ["set_property", "fullscreen", fullscreen],
                    "request_id": request_id
                }),
                json!({
                    "command": ["set_property", "ontop", ontop],
                    "request_id": request_id + 1
                }),
            ];
            let mut next_id = request_id + 2;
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

    pub async fn load_file(
        &self,
        path: String,
        key_shift: i32,
        osd_text: Option<String>,
    ) -> Result<(), MpvError> {
        self.send(MpvCommand::LoadFile {
            path,
            key_shift,
            osd_text,
        })
        .await
    }

    pub async fn toggle_pause(&self) -> Result<(), MpvError> {
        self.send(MpvCommand::TogglePause).await
    }

    pub async fn stop(&self) -> Result<(), MpvError> {
        self.send(MpvCommand::Stop).await
    }

    pub async fn set_key_shift(
        &self,
        semitones: i32,
        osd_text: Option<String>,
    ) -> Result<(), MpvError> {
        self.send(MpvCommand::SetKeyShift {
            semitones,
            osd_text,
        })
        .await
    }

    pub async fn show_osd(&self, text: String, duration_ms: u32) -> Result<(), MpvError> {
        self.send(MpvCommand::ShowOsd { text, duration_ms }).await
    }

    pub async fn apply_stage_window(
        &self,
        fullscreen: bool,
        ontop: bool,
        geometry: Option<String>,
        unminimize: bool,
    ) -> Result<(), MpvError> {
        self.send(MpvCommand::ApplyStageWindow {
            fullscreen,
            ontop,
            geometry,
            unminimize,
        })
        .await
    }

    pub async fn set_ontop(&self, ontop: bool) -> Result<(), MpvError> {
        self.send(MpvCommand::SetOntop(ontop)).await
    }
}

/// Spawns the `mpv` Stage process and its background IPC actor.
pub async fn spawn_mpv_actor(mpv_binary: &str) -> Result<MpvHandle, MpvError> {
    let pid = std::process::id();
    let ipc_path = ipc_endpoint(pid);

    #[cfg(not(windows))]
    if ipc_path.exists() {
        let _ = std::fs::remove_file(&ipc_path);
    }

    let args = build_mpv_args(&ipc_path);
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

    let (cmd_tx, cmd_rx) = mpsc::channel(64);
    let (event_tx, _) = broadcast::channel(128);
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
    let _ = event_tx.send(MpvEvent::Connected);

    // Subscribe to playback properties
    let next_req_id = AtomicU64::new(1);
    for (obs_id, prop) in [(1, "pause"), (2, "time-pos"), (3, "duration")] {
        let payload = json!({
            "command": ["observe_property", obs_id, prop],
            "request_id": next_req_id.fetch_add(1, Ordering::Relaxed)
        });
        write_ipc_json(&mut writer, &payload).await?;
    }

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

    // Ensure the child process terminates when the IPC loop exits (e.g. Quit command or dropped handle).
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
    for _ in 0..30 {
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
        let args = build_mpv_args(&ipc);
        assert!(args.contains(&"--idle=yes".to_string()));
        assert!(args.contains(&"--force-window=immediate".to_string()));
        assert!(args.iter().any(|a| a.starts_with("--input-ipc-server=")));
        assert!(args
            .iter()
            .any(|a| a.starts_with("--af=rubberband=pitch-scale=")));
    }

    #[test]
    fn serializes_key_shift_and_loadfile_commands() {
        let cmds = serialize_command(
            &MpvCommand::LoadFile {
                path: "/music/song.mp4".into(),
                key_shift: 2,
                osd_text: Some("Now Playing".into()),
            },
            10,
        );
        assert_eq!(cmds.len(), 3);
        assert_eq!(cmds[0]["command"][0], "set_property");
        assert_eq!(cmds[0]["command"][1], "af");
        assert!(cmds[0]["command"][2]
            .as_str()
            .unwrap()
            .contains("rubberband=pitch-scale=1.12246205"));
        assert_eq!(cmds[1]["command"][0], "loadfile");
        assert_eq!(cmds[2]["command"][0], "show-text");
    }

    #[test]
    fn parses_mpv_ipc_events() {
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
            parse_ipc_event(r#"{"error":"success","request_id":1}"#),
            None
        );
    }

    #[test]
    fn computes_initial_player_geometry_with_bounds() {
        assert_eq!(compute_initial_player_geometry(1920, 1080), "672x378-24-56");
        assert_eq!(compute_initial_player_geometry(800, 600), "360x203-24-56");
        assert_eq!(compute_initial_player_geometry(3840, 2160), "840x473-24-56");
    }

    #[test]
    fn serializes_stage_window_commands() {
        let cmds = serialize_command(
            &MpvCommand::ApplyStageWindow {
                fullscreen: false,
                ontop: true,
                geometry: Some("576x324-24-56".into()),
                unminimize: true,
            },
            100,
        );
        assert_eq!(cmds.len(), 4);
        assert_eq!(cmds[0]["command"][1], "fullscreen");
        assert_eq!(cmds[0]["command"][2], false);
        assert_eq!(cmds[1]["command"][1], "ontop");
        assert_eq!(cmds[1]["command"][2], true);
        assert_eq!(cmds[2]["command"][1], "window-minimized");
        assert_eq!(cmds[2]["command"][2], false);
        assert_eq!(cmds[3]["command"][1], "geometry");
        assert_eq!(cmds[3]["command"][2], "576x324-24-56");
    }
}
