use std::path::PathBuf;

use crate::db::clamp_key_shift;

/// Computes the `rubberband` pitch-scale factor (`2^(semitones / 12)`) clamped to `-6..=6`.
pub fn pitch_scale_from_semitones(semitones: i32) -> f64 {
    let clamped = clamp_key_shift(semitones);
    2.0_f64.powf(clamped as f64 / 12.0)
}

/// Returns the platform-appropriate `mpv` JSON IPC endpoint path.
pub fn ipc_endpoint(pid: u32) -> PathBuf {
    #[cfg(windows)]
    {
        PathBuf::from(format!(r"\\.\pipe\project-ktv-mpv-{pid}"))
    }
    #[cfg(not(windows))]
    {
        std::env::temp_dir().join(format!("project-ktv-mpv-{pid}.sock"))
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
        // Out-of-range values clamp to ±6
        assert!((pitch_scale_from_semitones(12) - pitch_scale_from_semitones(6)).abs() < 1e-9);
        assert!((pitch_scale_from_semitones(-12) - pitch_scale_from_semitones(-6)).abs() < 1e-9);
    }
}
